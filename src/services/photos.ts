import type { Api } from 'grammy'
import { v2 as cloudinary } from 'cloudinary'

// Bot API can only download files up to 20 MB.
export const TELEGRAM_MAX_FILE_BYTES = 20 * 1024 * 1024

/**
 * Downloads a Telegram file and uploads it to Cloudinary. Returns the public https URL.
 * `format: 'jpg'` makes Cloudinary store a JPEG — needed for images sent as files
 * (an iPhone HEIC would otherwise not display in browsers).
 */
export async function uploadTelegramPhoto(
  api: Api, fileId: string, folder: string, opts: { format?: 'jpg' } = {}
): Promise<string> {
  const file = await api.getFile(fileId)
  if (!file.file_path) throw new Error(`Telegram returned no file_path for ${fileId}`)

  const res = await fetch(`https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${file.file_path}`, {
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) throw new Error(`Telegram file download failed: HTTP ${res.status}`)
  const buffer = Buffer.from(await res.arrayBuffer())

  const result = await new Promise<{ secure_url: string }>((resolve, reject) => {
    cloudinary.uploader.upload_stream(
      { folder, resource_type: 'image', ...(opts.format ? { format: opts.format } : {}) },
      (err: Error | undefined, uploaded: { secure_url: string } | undefined) => {
        if (err || !uploaded) reject(err ?? new Error('Cloudinary returned no result'))
        else resolve(uploaded)
      }
    ).end(buffer)
  })
  return result.secure_url
}
