import { Bot, Context, InlineKeyboard } from 'grammy'
import { db } from '../services/db'
import { isAdmin } from '../middleware/auth'
import { esc } from '../lib/html'
import { showScreen } from '../lib/ui'
import { ADDRESS, INSTAGRAM, MAPS_URL, PHONE, SITE, hoursText } from '../lib/business'
import { FAQ, MOTO_IMPORT_TEXT, SELL_TEXT, USA_TEXT } from '../content'
import { HOME, mainMenu, reviewsKeyboard } from './menus'
import { showCar } from './catalog'

export const mainMenuFor = async (ctx: Context) => mainMenu(await isAdmin(ctx.from!.id))

async function showManagers(ctx: Context) {
  const res = await db.query<{ username: string; first_name: string; phone: string }>(
    `SELECT username, first_name, phone FROM admins WHERE show_to_clients ORDER BY created_at, id`
  ).catch((err) => { console.error('Managers not loaded:', err); return { rows: [] } })
  // Someone with neither a username nor a phone can't be reached — don't show them.
  const managers = res.rows.filter(m => m.username || m.phone)

  const kb = new InlineKeyboard()
  let text = "📞 <b>Зв'язатися з менеджером</b>\n\n"
  if (managers.length === 0) {
    text += `Телефонуйте: ${PHONE}\n\n🕐 ${hoursText().replace(/\n/g, '\n🕐 ')}`
  } else {
    for (const m of managers) {
      const name = m.first_name || 'Менеджер'
      text += `👤 <b>${esc(name)}</b>${m.username ? ` — @${esc(m.username)}` : ''}${m.phone ? `\n📱 ${esc(m.phone)}` : ''}\n\n`
      if (m.username) kb.url(`💬 Написати: ${name}`, `https://t.me/${m.username}`).row()
    }
    text += `☎️ Телефон компанії: ${PHONE}`
  }
  await showScreen(ctx, text, { reply_markup: kb.text('📝 Залишити заявку', 'lead:zayavka').row().text(HOME, 'home') })
}

export function registerClientHandlers(bot: Bot) {
  // /start [car_ID]
  bot.command('start', async (ctx) => {
    if (!ctx.from) return
    const car = /^car_(\d{1,9})$/.exec(ctx.match)
    if (car) { await showCar(ctx, Number(car[1])); return }
    await ctx.reply(
      `👋 Вітаємо, ${esc(ctx.from.first_name || 'друже')}!\n\nЯ бот автомайданчику <b>Respect Car</b> у Харкові. ` +
      'Тут можна обрати авто чи мотоцикл в наявності, замовити з США або продати своє.\n\nОберіть, що вас цікавить:',
      { parse_mode: 'HTML', reply_markup: await mainMenuFor(ctx) }
    )
  })

  bot.callbackQuery('home', async (ctx) => {
    await ctx.answerCallbackQuery()
    await showScreen(ctx, '🏠 <b>Головне меню</b>\n\nОберіть, що вас цікавить:', { reply_markup: await mainMenuFor(ctx) })
  })

  const screens: Record<string, { text: string; kb: () => InlineKeyboard }> = {
    info_usa: {
      text: USA_TEXT,
      kb: () => new InlineKeyboard().text('📝 Замовити авто з США', 'lead:ssha').row()
        .text('🏍 Пригін мотоцикла', 'info_moto').row().url('🌐 Детальніше на сайті', `${SITE}/avto-z-ssha`).row().text(HOME, 'home'),
    },
    info_moto: {
      text: MOTO_IMPORT_TEXT,
      kb: () => new InlineKeyboard().text('📝 Замовити мотоцикл', 'lead:moto').row()
        .url('🌐 Детальніше на сайті', `${SITE}/motocykly`).row().text('◀️ Назад', 'info_usa').text(HOME, 'home'),
    },
    info_sell: {
      text: SELL_TEXT,
      kb: () => new InlineKeyboard().text('🚗 Залишити на продаж', 'lead:prodazh').row()
        .text('💵 Терміновий викуп', 'lead:vykup').row().url('🌐 Детальніше на сайті', `${SITE}/posluhy`).row().text(HOME, 'home'),
    },
    kontakty: {
      text: `📍 <b>Respect Car</b>\n\n${ADDRESS}\n📞 ${PHONE}\n\n🕐 <b>Графік роботи</b>\n${hoursText()}\n\n` +
        `<b>Instagram</b>\n${INSTAGRAM.map(i => `<a href="${i.url}">${i.handle}</a> — ${i.label}`).join('\n')}`,
      kb: () => new InlineKeyboard().url('🗺 Відкрити на карті', MAPS_URL).row()
        .text("📞 Зв'язатися з менеджером", 'managers').row().url('🌐 Сайт', SITE).text(HOME, 'home'),
    },
    reviews: {
      text: '⭐ <b>Відгуки про Respect Car</b>\n\nПочитайте враження наших клієнтів або залиште свій відгук:',
      kb: reviewsKeyboard,
    },
    faq: {
      text: '❓ <b>Часті питання</b>\n\nОберіть питання:',
      kb: () => {
        const kb = new InlineKeyboard()
        FAQ.forEach((f, i) => kb.text(f.q, `faq:${i}`).row())
        return kb.text(HOME, 'home')
      },
    },
  }
  for (const [key, screen] of Object.entries(screens)) {
    bot.callbackQuery(key, async (ctx) => {
      await ctx.answerCallbackQuery()
      await showScreen(ctx, screen.text, { reply_markup: screen.kb() })
    })
  }

  bot.callbackQuery(/^faq:(\d)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    const item = FAQ[Number(ctx.match[1])]
    if (!item) return
    await showScreen(ctx, `❓ <b>${esc(item.q)}</b>\n\n${esc(item.a)}`, {
      reply_markup: new InlineKeyboard().text('📝 Залишити заявку', 'lead:zayavka').row().text('◀️ Інші питання', 'faq').text(HOME, 'home'),
    })
  })

  bot.callbackQuery('managers', async (ctx) => {
    await ctx.answerCallbackQuery()
    await showManagers(ctx)
  })
}

/** Registered last: whatever nobody handled gets a hint and the menu instead of silence. */
export function registerFallback(bot: Bot) {
  bot.on('callback_query', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Ця кнопка вже не працює. Відкрийте меню: /start' })
  })
  bot.chatType('private').on('message', async (ctx) => {
    // The bot's own service events (pinned message, etc.) are not questions.
    if (ctx.message.pinned_message) return
    await ctx.reply('🤔 Не зовсім зрозумів. Оберіть потрібне в меню:', { reply_markup: await mainMenuFor(ctx) })
  })
}

