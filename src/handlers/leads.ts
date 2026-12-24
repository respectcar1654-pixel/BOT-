import { Bot, Context, InlineKeyboard, Keyboard } from 'grammy'
import { db } from '../services/db'
import { redis } from '../services/redis'
import { getCar } from '../services/cars'
import { getSession, setSession, takeSession, type LeadSession, type LeadStep, type LeadType } from '../services/session'
import { isAdmin, notifyAllAdmins } from '../middleware/auth'
import { esc, formatDate, truncate } from '../lib/html'
import { parseContactPhone, parseUaPhone } from '../lib/phone'
import { showScreen } from '../lib/ui'
import { PHONE, PHONE_DISPLAY } from '../lib/business'
import { siteUrl } from '../services/cars'
import { homeKeyboard, mainMenu } from './menus'

// "📝 Залишити заявку": name → phone → budget → wishes → confirm. Offers about a specific car
// and requests to sell one skip the budget.

export const LEAD_LABELS: Record<string, string> = {
  zayavka: '📝 Заявка', car: '🚗 Хоче авто', similar: '🔎 Підібрати схоже', ssha: '🇺🇸 Авто з США',
  moto: '🏍 Мотоцикл', prodazh: '🚗 Продаж авто', vykup: '💰 Викуп авто', site_form: '🌐 Сайт',
}

const TITLES: Record<LeadType, string> = {
  zayavka: '📝 <b>Залишити заявку</b>',
  car: '📝 <b>Хочу це авто</b>',
  similar: '🔎 <b>Підібрати схоже</b>',
  ssha: '🇺🇸 <b>Авто з США під ключ</b>',
  moto: '🏍 <b>Мотоцикл під замовлення</b>',
  prodazh: '🚗 <b>Залишити авто на продаж</b>',
  vykup: '💰 <b>Викуп авто</b>',
}

const WISHES: Record<LeadType, string> = {
  zayavka: '💬 Що шукаєте? Марка, модель, рік, побажання:',
  car: '💬 Є питання чи побажання щодо цього авто?',
  similar: '💬 Що важливо у новому авто? Рік, пробіг, двигун, побажання:',
  ssha: '💬 Яку марку, модель і рік розглядаєте?',
  moto: '💬 Яку марку і модель мотоцикла розглядаєте?',
  prodazh: '💬 Марка, модель, рік та бажана ціна вашого авто?',
  vykup: '💬 Марка, модель, рік та стан вашого авто?',
}

const BUDGETS = ['до $5 000', '$5 000 – 10 000', '$10 000 – 15 000', '$15 000 – 25 000', 'від $25 000', 'Ще не визначився']
const withBudget = (t: LeadType) => t === 'zayavka' || t === 'similar' || t === 'ssha' || t === 'moto'
/** Without the car's description a request to sell it is useless to the manager. */
const wishesRequired = (t: LeadType) => t === 'prodazh' || t === 'vykup'

const MAX_PER_HOUR = 3
const sentKey = (userId: number) => `lead_sent:${userId}`
const limitKey = (userId: number) => `lead_limit:${userId}`
const SHARE = '📱 Поділитись номером'
const CANCEL = '❌ Скасувати'

const withCancel = (kb = new InlineKeyboard()) => kb.text(CANCEL, 'lead_cancel')
const removeKeyboard = { remove_keyboard: true as const }

const limitText = `⏳ Ви вже залишили кілька заявок — менеджер скоро зв'яжеться.\n\nТерміново? Телефонуйте: ${PHONE}`

async function ask(ctx: Context, s: LeadSession) {
  const html = { parse_mode: 'HTML' as const }
  switch (s.step) {
    case 'name': {
      const first = ctx.from?.first_name?.trim()
      const kb = new InlineKeyboard()
      if (first) kb.text(`👤 ${truncate(first, 30)}`, 'lead_name').row()
      const about = s.carTitle ? `\n🚗 ${esc(s.carTitle)}` : ''
      await ctx.reply(`${TITLES[s.type]}${about}\n\nЯк вас звати?`, { ...html, reply_markup: withCancel(kb) })
      return
    }
    case 'phone':
      await ctx.reply(`📱 Ваш номер телефону?\n\nНатисніть кнопку внизу або напишіть номер, наприклад 068 123 45 67`, {
        reply_markup: new Keyboard().requestContact(SHARE).row().text(CANCEL).resized().oneTime(),
      })
      return
    case 'budget': {
      const kb = new InlineKeyboard()
      BUDGETS.forEach((b, i) => { kb.text(b, `lead_budget:${i}`); if (i % 2) kb.row() })
      await ctx.reply('💵 Який бюджет розглядаєте?', { reply_markup: withCancel(kb) })
      return
    }
    case 'wishes': {
      const kb = new InlineKeyboard()
      if (!wishesRequired(s.type)) kb.text('⏭ Пропустити', 'lead_skip').row()
      await ctx.reply(WISHES[s.type], { reply_markup: withCancel(kb) })
      return
    }
    case 'confirm':
      await ctx.reply(`Перевірте заявку:\n\n${summary(s)}`, {
        ...html,
        reply_markup: withCancel(new InlineKeyboard().text('✅ Надіслати', 'lead_send').row().text('✏️ Заповнити заново', 'lead_restart').row()),
      })
  }
}

function summary(s: LeadSession): string {
  return [
    TITLES[s.type],
    s.carTitle && `🚗 ${esc(s.carTitle)}`,
    `👤 ${esc(s.name)}`,
    `📞 ${esc(s.phone)}`,
    s.budget && `💵 ${esc(s.budget)}`,
    s.wishes && `💬 ${esc(s.wishes)}`,
  ].filter(Boolean).join('\n')
}

async function advance(ctx: Context, s: LeadSession, step: LeadStep) {
  s.step = step
  await setSession(ctx.from!.id, s)
  await ask(ctx, s)
}

export async function startLead(ctx: Context, type: LeadType, carId?: number) {
  const userId = ctx.from!.id
  if (Number(await redis.get(limitKey(userId))) >= MAX_PER_HOUR) {
    await ctx.reply(limitText, { reply_markup: homeKeyboard() })
    return
  }
  const s: LeadSession = { type, step: 'name' }
  if (carId !== undefined) {
    const car = await getCar(carId)
    if (!car) { await ctx.reply('😔 Цього авто вже немає в каталозі.', { reply_markup: homeKeyboard() }); return }
    // The car was sold while its card stayed open in the chat.
    if (type === 'car' && car.is_sold) s.type = 'similar'
    s.carId = car.id
    s.carTitle = [car.title, car.price].filter(Boolean).join(' — ')
  }
  await advance(ctx, s, 'name')
}

async function acceptPhone(ctx: Context, s: LeadSession, phone: string) {
  s.phone = phone
  // Inline buttons and "remove the reply keyboard" can't travel in one message.
  await ctx.reply(`✅ Номер: ${phone}`, { reply_markup: removeKeyboard })
  await advance(ctx, s, withBudget(s.type) ? 'budget' : 'wishes')
}

/** Saves the lead and returns its number. The old table is the fallback: a lead is never lost. */
async function saveLead(ctx: Context, s: LeadSession): Promise<number> {
  const { id, username = '' } = ctx.from!
  try {
    const res = await db.query<{ id: number }>(
      `INSERT INTO leads (telegram_id, username, name, phone, type, car_id, car_title, budget, wishes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [id, username, s.name, s.phone, s.type, s.carId ?? null, s.carTitle ?? '', s.budget ?? '', s.wishes ?? '']
    )
    return res.rows[0].id
  } catch (err) {
    console.error('leads insert failed, saving to applications:', err)
    const res = await db.query<{ id: number }>(
      `INSERT INTO applications (user_id, username, full_name, phone, type, data) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [id, username, s.name, s.phone, s.type, JSON.stringify({ details: s.wishes, budget: s.budget, car: s.carTitle })]
    )
    return res.rows[0].id
  }
}

async function submit(ctx: Context, s: LeadSession) {
  const user = ctx.from!
  // The form is already taken out of Redis: a failing counter must not lose it.
  const count = await redis.incr(limitKey(user.id)).catch(() => 0)
  if (count === 1) await redis.expire(limitKey(user.id), 3600).catch(() => {})
  if (count > MAX_PER_HOUR) { await showScreen(ctx, limitText, { reply_markup: homeKeyboard() }); return }

  let id: number
  try {
    id = await saveLead(ctx, s)
  } catch (err) {
    console.error('Lead not saved:', err)
    await redis.decr(limitKey(user.id)).catch(() => {})
    await setSession(user.id, s).catch(() => {})
    await ctx.reply(`⚠️ Не вдалося надіслати заявку. Спробуйте ще раз або зателефонуйте: ${PHONE_DISPLAY}`, {
      reply_markup: withCancel(new InlineKeyboard().text('🔄 Спробувати ще раз', 'lead_send').row()),
    })
    return
  }

  // Admins first: the client may have blocked the bot, and that must not cost the lead.
  const link = s.carId !== undefined ? await getCar(s.carId).catch(() => null) : null
  const kb = new InlineKeyboard().url('💬 Написати клієнту', `tg://user?id=${user.id}`)
  const fallback = user.username ? new InlineKeyboard().url('💬 Написати клієнту', `https://t.me/${user.username}`) : undefined
  await notifyAllAdmins(ctx.api,
    `📩 <b>Нова заявка #${id} — ${LEAD_LABELS[s.type]}</b>\n\n` +
    (s.carTitle ? `🚗 <b>Авто:</b> ${link ? `<a href="${esc(siteUrl(link))}">${esc(s.carTitle)}</a>` : esc(s.carTitle)}\n` : '') +
    `👤 <b>Ім'я:</b> ${esc(s.name)}\n📞 <b>Телефон:</b> ${esc(s.phone)}\n` +
    (s.budget ? `💵 <b>Бюджет:</b> ${esc(s.budget)}\n` : '') +
    (s.wishes ? `💬 <b>Побажання:</b> ${esc(s.wishes)}\n` : '') +
    `🔗 ${user.username ? `@${esc(user.username)}` : 'немає username'}\n📅 ${formatDate(new Date())}`,
    kb, fallback).catch(err => console.error(`Admins not told about lead #${id}:`, err))

  await showScreen(ctx,
    `✅ <b>Заявку #${id} прийнято!</b>\n\nДякуємо, менеджер зв'яжеться протягом 30 хвилин у робочий час.\n📞 ${PHONE}`,
    { reply_markup: mainMenu(await isAdmin(user.id)) })
}

/** Drops an unfinished form, and the phone keyboard with it. */
async function abandon(ctx: Context) {
  const s = await takeSession(ctx.from!.id)
  if (s?.step === 'phone') await ctx.reply('✖️ Заповнення заявки скасовано.', { reply_markup: removeKeyboard })
}

/** Must be registered before other handlers: any command or unrelated button leaves the form. */
export function registerLeadGuards(bot: Bot) {
  bot.on('callback_query:data', async (ctx, next) => {
    if (!ctx.callbackQuery.data.startsWith('lead_')) await abandon(ctx)
    return next()
  })
  bot.on('message:text', async (ctx, next) => {
    if (ctx.message.text.startsWith('/')) await abandon(ctx)
    return next()
  })
}

export function registerLeadHandlers(bot: Bot) {
  bot.callbackQuery(/^lead:(zayavka|ssha|moto|prodazh|vykup)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await startLead(ctx, ctx.match[1] as LeadType)
  })
  // Buttons of the first client menu, still present in old messages.
  bot.callbackQuery(/^(prodazh|vykup|ssha|moto)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await startLead(ctx, ctx.match[1] as LeadType)
  })
  bot.callbackQuery(/^lead:(car|similar):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await startLead(ctx, ctx.match[1] as LeadType, Number(ctx.match[2]))
  })

  bot.callbackQuery('lead_cancel', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Скасовано' })
    await abandon(ctx)
    await showScreen(ctx, 'Оберіть, що вас цікавить:', { reply_markup: mainMenu(await isAdmin(ctx.from.id)) })
  })

  // Every form button checks the step, so a button pressed twice or in an old message does nothing.
  const onStep = (step: LeadStep, run: (ctx: Context & { match: string | RegExpMatchArray }, s: LeadSession) => Promise<void>) =>
    async (ctx: Context & { match: string | RegExpMatchArray }) => {
      await ctx.answerCallbackQuery()
      const s = await getSession(ctx.from!.id)
      if (s?.step === step) { await run(ctx, s); return }
      if (!s && ctx.match === 'lead_send' && await redis.exists(sentKey(ctx.from!.id))) return
      if (!s) await ctx.reply('⌛ Ця заявка вже неактивна. Почніть нову:', { reply_markup: mainMenu(await isAdmin(ctx.from!.id)) })
    }

  bot.callbackQuery('lead_name', onStep('name', async (ctx, s) => {
    s.name = truncate(ctx.from!.first_name, 100)
    await advance(ctx, s, 'phone')
  }))
  bot.callbackQuery(/^lead_budget:([0-5])$/, onStep('budget', async (ctx, s) => {
    s.budget = BUDGETS[Number(ctx.match[1])]
    await ctx.editMessageText(`💵 Бюджет: ${s.budget}`).catch(() => {})
    await advance(ctx, s, 'wishes')
  }))
  bot.callbackQuery('lead_skip', onStep('wishes', async (ctx, s) => {
    if (wishesRequired(s.type)) return
    s.wishes = undefined
    await advance(ctx, s, 'confirm')
  }))
  bot.callbackQuery('lead_restart', onStep('confirm', async (ctx, s) => {
    await advance(ctx, { type: s.type, step: 'name', carId: s.carId, carTitle: s.carTitle }, 'name')
  }))
  bot.callbackQuery('lead_send', onStep('confirm', async (ctx) => {
    // Set before the form is taken, so the second of two quick presses already sees it.
    await redis.set(sentKey(ctx.from!.id), '1', { EX: 60 })
    const s = await takeSession(ctx.from!.id)
    if (s) await submit(ctx, s)
  }))

  bot.on('message:contact', async (ctx, next) => {
    const s = await getSession(ctx.from.id)
    if (s?.step !== 'phone') return next()
    const { contact } = ctx.message
    const phone = contact.user_id === ctx.from.id ? parseContactPhone(contact.phone_number) : null
    if (!phone) { await ctx.reply('Це чужий контакт. Натисніть кнопку «📱 Поділитись номером» або напишіть свій номер.'); return }
    await acceptPhone(ctx, s, phone)
  })

  bot.on('message:text', async (ctx, next) => {
    const text = ctx.message.text.trim()
    if (text.startsWith('/')) return next()
    const s = await getSession(ctx.from.id)
    if (!s) return next()

    if (s.step === 'name') {
      if (text.length < 2 || text.length > 100) { await ctx.reply("Напишіть, будь ласка, ваше ім'я (від 2 до 100 символів):"); return }
      s.name = text
      await advance(ctx, s, 'phone')
    } else if (s.step === 'phone') {
      if (text === CANCEL) {
        await abandon(ctx)
        await ctx.reply('Оберіть, що вас цікавить:', { reply_markup: mainMenu(await isAdmin(ctx.from.id)) })
        return
      }
      const phone = parseUaPhone(text)
      if (!phone) { await ctx.reply('⚠️ Не схоже на український номер. Приклад: 068 123 45 67 або +380681234567'); return }
      await acceptPhone(ctx, s, phone)
    } else if (s.step === 'wishes') {
      s.wishes = truncate(text, 1000)
      await advance(ctx, s, 'confirm')
    } else {
      // budget / confirm are answered with buttons — show them again.
      await ask(ctx, s)
    }
  })

  // Photos, voice, stickers… Sellers send pictures of the car here: keep the form open.
  bot.chatType('private').on('message', async (ctx, next) => {
    const s = ctx.message.text || ctx.message.pinned_message ? null : await getSession(ctx.from.id)
    if (!s) return next()
    const { caption, media_group_id: album } = ctx.message
    // Every photo of an album is a message of its own; answer only the first.
    if (album && !await redis.set(`album:${ctx.from.id}:${album}`, '1', { NX: true, EX: 60 })) return
    if (s.step === 'wishes' && caption?.trim()) {
      s.wishes = truncate(caption.trim(), 1000)
      await advance(ctx, s, 'confirm')
      return
    }
    await ctx.reply('✍️ Тут потрібна відповідь текстом або кнопкою. Фото можна буде надіслати менеджеру напряму.')
    await ask(ctx, s)
  })
}
