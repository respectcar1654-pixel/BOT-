import type { Context, InlineKeyboard } from 'grammy'

type Extra = { reply_markup?: InlineKeyboard }

/**
 * Shows an HTML screen in place of the message whose button was pressed, so the chat doesn't
 * fill up with old menus. A photo can't be turned into text — then the old message is replaced.
 */
export async function showScreen(ctx: Context, html: string, { reply_markup }: Extra = {}) {
  const opts = { parse_mode: 'HTML' as const, reply_markup, link_preview_options: { is_disabled: true } }
  const msg = ctx.callbackQuery?.message
  if (msg && 'text' in msg && msg.text !== undefined) {
    try {
      await ctx.editMessageText(html, opts)
      return
    } catch (err) {
      if (err instanceof Error && err.message.includes('message is not modified')) return
      // Too old to edit, already deleted, … — send it as a new message.
    }
  }
  await ctx.reply(html, opts)
  if (msg) await ctx.deleteMessage().catch(() => {})
}
