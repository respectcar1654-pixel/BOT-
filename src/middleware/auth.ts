import type { Api, Bot, InlineKeyboard } from 'grammy'
import type { User } from 'grammy/types'
import { db } from '../services/db'
import { redis } from '../services/redis'

export async function isAdmin(chatId: number | string): Promise<boolean> {
  const res = await db.query('SELECT id FROM admins WHERE chat_id = $1', [String(chatId)])
  return res.rows.length > 0
}

export const isSuperAdmin = (chatId: number | string): boolean =>
  String(chatId) === process.env.TELEGRAM_ADMIN_CHAT_ID

/**
 * Sends an HTML message to every admin. A failure for one admin never affects the others and
 * is logged. `fallback` replaces the keyboard when Telegram rejects the first one: a
 * tg://user button is refused for clients whose privacy settings forbid linking to them.
 */
export async function notifyAllAdmins(api: Api, html: string, keyboard?: InlineKeyboard, fallback?: InlineKeyboard) {
  const res = await db.query<{ chat_id: string }>('SELECT chat_id FROM admins')
  await Promise.all(res.rows.map(async ({ chat_id }) => {
    const send = (reply_markup?: InlineKeyboard) =>
      api.sendMessage(chat_id, html, { parse_mode: 'HTML', reply_markup, link_preview_options: { is_disabled: true } })
    try {
      await send(keyboard)
    } catch (err) {
      if (!keyboard) { console.error(`Admin ${chat_id} not notified:`, err); return }
      await send(fallback).catch((err2) => console.error(`Admin ${chat_id} not notified:`, err2))
    }
  }))
}

/** Keeps an admin's stored name and @username current. Does nothing for everyone else. */
export async function refreshAdminProfile(user: Pick<User, 'id' | 'username' | 'first_name'>) {
  await db.query(
    `UPDATE admins SET username = $2, first_name = $3
      WHERE chat_id = $1 AND (username IS DISTINCT FROM $2 OR first_name IS DISTINCT FROM $3)`,
    [user.id, user.username ?? '', user.first_name ?? '']
  )
}

export function registerAdminProfileRefresh(bot: Bot) {
  bot.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) {
      // Once in 10 minutes per person is enough, and most people are not admins at all.
      const fresh = await redis.set(`profile_seen:${ctx.from.id}`, '1', { NX: true, EX: 600 }).catch(() => null)
      if (fresh) await refreshAdminProfile(ctx.from).catch((err) => console.error('Admin profile refresh failed:', err))
    }
    return next()
  })
}
