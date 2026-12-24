import 'dotenv/config'
import { createHash } from 'crypto'
import express from 'express'
import { v2 as cloudinary } from 'cloudinary'
import rateLimit from 'express-rate-limit'
import { db, initDB } from './services/db'
import { notifyAllAdmins } from './middleware/auth'
import { createBot, processUpdate } from './bot'
import { CLIENT_COMMANDS, syncAdmins } from './handlers/admins'
import { esc, formatDate, truncate, unescapeSite } from './lib/html'

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
})

const TOKEN = process.env.TELEGRAM_BOT_TOKEN!
const WEBHOOK_URL = process.env.WEBHOOK_URL || ''
// Without a secret anyone could post a forged "admin" update. When the variable is not set,
// derive one: Telegram learns it from setWebhook on every start.
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || createHash('sha256').update(`webhook:${TOKEN}`).digest('hex')
const PORT = process.env.PORT || 3000

const bot = createBot(TOKEN)

const app = express()
app.set('trust proxy', 1)
app.use(express.json())

const contactLimiter = rateLimit({ windowMs: 60_000, max: 5, message: { error: 'Забагато запитів. Спробуйте через хвилину.' } })
const webhookLimiter = rateLimit({ windowMs: 1_000, max: 30 })

app.get('/health', (_, res) => res.json({ status: 'ok' }))

app.post('/api/contact', contactLimiter, async (req, res) => {
  try {
    const { name, phone, message } = req.body ?? {}
    if (!name || !phone) return res.status(400).json({ error: 'Missing fields' })
    const lead = {
      name: truncate(unescapeSite(name), 200),
      phone: truncate(unescapeSite(phone), 50),
      message: message ? truncate(unescapeSite(message), 1000) : '',
    }
    const result = await db.query(
      `INSERT INTO applications (user_id, full_name, phone, type, data) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [0, lead.name, lead.phone, 'site_form', JSON.stringify({ message: lead.message })]
    )
    await notifyAllAdmins(bot.api,
      `🌐 <b>Заявка #${result.rows[0].id} з сайту</b>\n\n👤 <b>Ім'я:</b> ${esc(lead.name)}\n📞 <b>Телефон:</b> ${esc(lead.phone)}` +
      `${lead.message ? `\n💬 <b>Повідомлення:</b> ${esc(lead.message)}` : ''}\n📅 ${formatDate(new Date())}`
    )
    res.json({ success: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

app.post('/webhook', webhookLimiter, (req, res) => {
  if (req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRET) { res.sendStatus(403); return }
  // Answer first: Telegram re-sends an update that takes too long.
  res.sendStatus(200)
  void processUpdate(bot, req.body)
})

process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err))

async function main() {
  // Migrations and bot info first, so the very first request already finds everything in place.
  await initDB()
  await bot.init()
  app.listen(PORT, () => console.log(`Server on port ${PORT}`))

  if (WEBHOOK_URL) {
    await bot.api.setWebhook(`${WEBHOOK_URL}/webhook`, { secret_token: WEBHOOK_SECRET })
    console.log(`Webhook set: ${WEBHOOK_URL}/webhook`)
  } else {
    bot.catch((err) => console.error('Update failed:', err.error))
    void bot.start()
    console.log('Bot started (polling)')
  }

  await bot.api.setMyCommands(CLIENT_COMMANDS)
  await bot.api.setMyCommands(CLIENT_COMMANDS, { scope: { type: 'all_private_chats' } })
  await syncAdmins(bot.api)
}

main().catch((err) => {
  console.error('Startup failed:', err)
  process.exit(1)
})
