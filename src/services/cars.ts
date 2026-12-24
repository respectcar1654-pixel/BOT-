import { db } from './db'
import { SITE } from '../lib/business'

export interface Car {
  id: number
  title: string
  price: string
  year: string | null
  mileage: string | null
  engine: string | null
  description: string | null
  photos: string[] | null
  category: string | null
  is_active: boolean
  is_sold: boolean
}

export type Kind = 'auto' | 'moto'

/** Reads the flag through JSON, so the query is valid even before the column exists. */
export const SOLD_SQL = `COALESCE((to_jsonb(cars) ->> 'is_sold')::boolean, false)`

const COLUMNS = `id, title, price, year, mileage, engine, description, photos, category, is_active, ${SOLD_SQL} AS is_sold`

export const CATEGORIES: Record<string, string> = {
  sedan: 'Седан', suv: 'SUV', crossover: 'Кросовер', premium: 'Преміум', moto: 'Мотоцикл',
}

// The category used to be free text in "edit field", so the table also holds spellings such as
// "Кросовер". They must still land under the right filter.
const ALIASES: Record<string, string> = {
  'седан': 'sedan', 'кросовер': 'crossover', 'кроссовер': 'crossover', 'позашляховик': 'suv', 'джип': 'suv',
  'преміум': 'premium', 'премиум': 'premium', 'мото': 'moto', 'мотоцикл': 'moto',
}

export function normalizeCategory(raw: string | null | undefined): string {
  const key = (raw ?? '').trim().toLowerCase()
  return ALIASES[key] ?? key
}

export const kindOf = (car: Pick<Car, 'category'>): Kind =>
  normalizeCategory(car.category) === 'moto' ? 'moto' : 'auto'

export const siteUrl = (car: Pick<Car, 'id' | 'category'>): string =>
  kindOf(car) === 'moto' ? `${SITE}/motocykly/catalog?moto=${car.id}` : `${SITE}/avto?car=${car.id}`

/** Listings visible to clients: active only, sold ones last. */
export async function listCatalog(kind: Kind, category = 'all'): Promise<Car[]> {
  const res = await db.query<Car>(
    `SELECT ${COLUMNS} FROM cars WHERE is_active = true ORDER BY is_sold, created_at DESC, id DESC`
  )
  return res.rows.filter(c => kindOf(c) === kind && (category === 'all' || normalizeCategory(c.category) === category))
}

export async function getCar(id: number | string): Promise<Car | null> {
  const res = await db.query<Car>(`SELECT ${COLUMNS} FROM cars WHERE id = $1`, [id])
  return res.rows[0] ?? null
}

/** Sets the flag to an explicit value, so a double press can't undo it. Never touches is_active. */
export async function setSold(id: number | string, sold: boolean): Promise<string | null> {
  const res = await db.query<{ title: string }>(
    `UPDATE cars SET is_sold = $2, sold_at = CASE WHEN $2 THEN COALESCE(sold_at, NOW()) END
      WHERE id = $1 RETURNING title`,
    [id, sold]
  )
  return res.rows[0]?.title ?? null
}

/** Size-limited JPEG of a Cloudinary photo (sold ones get a stamp); the original is untouched. */
export function photoUrl(url: string, sold: boolean): string {
  if (!url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url
  const stamp = sold
    ? `e_saturation:-60/e_brightness:-25/l_text:Arial_110_bold_letter_spacing_10:${encodeURIComponent('ПРОДАНО')},co_rgb:0a0a0a,b_rgb:C9A84C,bo_24px_solid_rgb:C9A84C/c_scale,fl_relative,w_0.6/fl_layer_apply,g_center/`
    : ''
  return url.replace('/upload/', `/upload/c_limit,w_1280,h_1280/${stamp}q_auto,f_jpg/`)
}
