import { Bot, InlineKeyboard } from 'grammy'
import { redis } from '../services/redis'
import { db } from '../services/db'
import { isAdmin } from '../middleware/auth'
import { uploadTelegramPhoto, TELEGRAM_MAX_FILE_BYTES } from '../services/photos'

// "🖼 Головне фото": the admin sends one photo and it replaces photos[0] — the cover the
// site shows in the catalog. The rest of the gallery is kept.
//
// Waiting-for-photo mode lasts until a photo arrives, the admin cancels, presses any other
// button / sends a command, or STATE_TTL runs out — so it can't swallow /addcar photos or
// text meant for another edit.

const STATE_TTL = 600
const stateKey = (userId: number) => `edit_cover:${userId}`

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const cancelKeyboard = (carId: string) =>
  new InlineKeyboard().text('❌ Скасувати', `edit_cover_cancel:${carId}`)

const afterKeyboard = (carId: string) =>
  new InlineKeyboard().text('🖼 Змінити ще раз', `edit_cover:${carId}`).text('◀️ До авто', `edit_car:${carId}`)

function catalogUrl(category: string): string | null {
  const site = process.env.SITE_URL
  if (!site) return null
  return `${site.replace(/\/$/, '')}${category === 'moto' ? '/motocykly/catalog' : '/avto'}`
}

export function registerCoverHandlers(bot: Bot) {
  // Any other button or command leaves cover mode.
  bot.on('callback_query:data', async (ctx, next) => {
    if (!ctx.callbackQuery.data.startsWith('edit_cover')) await redis.del(stateKey(ctx.from.id))
    return next()
  })
  bot.on('message:text', async (ctx, next) => {
    if (ctx.message.text.startsWith('/')) {
      await redis.del(stateKey(ctx.from.id))
      return next()
    }
    if (!(await redis.exists(stateKey(ctx.from.id))) || !(await isAdmin(ctx.from.id))) return next()
    const raw = await redis.get(stateKey(ctx.from.id))
    const carId = raw ? (JSON.parse(raw) as { carId: string }).carId : ''
    await ctx.reply('📸 Надішліть нове головне фото (як фото або файлом-зображенням).', {
      reply_markup: carId ? cancelKeyboard(carId) : undefined,
    })
  })

  bot.callbackQuery(/^edit_cover:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    const userId = ctx.from.id
    if (!await isAdmin(userId)) return
    const carId = ctx.match[1]

    const res = await db.query<{ title: string; photos: string[] | null }>(
      'SELECT title, photos FROM cars WHERE id = $1', [carId]
    )
    if (res.rows.length === 0) { await ctx.reply('❌ Авто не знайдено'); return }
    const { title, photos } = res.rows[0]

    await redis.del(`edit_field:${userId}`)
    await redis.set(stateKey(userId), JSON.stringify({ carId }), { EX: STATE_TTL })

    const prompt =
      `🖼 <b>${escapeHtml(title)}</b>\n\n` +
      `${photos?.[0] ? 'Це поточне головне фото.' : 'У цього авто ще немає фото.'}\n` +
      'Надішліть <b>одне</b> нове фото — воно стане головним на сайті. Решта фото залишаться.\n' +
      '<i>Для максимальної якості можна надіслати файлом.</i>'
    const opts = { parse_mode: 'HTML' as const, reply_markup: cancelKeyboard(carId) }

    if (photos?.[0]) {
      try {
        await ctx.replyWithPhoto(photos[0], { caption: prompt, ...opts })
        return
      } catch (err) {
        console.error('Cover preview failed, falling back to text:', err)
      }
    }
    await ctx.reply(prompt, opts)
  })

  bot.callbackQuery(/^edit_cover_cancel:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Скасовано' })
    await redis.del(stateKey(ctx.from.id))
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {})
    await ctx.reply('✖️ Зміну головного фото скасовано.', {
      reply_markup: new InlineKeyboard().text('◀️ До авто', `edit_car:${ctx.match[1]}`),
    })
  })

  bot.on(['message:photo', 'message:document'], async (ctx, next) => {
    const userId = ctx.from.id
    if (!(await redis.exists(stateKey(userId)))) return next()
    if (!await isAdmin(userId)) return next()

    const msg = ctx.message
    let fileId: string
    let fileSize: number | undefined
    if (msg.photo) {
      const largest = msg.photo.at(-1)!
      fileId = largest.file_id
      fileSize = largest.file_size
    } else {
      const doc = msg.document!
      if (!doc.mime_type?.startsWith('image/')) {
        await ctx.reply('⚠️ Це не зображення. Надішліть фото (JPG, PNG, WEBP, HEIC).')
        return
      }
      fileId = doc.file_id
      fileSize = doc.file_size
    }
    if (fileSize && fileSize > TELEGRAM_MAX_FILE_BYTES) {
      await ctx.reply('⚠️ Файл більший за 20 МБ — Telegram не дає боту його завантажити. Надішліть фото меншого розміру.')
      return
    }

    // Claim the state atomically: photos from one album arrive as parallel updates and
    // exactly one of them may become the cover — the rest are ignored.
    const raw = await redis.getDel(stateKey(userId))
    if (!raw) return
    const { carId } = JSON.parse(raw) as { carId: string }

    const status = await ctx.reply('⏳ Завантажую фото…')
    let url: string
    let updated: { title: string; category: string; count: number } | undefined
    try {
      url = await uploadTelegramPhoto(ctx.api, fileId, `respect-car/cars/${carId}`, msg.document ? { format: 'jpg' } : {})
      // Replace only the first element; keep the rest of the gallery as is.
      const res = await db.query<{ title: string; category: string; count: number }>(
        `UPDATE cars
            SET photos = ARRAY[$1::text] || COALESCE(photos[2:], '{}')
          WHERE id = $2
          RETURNING title, category, cardinality(photos) AS count`,
        [url, carId]
      )
      updated = res.rows[0]
    } catch (err) {
      console.error('Cover photo update failed:', err)
      // Give the admin another try with the same car.
      await redis.set(stateKey(userId), raw, { EX: STATE_TTL })
      await ctx.reply('❌ Не вдалося оновити фото. Спробуйте надіслати його ще раз.', {
        reply_markup: cancelKeyboard(carId),
      })
      return
    } finally {
      await ctx.api.deleteMessage(status.chat.id, status.message_id).catch(() => {})
    }

    if (!updated) {
      await ctx.reply('❌ Авто не знайдено — можливо, його видалили.')
      return
    }

    // The cover is saved — from here on a failure may only degrade the confirmation.
    const link = catalogUrl(updated.category)
    const caption =
      `✅ Головне фото оновлено\n🚗 <b>${escapeHtml(updated.title)}</b>\n📸 Фото в галереї: ${updated.count}` +
      (link ? `\n\n🌐 Вже на сайті: ${escapeHtml(link)}` : '')
    const opts = { parse_mode: 'HTML' as const, reply_markup: afterKeyboard(carId) }
    try {
      // The stored URL, not the incoming file_id: a document's file_id can't be sent as a photo.
      await ctx.replyWithPhoto(url, { caption, ...opts })
    } catch (err) {
      console.error('Cover confirmation photo failed, sending text:', err)
      await ctx.reply(caption, opts).catch(() => {})
    }
  })
}
