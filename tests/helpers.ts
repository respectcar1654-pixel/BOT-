// Runs the real bot against a local Postgres and Redis with Telegram replaced by a recorder:
// no request ever leaves the machine, so real clients and admins can't be messaged.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
process.env.REDIS_URL = process.env.TEST_REDIS_URL
process.env.TELEGRAM_BOT_TOKEN = '1:TEST'
process.env.TELEGRAM_ADMIN_CHAT_ID = '100'
for (const url of [process.env.DATABASE_URL, process.env.REDIS_URL]) {
  if (!url || !/\/\/[^/]*(127\.0\.0\.1|localhost)[:/]/.test(url)) {
    throw new Error('Set TEST_DATABASE_URL and TEST_REDIS_URL to local, disposable databases')
  }
}

import type { InlineKeyboardButton, Update } from 'grammy/types'
import { createBot, processUpdate } from '../src/bot'
import { db, initDB } from '../src/services/db'
import { redis } from '../src/services/redis'

export { db, redis, initDB }
export const ADMIN = 100
export const CLIENT = 200

export interface Call { method: string; payload: Record<string, any> }
export const calls: Call[] = []
/** Return an error description to make Telegram reject the call. */
export let reject: (call: Call) => string | undefined = () => undefined
export const setReject = (fn: typeof reject) => { reject = fn }

export const bot = createBot('1:TEST')
bot.botInfo = { id: 1, is_bot: true, first_name: 'Bot', username: 'rc_test_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as typeof bot.botInfo

let messageId = 1000
bot.api.config.use(async (_prev, method, payload) => {
  const call = { method, payload: payload as Record<string, any> }
  calls.push(call)
  const description = reject(call)
  if (description) return { ok: false, error_code: 400, description } as any
  return { ok: true, result: method.startsWith('send') ? { message_id: ++messageId, date: 0, chat: { id: call.payload.chat_id, type: 'private' } } : true } as any
})

let updateId = 0
const person = (id: number, extra = {}) => ({ id, is_bot: false, first_name: id === ADMIN ? 'Адмін' : 'Клі<єнт', username: id === ADMIN ? 'boss' : 'client_x', ...extra })

/** Sends an update and returns the calls it caused. */
async function push(update: Record<string, unknown>): Promise<Call[]> {
  calls.length = 0
  await processUpdate(bot, { update_id: ++updateId, ...update } as unknown as Update)
  return [...calls]
}

export function message(from: number, content: Record<string, unknown>, chat: Record<string, unknown> = { id: from, type: 'private' }) {
  return push({ message: { message_id: ++messageId, date: 0, chat, from: person(from), ...content } })
}
export const text = (from: number, t: string) =>
  message(from, { text: t, ...(t.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: t.split(' ')[0].length }] } : {}) })
export const press = (from: number, data: string, on: Record<string, unknown> = { text: 'x' }) =>
  push({ callback_query: { id: '1', chat_instance: '1', from: person(from), data, message: { message_id: ++messageId, date: 1, chat: { id: from, type: 'private' }, ...on } } })
export const contact = (from: number, phone: string, owner = from) =>
  message(from, { contact: { phone_number: phone, first_name: 'X', user_id: owner } })

/** Everything a person was shown by these calls, as one string. */
export const shown = (cs: Call[], to?: number) => cs
  .filter(c => to === undefined || String(c.payload.chat_id) === String(to))
  .map(c => c.payload.text ?? c.payload.caption ?? c.payload.media?.caption ?? '').join('\n')

export const buttons = (cs: Call[]): InlineKeyboardButton[] =>
  cs.flatMap(c => (c.payload.reply_markup?.inline_keyboard ?? []).flat())
export const callbacks = (cs: Call[]): string[] => buttons(cs).flatMap(b => ('callback_data' in b ? [b.callback_data] : []))

export async function reset() {
  setReject(() => undefined)
  await redis.flushDb()
  await db.query('DROP TABLE IF EXISTS leads, applications, cars, admins')
  await initDB()
  const photo = 'https://res.cloudinary.com/demo/image/upload/v1/car.jpg'
  await db.query(
    `INSERT INTO cars (id, title, price, year, mileage, engine, description, photos, category, is_active) VALUES
     (1, 'BMW_X5 *2022* <M>', '$25,000', '2022', '85 000 км', '3.0', $2, ARRAY[$1,$1,$1], 'suv', true),
     (2, 'Mitsubishi ASX', '$9900', '2015', '0', '1,8', '1', ARRAY[$1], 'КРОСОВЕР', true),
     (3, 'Suzuki GSX', '$8,600', '2018', '', '', '', '{}', 'moto', true),
     (4, 'Hidden Car', '$1', '', '', '', '', '{}', 'sedan', false)`, [photo, 'Опис & деталі '.repeat(120)])
  await db.query(`SELECT setval('cars_id_seq', 100)`)
  calls.length = 0
}

export async function close() {
  await db.end()
  await redis.close()
}
