import { Pool } from 'pg'

export const db = new Pool({ connectionString: process.env.DATABASE_URL })

// An idle connection dropped by the server must not kill the process.
db.on('error', (err) => console.error('Postgres pool error:', err))

const BASE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS cars (
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    price TEXT NOT NULL,
    year TEXT,
    mileage TEXT,
    engine TEXT,
    description TEXT,
    photos TEXT[] DEFAULT '{}',
    category TEXT DEFAULT 'sedan',
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS applications (
    id SERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL DEFAULT 0,
    username TEXT DEFAULT '',
    full_name TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    type TEXT NOT NULL,
    data JSONB DEFAULT '{}',
    status TEXT DEFAULT 'new',
    created_at TIMESTAMP DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS admins (
    id SERIAL PRIMARY KEY,
    chat_id BIGINT UNIQUE NOT NULL,
    username TEXT DEFAULT '',
    added_by BIGINT,
    created_at TIMESTAMP DEFAULT NOW()
  );
`

// Additive and idempotent only: they run on every start, against live data, and the previous
// version of the bot and the site must keep working on the result. No DROP, no RENAME.
// `admins.chat_id` is the admin's telegram id.
export const MIGRATIONS: readonly string[] = [
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS is_sold BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE cars ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ`,
  `ALTER TABLE admins ADD COLUMN IF NOT EXISTS first_name TEXT DEFAULT ''`,
  `ALTER TABLE admins ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT ''`,
  `ALTER TABLE admins ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'admin'`,
  `ALTER TABLE admins ADD COLUMN IF NOT EXISTS show_to_clients BOOLEAN NOT NULL DEFAULT false`,
  // Numbered from the applications sequence, so "заявка #N" is unique across both tables.
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY DEFAULT nextval(pg_get_serial_sequence('applications', 'id')::regclass),
    telegram_id BIGINT NOT NULL,
    username TEXT DEFAULT '',
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    type TEXT NOT NULL,
    car_id INTEGER,
    car_title TEXT DEFAULT '',
    budget TEXT DEFAULT '',
    wishes TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at DESC)`,
]

export async function initDB() {
  await db.query(BASE_SCHEMA)
  for (const sql of MIGRATIONS) {
    // One failed step must not take the whole bot down: the features that need it degrade.
    try { await db.query(sql) } catch (err) { console.error('Migration failed:', sql, err) }
  }

  const superAdmin = process.env.TELEGRAM_ADMIN_CHAT_ID!
  await db.query(
    `INSERT INTO admins (chat_id, username, added_by) VALUES ($1, 'superadmin', $1)
     ON CONFLICT (chat_id) DO NOTHING`,
    [superAdmin]
  )
  await db.query(`UPDATE admins SET role = 'superadmin' WHERE chat_id = $1`, [superAdmin])
    .catch((err) => console.error('Superadmin role not set:', err))
  console.log('DB ready')
}
