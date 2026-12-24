import { Bot, Context, InlineKeyboard } from 'grammy'
import { randomUUID } from 'crypto'
import { redis } from '../services/redis'
import { uploadTelegramPhoto } from '../services/photos'
import { db } from '../services/db'
import { isAdmin } from '../middleware/auth'
import { getCar, normalizeCategory } from '../services/cars'
import { esc, formatDate, truncate, unescapeSite } from '../lib/html'
import { showScreen } from '../lib/ui'
import { adminMenu, categoryKeyboard, categoryLabel, mainMenu, ADMIN_HELP_TEXT } from './menus'
import { setAdminCommands } from './admins'
import { LEAD_LABELS } from './leads'

export interface AddCarSession {
  step: 'title'|'price'|'year'|'mileage'|'engine'|'description'|'category'|'photos'
  sessionKey: string
  title?: string
  price?: string
  year?: string
  mileage?: string
  engine?: string
  description?: string
  category?: string
  photos: string[]
  editCarId?: string
  keepPhotos?: boolean
}

const ADDCAR_STEPS: Record<string, { next: AddCarSession['step'] | null; prompt: string }> = {
  title:       { next: 'price',       prompt: '✍️ <b>Крок 2/7</b> — Введіть ціну авто:\n<i>Наприклад: $25,000</i>' },
  price:       { next: 'year',        prompt: '📅 <b>Крок 3/7</b> — Введіть рік випуску:' },
  year:        { next: 'mileage',     prompt: '🔢 <b>Крок 4/7</b> — Введіть пробіг:\n<i>Наприклад: 85,000 км</i>' },
  mileage:     { next: 'engine',      prompt: '⚙️ <b>Крок 5/7</b> — Введіть двигун:\n<i>Наприклад: 3.0L V6 Diesel</i>' },
  engine:      { next: 'description', prompt: '📝 <b>Крок 6/7</b> — Введіть опис авто:' },
  description: { next: 'category',    prompt: '🏷 <b>Крок 7/7</b> — Оберіть категорію (авто або мото):' },
  category:    { next: 'photos',      prompt: '📸 <b>Крок 8</b> — Надсилайте фото (до 10 штук).\nКоли закінчите — надішліть /done' },
  photos:      { next: null,          prompt: '' },
}

const HTML = { parse_mode: 'HTML' as const }

/** Drops every unfinished admin input, so the next text or photo can't land in the wrong flow. */
async function resetAdminFlows(userId: number) {
  await redis.del([`addcar:${userId}`, `photos_list:${userId}`, `edit_field:${userId}`, `admin_action:${userId}`])
}

async function startCarForm(ctx: Context, edit?: { id: string; keepPhotos: boolean }) {
  const userId = ctx.from!.id
  await resetAdminFlows(userId)
  const session: AddCarSession = {
    step: 'title', sessionKey: randomUUID().replace(/-/g, ''), photos: [],
    ...(edit ? { editCarId: edit.id, keepPhotos: edit.keepPhotos } : {}),
  }
  await redis.set(`addcar:${userId}`, JSON.stringify(session), { EX: 7200 })
  await ctx.reply(edit
    ? '📝 <b>Крок 1/7</b> — Введіть нову назву авто:'
    : '🚗 <b>Додати авто у каталог</b>\n\n<b>Крок 1/7</b> — Введіть назву авто:\n<i>Наприклад: BMW X5 2022</i>', HTML)
}

/** The "✏️ Редагувати авто" card of one car, or null when it no longer exists. */
export async function carEditorView(id: string | number) {
  const car = await getCar(id)
  if (!car) return null
  const kb = new InlineKeyboard()
    .text('📝 Назва', `edit_field:${car.id}:title`).text('💰 Ціна', `edit_field:${car.id}:price`).row()
    .text('📅 Рік', `edit_field:${car.id}:year`).text('🔢 Пробіг', `edit_field:${car.id}:mileage`).row()
    .text('⚙️ Двигун', `edit_field:${car.id}:engine`).text('🏷 Категорія', `edit_field:${car.id}:category`).row()
    .text('📄 Опис', `edit_field:${car.id}:description`).text('🖼 Головне фото', `edit_cover:${car.id}`).row()
    .text('🔄 Змінити все + фото', `edit_full:${car.id}`).row()
    .text('🔄 Змінити все (фото зберегти)', `edit_nophoto:${car.id}`).row()
    .text(car.is_sold ? '↩️ Зняти позначку «Продано»' : '🏷 Позначити як продане', `sold_ask:${car.id}:${car.is_sold ? 0 : 1}:edit`).row()
    .text('◀️ Назад', 'admin_editcar')
  const text = `✏️ <b>${esc(car.title)}</b>${car.is_sold ? ' — 🏷 ПРОДАНО' : ''}\n💰 ${esc(car.price)} | 📅 ${esc(car.year)} | 🔢 ${esc(car.mileage)}\n` +
    `⚙️ ${esc(car.engine)}\n🏷 ${esc(categoryLabel(normalizeCategory(car.category)))}`
  return { text, kb }
}

export function registerAdminHandlers(bot: Bot) {
  // /admin
  bot.command('admin', async (ctx) => {
    if (!ctx.from) return
    if (!await isAdmin(ctx.from.id)) { await ctx.reply('⛔️ Доступ заборонено', { reply_markup: mainMenu() }); return }
    await ctx.reply(`⚙️ <b>Адмін панель Respect Car</b>\n\nВітаємо, ${esc(ctx.from.first_name || 'адміне')}!`, { ...HTML, reply_markup: adminMenu() })
  })

  bot.callbackQuery('admin_home', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await showScreen(ctx, '⚙️ <b>Адмін панель Respect Car</b>', { reply_markup: adminMenu() })
  })

  bot.callbackQuery('admin_client_menu', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await ctx.reply('👤 <b>Меню клієнта</b>\n\nОберіть, що вас цікавить:', { ...HTML, reply_markup: mainMenu(true) })
  })

  bot.callbackQuery('admin_help', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await ctx.reply(ADMIN_HELP_TEXT, { ...HTML, reply_markup: adminMenu() })
  })

  // /addcar
  bot.command('addcar', async (ctx, next) => {
    if (!ctx.from || !await isAdmin(ctx.from.id)) return next()
    await startCarForm(ctx)
  })

  // /done
  bot.command('done', async (ctx, next) => {
    if (!ctx.from || !await isAdmin(ctx.from.id)) return next()
    const userId = ctx.from.id
    const raw = await redis.get(`addcar:${userId}`)
    if (!raw) { await ctx.reply('❌ Немає активного діалогу. Почніть з /addcar'); return }
    const session: AddCarSession = JSON.parse(raw)
    if (session.step !== 'photos') { await ctx.reply('❌ Спочатку завершіть всі кроки'); return }
    if (!session.title || !session.price) { await ctx.reply('❌ Не вистачає даних (назва або ціна)'); return }

    if (session.editCarId) {
      await db.query(
        `UPDATE cars SET title=$1, price=$2, year=$3, mileage=$4, engine=$5, description=$6, category=$7
         ${!session.keepPhotos ? ', photos=$8' : ''} WHERE id=${session.keepPhotos ? '$8' : '$9'}`,
        session.keepPhotos
          ? [session.title, session.price, session.year||'', session.mileage||'', session.engine||'', session.description||'', session.category||'sedan', session.editCarId]
          : [session.title, session.price, session.year||'', session.mileage||'', session.engine||'', session.description||'', session.category||'sedan', session.photos, session.editCarId]
      )
      await redis.del(`addcar:${userId}`)
      await redis.del(`photos_list:${userId}`)
      await ctx.reply(`✅ <b>Авто оновлено!</b>\n\n🚗 ${esc(session.title)}`, { ...HTML, reply_markup: adminMenu() })
      return
    }

    const result = await db.query(
      `INSERT INTO cars (title, price, year, mileage, engine, description, photos, category)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [session.title, session.price, session.year||'', session.mileage||'', session.engine||'', session.description||'', session.photos, session.category||'sedan']
    )
    await redis.del(`addcar:${userId}`)
    await redis.del(`photos_list:${userId}`)
    await ctx.reply(
      `✅ <b>Авто додано!</b>\n\n🚗 ${esc(session.title)}\n💰 ${esc(session.price)}\n📸 ${session.photos.length} фото\n🆔 ID: ${result.rows[0].id}`,
      { ...HTML, reply_markup: adminMenu() }
    )
  })

  // Категорія
  bot.callbackQuery(/^cat:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    const userId = ctx.from.id
    if (!await isAdmin(userId)) return
    const raw = await redis.get(`addcar:${userId}`)
    if (!raw) return
    const session: AddCarSession = JSON.parse(raw)
    if (session.step !== 'category') return
    session.category = ctx.match[1]
    session.step = 'photos'
    await redis.set(`addcar:${userId}`, JSON.stringify(session), { EX: 7200 })
    await ctx.editMessageText(
      `✅ Категорія: <b>${esc(categoryLabel(ctx.match[1]))}</b>\n\n` + (session.keepPhotos
        ? 'Фото лишаються без змін. Надішліть /done щоб зберегти.'
        : '📸 <b>Крок 8</b> — Надсилайте фото (до 10 штук).\nКоли закінчите — надішліть /done'),
      HTML
    )
  })

  // Адмін кнопки
  bot.callbackQuery('admin_addcar', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await startCarForm(ctx)
  })

  bot.callbackQuery('admin_list', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    interface Row { id: number; name: string; phone: string; type: string; status: string; details: string; created_at: Date }
    const legacy = `SELECT id, full_name AS name, phone, type, status, COALESCE(data ->> 'details', data ->> 'message', '') AS details,
                           created_at::timestamptz AS created_at FROM applications`
    const leads = `SELECT id, name, phone, type, status, concat_ws(' · ', NULLIF(car_title, ''), NULLIF(budget, ''), NULLIF(wishes, '')),
                          created_at FROM leads`
    const page = 'ORDER BY created_at DESC LIMIT 10'
    const res = await db.query<Row>(`${legacy} UNION ALL ${leads} ${page}`)
      .catch(() => db.query<Row>(`${legacy} ${page}`)) // `leads` is not there yet
    if (res.rows.length === 0) { await ctx.reply('📋 Заявок ще немає', { reply_markup: adminMenu() }); return }
    const statusLabels: Record<string, string> = { new: '🆕', in_progress: '⏳', done: '✅', cancelled: '❌' }
    const text = res.rows.map(r =>
      `${statusLabels[r.status] || '🆕'} #${r.id} — ${esc(LEAD_LABELS[r.type] || r.type)}\n` +
      `👤 ${esc(truncate(unescapeSite(r.name), 60))} | 📞 ${esc(truncate(unescapeSite(r.phone), 30))}\n` +
      (r.details ? `💬 ${esc(truncate(unescapeSite(r.details), 150))}\n` : '') +
      `📅 ${formatDate(r.created_at)}`
    ).join('\n\n')
    await ctx.reply(`📋 <b>Останні заявки:</b>\n\n${text}`, { ...HTML, reply_markup: new InlineKeyboard().text('⚙️ Адмін панель', 'admin_home') })
  })

  // Редагування авто
  bot.callbackQuery(/^edit_car:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    const view = await carEditorView(ctx.match[1])
    if (!view) { await ctx.reply('❌ Авто не знайдено'); return }
    await ctx.reply(view.text, { ...HTML, reply_markup: view.kb })
  })

  bot.callbackQuery(/^edit_field:(\d+):(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    const [carId, field] = [ctx.match[1], ctx.match[2]]
    const fieldNames: Record<string, string> = { title: 'назву', price: 'ціну', year: 'рік', mileage: 'пробіг', engine: 'двигун', category: 'категорію', description: 'опис' }
    await resetAdminFlows(ctx.from.id)
    if (field === 'category') {
      await ctx.reply('🏷 Оберіть нову категорію:', { reply_markup: categoryKeyboard(`setcat:${carId}:`) })
      return
    }
    await redis.set(`edit_field:${ctx.from.id}`, JSON.stringify({ carId, field }), { EX: 300 })
    await ctx.reply(`✏️ Введіть нову ${fieldNames[field] || field}:`)
  })

  bot.callbackQuery(/^edit_full:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await startCarForm(ctx, { id: ctx.match[1], keepPhotos: false })
  })

  bot.callbackQuery(/^edit_nophoto:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await startCarForm(ctx, { id: ctx.match[1], keepPhotos: true })
  })

  bot.callbackQuery(/^setcat:(\d+):(sedan|suv|crossover|premium|moto)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await db.query('UPDATE cars SET category = $1 WHERE id = $2', [ctx.match[2], ctx.match[1]])
    const view = await carEditorView(ctx.match[1])
    await showScreen(ctx, view ? `✅ Категорію оновлено\n\n${view.text}` : '❌ Авто не знайдено', { reply_markup: view?.kb })
  })

  // Фото
  bot.on('message:photo', async (ctx, next) => {
    const userId = ctx.from.id
    if (!await isAdmin(userId)) return next()
    const raw = await redis.get(`addcar:${userId}`)
    if (!raw) return next()
    const session: AddCarSession = JSON.parse(raw)
    if (session.step !== 'photos') { await ctx.reply('📸 Фото — останній крок. Спочатку завершіть попередні.'); return }
    if (session.keepPhotos) { await ctx.reply('Фото лишаються без змін. Надішліть /done щоб зберегти.'); return }
    const currentCount = await redis.lLen(`photos_list:${userId}`)
    if (currentCount >= 10) { await ctx.reply('⚠️ Максимум 10 фото. Надішліть /done щоб зберегти.'); return }

    const photo = ctx.message.photo.at(-1)!

    // Дедуплікація — ігноруємо повторні події для того ж фото
    const dedupKey = `photo_dedup:${userId}:${photo.file_unique_id}`
    if (await redis.get(dedupKey)) return
    await redis.set(dedupKey, '1', { EX: 60 })

    try {
      const url = await uploadTelegramPhoto(ctx.api, photo.file_id, `respect-car/${session.sessionKey}`)

      // Атомарно додаємо URL в Redis LIST — rPush повертає новий розмір (без race condition)
      const listKey = `photos_list:${userId}`
      const count = await redis.rPush(listKey, url)
      await redis.expire(listKey, 7200)

      // Синхронізуємо сесію з поточним списком фото
      const freshRaw = await redis.get(`addcar:${userId}`)
      if (freshRaw) {
        const freshSession: AddCarSession = JSON.parse(freshRaw)
        const allPhotos = await redis.lRange(listKey, 0, -1)
        freshSession.photos = allPhotos
        await redis.set(`addcar:${userId}`, JSON.stringify(freshSession), { EX: 7200 })
      }

      await ctx.reply(`✅ Фото ${count}/10 збережено. Надішліть ще або /done`)
    } catch (err) {
      console.error('Photo upload error:', err)
      await ctx.reply('❌ Помилка завантаження фото. Спробуйте ще раз.')
    }
  })

  // Текстові повідомлення адміна
  bot.on('message:text', async (ctx, next) => {
    const userId = ctx.from.id
    const text = ctx.message.text
    if (text.startsWith('/')) return next()
    if (!await isAdmin(userId)) return next()

    const addcarRaw = await redis.get(`addcar:${userId}`)
    if (addcarRaw) {
      const session: AddCarSession = JSON.parse(addcarRaw)
      const stepKey = session.step as keyof typeof ADDCAR_STEPS
      if (stepKey === 'photos') { await ctx.reply('📸 Надсилайте фото або /done'); return }
      if (stepKey === 'category') { await ctx.reply('Оберіть категорію кнопкою:', { reply_markup: categoryKeyboard() }); return }
      const mutable = session as unknown as Record<string, unknown>
      mutable[stepKey] = text
      session.step = ADDCAR_STEPS[stepKey].next as AddCarSession['step']
      await redis.set(`addcar:${userId}`, JSON.stringify(session), { EX: 7200 })
      if (session.step === 'category') {
        await ctx.reply(ADDCAR_STEPS[stepKey].prompt, { ...HTML, reply_markup: categoryKeyboard() })
      } else {
        await ctx.reply(ADDCAR_STEPS[stepKey].prompt, HTML)
      }
      return
    }

    const editFieldRaw = await redis.get(`edit_field:${userId}`)
    if (editFieldRaw) {
      const { carId, field } = JSON.parse(editFieldRaw)
      const ALLOWED_FIELDS = ['title', 'price', 'year', 'mileage', 'engine', 'description']
      if (!ALLOWED_FIELDS.includes(field)) { await redis.del(`edit_field:${userId}`); await ctx.reply('❌ Недозволене поле'); return }
      await db.query(`UPDATE cars SET ${field} = $1 WHERE id = $2`, [text, carId])
      await redis.del(`edit_field:${userId}`)
      const view = await carEditorView(carId)
      await ctx.reply(view ? `✅ Збережено!\n\n${view.text}` : '❌ Авто не знайдено', { ...HTML, reply_markup: view?.kb ?? adminMenu() })
      return
    }

    const adminAction = await redis.get(`admin_action:${userId}`)
    if (adminAction === 'add_admin') {
      const newId = text.trim()
      if (!/^\d+$/.test(newId)) { await ctx.reply('❌ Невірний формат. Введіть числовий Telegram ID'); return }
      await db.query(`INSERT INTO admins (chat_id, username, added_by) VALUES ($1, $2, $3) ON CONFLICT (chat_id) DO NOTHING`, [newId, '', userId])
      await redis.del(`admin_action:${userId}`)
      let notified = true
      await ctx.api.sendMessage(Number(newId), '✅ Вас додано як адміна бота <b>Respect Car</b>\n\nНатисніть /admin для входу в панель', HTML)
        .catch(() => { notified = false })
      await setAdminCommands(ctx.api, newId)
      await ctx.reply(`✅ Адміна <code>${newId}</code> додано!${notified ? '' : '\n\n⚠️ Бот не може йому написати — нехай відкриє бота і натисне /start.'}`,
        { ...HTML, reply_markup: adminMenu() })
      return
    }

    return next()
  })
}
