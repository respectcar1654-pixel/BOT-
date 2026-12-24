/**
 * Ukrainian phone number in any common spelling → "+380XXXXXXXXX", or null.
 * Accepts 0XXXXXXXXX, 80XXXXXXXXX, 380XXXXXXXXX and +380XXXXXXXXX with spaces, dashes, brackets.
 */
export function parseUaPhone(input: string): string | null {
  if (!/^[+\d\s()\-.]+$/.test(input.trim())) return null
  const digits = input.replace(/\D/g, '')
  const national = digits.match(/^(?:38|8)?(0[1-9]\d{8})$/)
  return national ? `+38${national[1]}` : null
}

/** A number shared through Telegram is already verified, so foreign ones are kept as they are. */
export function parseContactPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '')
  return parseUaPhone(input) ?? (digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null)
}
