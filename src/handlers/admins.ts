import { Bot, InlineKeyboard, Keyboard, type Api, type Context } from 'grammy'
import { db } from '../services/db'
import { redis } from '../services/redis'
import { isAdmin, isSuperAdmin, refreshAdminProfile } from '../middleware/auth'
import { esc, truncate } from '../lib/html'
import { parseContactPhone } from '../lib/phone'
import { showScreen } from '../lib/ui'
import { adminMenu } from './menus'

interface AdminRow { chat_id: string; username: string; first_name: string; phone: string; role: string; show_to_clients: boolean }

const nameOf = (a: AdminRow) => a.first_name || (a.username ? `@${a.username}` : a.chat_id)

// `username` holds the placeholder 'superadmin' until that admin first talks to the bot.
const realUsername = (a: AdminRow) => (a.username === 'superadmin' && !a.first_name ? '' : a.username)

async function showAdmins(ctx: Context) {
  const res = await db.query<AdminRow>(
    `SELECT chat_id, COALESCE(username, '') AS username, COALESCE(first_name, '') AS first_name,
            COALESCE(phone, '') AS phone, COALESCE(role, 'admin') AS role, show_to_clients
       FROM admins ORDER BY created_at, id`
  )
  const kb = new InlineKeyboard()
  let text = '👥 <b>Адміністратори</b>\n\n'
  for (const a of res.rows) {
    const username = realUsername(a)
    text += `${a.role === 'superadmin' ? '👑' : '👤'} <b>${esc(a.first_name || 'Без імені')}</b>` +
      `${username ? ` — <a href="https://t.me/${esc(username)}">@${esc(username)}</a>` : ''}\n` +
      `${a.phone ? `📱 ${esc(a.phone)}\n` : ''}🆔 <code>${a.chat_id}</code> · ${a.role === 'superadmin' ? 'супер-адмін' : 'адмін'}\n` +
      `Показувати клієнтам: ${a.show_to_clients ? '✅' : '❌'}` +
      `${a.show_to_clients && !username && !a.phone ? ' ⚠️ немає ні username, ні телефону' : ''}\n\n`
    kb.text(`${a.show_to_clients ? '✅' : '❌'} Показувати клієнтам: ${truncate(nameOf(a), 24)}`, `adm_show:${a.chat_id}:${a.show_to_clients ? 0 : 1}`).row()
    if (!isSuperAdmin(a.chat_id)) kb.text(`🗑 Видалити ${truncate(nameOf(a), 24)}`, `del_admin:${a.chat_id}`).row()
  }
  kb.text('📱 Поділитись номером', 'adm_phone').row().text('➕ Додати адміна', 'admin_add').row().text('⚙️ Адмін панель', 'admin_home')
  await showScreen(ctx, text, { reply_markup: kb })
}

export const CLIENT_COMMANDS = [{ command: 'start', description: '🏠 Головне меню' }]
const ADMIN_COMMANDS = [
  { command: 'start', description: '🏠 Головне меню клієнта' },
  { command: 'admin', description: '⚙️ Адмін панель' },
  { command: 'addcar', description: '🚗 Додати авто в каталог' },
  { command: 'deletecars', description: '🗑 Прибрати авто з каталогу' },
  { command: 'done', description: '✅ Завершити додавання авто' },
]

/** The admin commands are listed only in admins' own chats. */
export const setAdminCommands = (api: Api, chatId: number | string) =>
  api.setMyCommands(ADMIN_COMMANDS, { scope: { type: 'chat', chat_id: Number(chatId) } })
    // "chat not found" until that person opens the bot.
    .catch((err) => console.error(`Commands for admin ${chatId} not set:`, err.message))

/** Fills names and usernames of admins who haven't written to the bot since the columns appeared. */
export async function syncAdmins(api: Api) {
  const res = await db.query<{ chat_id: string }>('SELECT chat_id FROM admins')
  for (const { chat_id } of res.rows) {
    try {
      const chat = await api.getChat(chat_id)
      if (chat.type === 'private') await refreshAdminProfile({ id: chat.id, username: chat.username, first_name: chat.first_name })
    } catch (err) { console.error(`Admin ${chat_id} profile not loaded:`, err instanceof Error ? err.message : err) }
    await setAdminCommands(api, chat_id)
  }
}

export function registerAdminsHandlers(bot: Bot) {
  bot.callbackQuery('admin_admins', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await showAdmins(ctx)
  })

  bot.callbackQuery(/^adm_show:(-?\d+):([01])$/, async (ctx) => {
    if (!await isAdmin(ctx.from.id)) { await ctx.answerCallbackQuery(); return }
    const show = ctx.match[2] === '1'
    await db.query('UPDATE admins SET show_to_clients = $2 WHERE chat_id = $1', [ctx.match[1], show])
    await ctx.answerCallbackQuery({ text: show ? '✅ Клієнти бачать цей контакт' : '❌ Приховано від клієнтів' })
    await showAdmins(ctx)
  })

  bot.callbackQuery(/^del_admin:(-?\d+)$/, async (ctx) => {
    if (!await isAdmin(ctx.from.id)) { await ctx.answerCallbackQuery(); return }
    const id = ctx.match[1]
    if (isSuperAdmin(id)) { await ctx.answerCallbackQuery({ text: '⚠️ Супер-адміна видалити неможливо', show_alert: true }); return }
    await db.query('DELETE FROM admins WHERE chat_id = $1', [id])
    await ctx.api.deleteMyCommands({ scope: { type: 'chat', chat_id: Number(id) } }).catch(() => {})
    await ctx.answerCallbackQuery({ text: '✅ Адміна видалено' })
    await showAdmins(ctx)
  })

  bot.callbackQuery('adm_phone', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await ctx.reply('📱 Натисніть кнопку внизу, щоб додати свій номер. Клієнти побачать його, лише якщо увімкнено «Показувати клієнтам».', {
      reply_markup: new Keyboard().requestContact('📱 Поділитись номером').resized().oneTime(),
    })
  })

  // After the client form's own contact handler, which takes the message when a form is open.
  bot.on('message:contact', async (ctx, next) => {
    if (!await isAdmin(ctx.from.id)) return next()
    const { contact } = ctx.message
    const phone = contact.user_id === ctx.from.id ? parseContactPhone(contact.phone_number) : null
    if (!phone) { await ctx.reply('⚠️ Можна додати лише свій номер — кнопкою «📱 Поділитись номером».'); return }
    await db.query('UPDATE admins SET phone = $2 WHERE chat_id = $1', [ctx.from.id, phone])
    await ctx.reply(`✅ Номер ${phone} збережено`, { reply_markup: { remove_keyboard: true } })
    await ctx.reply('⚙️ <b>Адмін панель</b>', { parse_mode: 'HTML', reply_markup: adminMenu() })
  })

  bot.callbackQuery('admin_add', async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!await isAdmin(ctx.from.id)) return
    await redis.set(`admin_action:${ctx.from.id}`, 'add_admin', { EX: 300 })
    await ctx.reply('➕ Введіть Telegram ID нового адміна:')
  })
}
