import { Bot, BotError } from 'grammy'
import type { Update } from 'grammy/types'
import { registerAdminProfileRefresh } from './middleware/auth'
import { registerCoverHandlers } from './handlers/cover'
import { registerLeadGuards, registerLeadHandlers } from './handlers/leads'
import { registerCarListHandlers } from './handlers/carLists'
import { registerSoldHandlers } from './handlers/sold'
import { registerAdminsHandlers } from './handlers/admins'
import { registerAdminHandlers } from './handlers/admin'
import { registerCatalogHandlers } from './handlers/catalog'
import { registerClientHandlers, registerFallback } from './handlers/client'
import { homeKeyboard } from './handlers/menus'

export function createBot(token: string) {
  const bot = new Bot(token, { client: { timeoutSeconds: 60 } })

  // The order matters: a handler that doesn't recognise an update passes it on with next().
  registerAdminProfileRefresh(bot)
  // Before every command and button handler: these two leave an unfinished input mode.
  registerCoverHandlers(bot)
  registerLeadGuards(bot)
  // An open client form takes the text before the admin's text handler does.
  registerLeadHandlers(bot)
  registerCarListHandlers(bot)
  registerSoldHandlers(bot)
  registerAdminsHandlers(bot)
  registerAdminHandlers(bot)
  registerCatalogHandlers(bot)
  registerClientHandlers(bot)
  registerFallback(bot)
  return bot
}

/** Handles one update. Never rejects: an unhandled rejection would stop the whole process. */
export async function processUpdate(bot: Bot, update: Update) {
  try {
    await bot.handleUpdate(update)
  } catch (err) {
    console.error(`Update ${update?.update_id} failed:`, err instanceof BotError ? err.error : err)
    if (!(err instanceof BotError) || err.ctx.chat?.type !== 'private') return
    // A button would keep spinning, and silence reads as "the bot is dead".
    if (err.ctx.callbackQuery) await err.ctx.answerCallbackQuery().catch(() => {})
    await err.ctx.reply('⚠️ Щось пішло не так. Спробуйте ще раз.', { reply_markup: homeKeyboard() }).catch(() => {})
  }
}
