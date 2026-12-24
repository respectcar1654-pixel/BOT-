import { Bot, Context, InlineKeyboard } from 'grammy'
import { isAdmin } from '../middleware/auth'
import { getCar, setSold } from '../services/cars'
import { esc } from '../lib/html'
import { showScreen } from '../lib/ui'
import { isListKind, redrawList } from './carLists'
import { carEditorView } from './admin'

// "🏷 Продано". The question replaces the list / car card it was pressed in, and the answer
// brings that same view back. <origin> says which one: "<list>.<page>" or "edit".

async function backToOrigin(ctx: Context, carId: string, origin: string) {
  const [kind, page] = origin.split('.')
  if (isListKind(kind)) { await redrawList(ctx, kind, Number(page)); return }
  const view = await carEditorView(carId)
  await showScreen(ctx, view?.text ?? '❌ Авто не знайдено', { reply_markup: view?.kb })
}

export function registerSoldHandlers(bot: Bot) {
  bot.callbackQuery('admin_sold', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await showScreen(ctx, '🏷 <b>Продані авто</b>\n\nПродані лишаються на сайті з плашкою ПРОДАНО.', {
      reply_markup: new InlineKeyboard()
        .text('🏷 Позначити продане', 'list:tosell:0').row()
        .text('📋 Список проданих', 'list:sold:0').row()
        .text('⚙️ Адмін панель', 'admin_home'),
    })
  })

  bot.callbackQuery(/^sold_ask:(\d+):([01]):([\w.]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    const [, id, to, origin] = ctx.match
    const car = await getCar(id)
    if (!car) { await showScreen(ctx, '❌ Авто не знайдено'); return }
    const name = `<b>${esc(car.title)}</b> — ${esc(car.price)}`
    await showScreen(ctx,
      to === '1'
        ? `🏷 Позначити як продане?\n\n${name}\n\nНа сайті з'явиться плашка ПРОДАНО.`
        : `↩️ Зняти позначку «Продано»?\n\n${name}\n\nАвто знову буде у продажу.`,
      { reply_markup: new InlineKeyboard().text('✅ Так', `sold_set:${id}:${to}:${origin}`).text('✖️ Ні', `sold_no:${id}:${origin}`) })
  })

  bot.callbackQuery(/^sold_set:(\d+):([01]):([\w.]+)$/, async (ctx) => {
    if (!await isAdmin(ctx.from.id)) { await ctx.answerCallbackQuery(); return }
    const [, id, to, origin] = ctx.match
    let title: string | null
    try {
      title = await setSold(id, to === '1')
    } catch (err) {
      console.error('Sold flag not saved:', err)
      await ctx.answerCallbackQuery({ text: '❌ Не вдалося зберегти. Спробуйте ще раз.', show_alert: true })
      return
    }
    await ctx.answerCallbackQuery({
      text: title === null ? 'Авто не знайдено' : to === '1' ? '🏷 Позначено як продане' : '↩️ Знову у продажу',
    })
    await backToOrigin(ctx, id, origin)
  })

  bot.callbackQuery(/^sold_no:(\d+):([\w.]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Без змін' })
    if (!await isAdmin(ctx.from.id)) return
    await backToOrigin(ctx, ctx.match[1], ctx.match[2])
  })
}
