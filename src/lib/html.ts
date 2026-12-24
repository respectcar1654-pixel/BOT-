/** Escapes text for parse_mode: 'HTML'. Everything typed by a person must go through it. */
export const esc = (value: unknown): string =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Cuts plain text to `max` characters. Call it before `esc`, so an entity is never split;
 * an emoji isn't either (Telegram rejects text with half of one). */
export const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`

/** Date and time in Kharkiv, e.g. "24.12.2026, 14:05". */
export const formatDate = (date: Date | string): string =>
  new Date(date).toLocaleString('uk-UA', {
    timeZone: 'Europe/Kiev', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

/**
 * The site's /api/contact escapes text for MarkdownV2 before sending it here ("\\+380…").
 * Undo that: messages are HTML now, and the backslashes used to be visible to admins.
 */
export const unescapeSite = (text: unknown): string => String(text ?? '').replace(/\\([*_`[\]()~>#+=|{}.!\\-])/g, '$1')
