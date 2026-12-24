import { Bot, Context, InlineKeyboard, InputMediaBuilder } from 'grammy'
import { CATEGORIES, getCar, kindOf, listCatalog, normalizeCategory, photoUrl, siteUrl, type Car, type Kind } from '../services/cars'
import { esc, truncate } from '../lib/html'
import { showScreen } from '../lib/ui'
import { HOME } from './menus'

// Client catalog. Callback data:
//   cl:<a|m>:<category>:<page>                     — a list page
//   cc:<id>:<photo>:<a|m>.<category>.<page>        — a car card, with the list to go back to

const PAGE_SIZE = 6
const FILTERS = ['all', 'sedan', 'suv', 'crossover', 'premium'] as const
const CAPTION_MAX = 1024 // Telegram's limit for a photo caption, counted without markup

const code = (kind: Kind) => (kind === 'moto' ? 'm' : 'a')
const kindFrom = (c: string): Kind => (c === 'm' ? 'moto' : 'auto')

async function showList(ctx: Context, kind: Kind, category: string, requestedPage: number) {
  const cars = await listCatalog(kind, category)
  const available = cars.filter(c => !c.is_sold).length
  const pages = Math.max(1, Math.ceil(cars.length / PAGE_SIZE))
  const page = Math.min(Math.max(requestedPage, 0), pages - 1)
  const at = (p: number) => `cl:${code(kind)}:${category}:${p}`

  const kb = new InlineKeyboard()
  for (const car of cars.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
    const label = [car.title, car.year && !car.title.includes(car.year) ? car.year : '', car.price].filter(Boolean).join(' · ')
    kb.text(truncate(`${car.is_sold ? '🏷 ПРОДАНО · ' : ''}${label}`, 60), `cc:${car.id}:0:${code(kind)}.${category}.${page}`).row()
  }
  if (pages > 1) {
    kb.text('◀️', at((page - 1 + pages) % pages)).text(`${page + 1} / ${pages}`, 'noop').text('▶️', at((page + 1) % pages)).row()
  }
  if (kind === 'auto') {
    FILTERS.forEach((f, i) => {
      kb.text(`${f === category ? '● ' : ''}${f === 'all' ? 'Всі' : CATEGORIES[f]}`, `cl:a:${f}:0`)
      if (i === 2) kb.row()
    })
    kb.row()
  }
  const empty = cars.length === 0
  if (empty) kb.text('📝 Залишити заявку', kind === 'moto' ? 'lead:moto' : 'lead:zayavka').row()
  kb.text(HOME, 'home')

  const title = kind === 'moto' ? '🏍 <b>Мотоцикли</b>' : '🚗 <b>Авто в наявності</b>'
  const filter = category === 'all' ? '' : ` · ${CATEGORIES[category] ?? ''}`
  await showScreen(ctx, empty
    ? `${title}${filter}\n\nЗараз тут порожньо. Залиште заявку — підберемо під ваш запит.`
    : `${title}${filter}\nВ наявності: ${available}\n\nОберіть, щоб побачити фото та деталі:`,
  { reply_markup: kb })
}

function caption(car: Car): string {
  const useful = (v: string | null) => (v && v.trim() && v.trim() !== '0' ? v.trim() : '')
  const head = [
    car.is_sold ? '🏷 ПРОДАНО' : '',
    `${kindOf(car) === 'moto' ? '🏍' : '🚗'} ${truncate(car.title, 150)}`,
    `💰 ${truncate(car.price, 60)}`,
  ].filter(Boolean)
  const specs = [
    useful(car.year) && `📅 Рік: ${truncate(useful(car.year), 40)}`,
    useful(car.mileage) && `🔢 Пробіг: ${truncate(useful(car.mileage), 60)}`,
    useful(car.engine) && `⚙️ Двигун: ${truncate(useful(car.engine), 80)}`,
  ].filter(Boolean)
  const used = [...head, ...specs].join('\n').length + 10
  const description = useful(car.description).length > 2 ? truncate(useful(car.description), CAPTION_MAX - used) : ''
  return [
    ...head.map(l => `<b>${esc(l)}</b>`),
    specs.length ? `\n${esc(specs.join('\n'))}` : '',
    description ? `\n${esc(description)}` : '',
  ].filter(Boolean).join('\n')
}

function cardKeyboard(car: Car, photo: number, back: string): InlineKeyboard {
  const total = car.photos?.length ?? 0
  const kb = new InlineKeyboard()
  if (total > 1) {
    kb.text('◀️', `cc:${car.id}:${(photo - 1 + total) % total}:${back}`)
      .text(`📸 ${photo + 1} / ${total}`, 'noop')
      .text('▶️', `cc:${car.id}:${(photo + 1) % total}:${back}`).row()
  }
  if (car.is_sold) kb.text('🔎 Підібрати схоже', `lead:similar:${car.id}`).row()
  else kb.text(kindOf(car) === 'moto' ? '📝 Хочу цей мотоцикл' : '📝 Хочу це авто', `lead:car:${car.id}`).row()
  return kb.url('🌐 На сайті', siteUrl(car)).text('◀️ Назад', `cl:${back.replace(/\./g, ':')}`).row().text(HOME, 'home')
}

export async function showCar(ctx: Context, id: number, requestedPhoto = 0, backTo?: string) {
  const car = await getCar(id)
  if (!car || !car.is_active) {
    await showScreen(ctx, '😔 Цього авто вже немає в каталозі. Подивіться інші:', {
      reply_markup: new InlineKeyboard().text('🚗 Авто в наявності', 'cl:a:all:0').row().text('🏍 Мотоцикли', 'cl:m:all:0').row().text(HOME, 'home'),
    })
    return
  }
  const back = backTo ?? `${code(kindOf(car))}.all.0`
  const photos = car.photos ?? []
  const photo = requestedPhoto < photos.length ? requestedPhoto : 0
  const opts = { caption: caption(car), parse_mode: 'HTML' as const }
  const reply_markup = cardKeyboard(car, photo, back)

  if (photos.length > 0) {
    const url = photoUrl(photos[photo], car.is_sold)
    const msg = ctx.callbackQuery?.message
    try {
      if (msg && 'photo' in msg && msg.photo) {
        await ctx.editMessageMedia(InputMediaBuilder.photo(url, opts), { reply_markup })
      } else {
        await ctx.replyWithPhoto(url, { ...opts, reply_markup })
        if (msg) await ctx.deleteMessage().catch(() => {})
      }
      return
    } catch (err) {
      if (err instanceof Error && err.message.includes('message is not modified')) return
      console.error(`Photo ${photo} of car ${id} not shown:`, err)
      // Still show the card: the text matters more than the picture.
    }
  }
  await showScreen(ctx, opts.caption, { reply_markup })
}

export function registerCatalogHandlers(bot: Bot) {
  bot.callbackQuery(/^cl:(a|m):(\w+):(\d{1,4})$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    const category = normalizeCategory(ctx.match[2])
    await showList(ctx, kindFrom(ctx.match[1]), category in CATEGORIES ? category : 'all', Number(ctx.match[3]))
  })
  bot.callbackQuery(/^cc:(\d{1,9}):(\d{1,3}):((?:a|m)\.\w+\.\d{1,4})$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await showCar(ctx, Number(ctx.match[1]), Number(ctx.match[2]), ctx.match[3])
  })
}

