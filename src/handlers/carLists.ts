import { Bot, Context, InlineKeyboard } from 'grammy'
import { db } from '../services/db'
import { isAdmin } from '../middleware/auth'
import { adminMenu } from './menus'

// Admin car lists ("🗑 Мої авто", /deletecars, "✏️ Редагувати авто") are paged with ◀️ ▶️:
// a fixed LIMIT used to silently hide every car past the first 10–20.
// Row actions (toggle / delete / hide) carry the page they were pressed on, so the list
// is redrawn in place instead of leaving stale buttons behind.

const PAGE_SIZE = 8

type ListKind = 'cars' | 'delcars' | 'editcars'

interface CarRow { id: number; title: string; price: string; is_active: boolean }

const LISTS: Record<ListKind, {
  where: string
  orderBy: string
  heading: string
  empty: string
  addRows: (kb: InlineKeyboard, car: CarRow, page: number) => void
}> = {
  cars: {
    where: 'TRUE',
    orderBy: 'created_at DESC, id DESC',
    heading: '🚗 *Список авто*',
    empty: '🚗 Авто ще немає. Додайте через /addcar',
    addRows: (kb, car, page) => kb
      .text(`${car.is_active ? '✅' : '❌'} ${car.title} — ${car.price}`, `car_toggle:${car.id}:${page}`).row()
      .text('🗑 Видалити', `car_delete:${car.id}:${page}`).row(),
  },
  delcars: {
    where: 'is_active = true',
    orderBy: 'created_at DESC, id DESC',
    heading: '🗑 *Оберіть авто для видалення*',
    empty: '🗃 Каталог порожній',
    addRows: (kb, car, page) => kb.text(`❌ ${car.title} — ${car.price}`, `del_car:${car.id}:${page}`).row(),
  },
  editcars: {
    where: 'is_active = true',
    orderBy: 'id DESC',
    heading: '✏️ *Оберіть авто для редагування*',
    empty: '🚗 Авто ще немає.',
    addRows: (kb, car) => kb.text(`${car.title} — ${car.price}`, `edit_car:${car.id}`).row(),
  },
}

async function renderList(kind: ListKind, requestedPage: number) {
  const list = LISTS[kind]
  const countRes = await db.query<{ total: number }>(`SELECT count(*)::int AS total FROM cars WHERE ${list.where}`)
  const total = countRes.rows[0].total
  if (total === 0) return null

  const pages = Math.ceil(total / PAGE_SIZE)
  // Clamp: deleting the last car on the last page must not leave an empty page.
  const page = Math.min(Math.max(requestedPage, 0), pages - 1)
  const res = await db.query<CarRow>(
    `SELECT id, title, price, is_active FROM cars WHERE ${list.where} ORDER BY ${list.orderBy} LIMIT $1 OFFSET $2`,
    [PAGE_SIZE, page * PAGE_SIZE]
  )

  const kb = new InlineKeyboard()
  for (const car of res.rows) list.addRows(kb, car, page)
  if (pages > 1) {
    // Wraps around: ◀️ on the first page jumps to the last one.
    kb.text('◀️', `list:${kind}:${(page - 1 + pages) % pages}`)
      .text(`${page + 1} / ${pages}`, 'noop')
      .text('▶️', `list:${kind}:${(page + 1) % pages}`)
  }
  const text = `${list.heading} (${total})${pages > 1 ? `\nСторінка ${page + 1} з ${pages}` : ''}`
  return { text, kb }
}

async function sendList(ctx: Context, kind: ListKind) {
  const view = await renderList(kind, 0)
  if (!view) { await ctx.reply(LISTS[kind].empty, { reply_markup: kind === 'editcars' ? adminMenu() : undefined }); return }
  await ctx.reply(view.text, { parse_mode: 'Markdown', reply_markup: view.kb })
}

/** Redraws the list in the message whose button was pressed. */
async function redrawList(ctx: Context, kind: ListKind, page: number) {
  const view = await renderList(kind, page)
  const edit = view
    ? ctx.editMessageText(view.text, { parse_mode: 'Markdown', reply_markup: view.kb })
    : ctx.editMessageText(LISTS[kind].empty)
  await edit.catch((err: Error) => {
    // Pressing a button that changes nothing (e.g. the only page) is not an error.
    if (!err.message.includes('message is not modified')) throw err
  })
}

export function registerCarListHandlers(bot: Bot) {
  bot.callbackQuery('noop', (ctx) => ctx.answerCallbackQuery())

  bot.command('deletecars', async (ctx) => {
    if (!await isAdmin(ctx.from!.id)) return
    await sendList(ctx, 'delcars')
  })

  bot.callbackQuery('admin_cars', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await sendList(ctx, 'cars')
  })

  bot.callbackQuery('admin_editcar', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await sendList(ctx, 'editcars')
  })

  bot.callbackQuery(/^list:(cars|delcars|editcars):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await redrawList(ctx, ctx.match[1] as ListKind, Number(ctx.match[2]))
  })

  // Buttons from lists sent before paging existed have no ":page" — they still work,
  // but answer with a message instead of redrawing.

  bot.callbackQuery(/^car_toggle:(\d+)(?::(\d+))?$/, async (ctx) => {
    if (!await isAdmin(ctx.from.id)) { await ctx.answerCallbackQuery(); return }
    const res = await db.query<{ is_active: boolean }>(
      'UPDATE cars SET is_active = NOT is_active WHERE id = $1 RETURNING is_active', [ctx.match[1]]
    )
    if (ctx.match[2] === undefined) {
      await ctx.answerCallbackQuery()
      await ctx.reply('✅ Статус авто оновлено', { reply_markup: adminMenu() })
      return
    }
    await ctx.answerCallbackQuery({
      text: res.rows.length === 0 ? 'Авто не знайдено' : res.rows[0].is_active ? '✅ Показано на сайті' : '❌ Приховано з сайту',
    })
    await redrawList(ctx, 'cars', Number(ctx.match[2]))
  })

  bot.callbackQuery(/^car_delete:(\d+)(?::(\d+))?$/, async (ctx) => {
    if (!await isAdmin(ctx.from.id)) { await ctx.answerCallbackQuery(); return }
    try {
      await fetch(`${process.env.SITE_URL}/api/cars/${ctx.match[1]}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${process.env.UPLOAD_SECRET}` },
      })
    } catch {}
    const res = await db.query<{ title: string }>('DELETE FROM cars WHERE id = $1 RETURNING title', [ctx.match[1]])
    if (ctx.match[2] === undefined) {
      await ctx.answerCallbackQuery()
      await ctx.reply('🗑 Авто видалено', { reply_markup: adminMenu() })
      return
    }
    await ctx.answerCallbackQuery({ text: res.rows.length ? `🗑 Видалено: ${res.rows[0].title}` : 'Авто вже видалено' })
    await redrawList(ctx, 'cars', Number(ctx.match[2]))
  })

  bot.callbackQuery(/^del_car:(\d+)(?::(\d+))?$/, async (ctx) => {
    if (!await isAdmin(ctx.from.id)) { await ctx.answerCallbackQuery(); return }
    const res = await db.query<{ title: string }>(
      'UPDATE cars SET is_active = false WHERE id = $1 RETURNING title', [ctx.match[1]]
    )
    if (ctx.match[2] === undefined) {
      await ctx.answerCallbackQuery()
      if (res.rows.length === 0) { await ctx.reply('❌ Авто не знайдено'); return }
      await ctx.reply(`✅ Авто *${res.rows[0].title}* прибрано з каталогу`, { parse_mode: 'Markdown' })
      return
    }
    await ctx.answerCallbackQuery({ text: res.rows.length ? `✅ Прибрано з каталогу: ${res.rows[0].title}` : 'Авто не знайдено' })
    await redrawList(ctx, 'delcars', Number(ctx.match[2]))
  })
}
