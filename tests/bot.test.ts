import { ADMIN, CLIENT, bot, buttons, callbacks, close, contact, db, initDB, message, press, redis, reset, setReject, shown, text } from './helpers'
import test from 'node:test'
import assert from 'node:assert/strict'
import { processUpdate } from '../src/bot'

test.beforeEach(reset)
test.after(close)

const has = (s: string, part: string) => assert.ok(s.includes(part), `expected "${part}" in:\n${s}`)

async function fillLead(start = 'lead:zayavka') {
  await press(CLIENT, start)
  await text(CLIENT, 'Іван_*<b>')
  await text(CLIENT, '068 123 45 67')
  if ((await redis.get(`session:${CLIENT}`))!.includes('"budget"')) await press(CLIENT, 'lead_budget:1')
  return text(CLIENT, 'BMW X5 & більше')
}

test('migration keeps old data and can run again', async () => {
  await db.query(`INSERT INTO applications (type, full_name) VALUES ('site_form', 'old')`)
  await initDB()
  const { rows } = await db.query(`SELECT (SELECT count(*)::int FROM cars) cars, (SELECT bool_or(is_sold) FROM cars) sold, (SELECT count(*)::int FROM applications) apps, (SELECT role FROM admins) role`)
  assert.deepEqual(rows[0], { cars: 4, sold: false, apps: 1, role: 'superadmin' })
})

test('/start shows the menu; the admin button only to admins', async () => {
  const client = await text(CLIENT, '/start')
  has(shown(client), 'Вітаємо')
  assert.ok(!callbacks(client).includes('admin_home'))
  assert.ok(callbacks(await text(ADMIN, '/start')).includes('admin_home'))
})

test('/start car_ID opens the card; unknown and hidden cars do not dead-end', async () => {
  const card = await text(CLIENT, '/start car_1')
  assert.equal(card.at(-1)!.method, 'sendPhoto')
  assert.ok(callbacks(card).includes('lead:car:1'))
  for (const id of [999, 4]) {
    const none = await text(CLIENT, `/start car_${id}`)
    has(shown(none), 'вже немає')
    assert.ok(callbacks(none).includes('home'))
  }
})

// Crawls every client button from /start, the way a curious visitor would.
test('every button a client can reach answers and leads on', async () => {
  const seen = new Set<string>()
  const queue = callbacks(await text(CLIENT, '/start'))
  while (queue.length) {
    const data = queue.pop()!
    if (seen.has(data) || data === 'noop') continue
    seen.add(data)
    await redis.del(`lead_limit:${CLIENT}`)
    const cs = await press(CLIENT, data)
    assert.ok(cs.some(c => c.method === 'answerCallbackQuery' && !c.payload.text?.includes('не працює')), `${data}: unanswered or unknown`)
    assert.ok(shown(cs).trim(), `${data}: nothing shown`)
    assert.doesNotMatch(shown(cs), /пішло не так/, data)
    const next = callbacks(cs)
    // The phone step answers with a reply keyboard, which has its own cancel button.
    const cancelKey = JSON.stringify(cs.map(c => c.payload.reply_markup?.keyboard)).includes('Скасувати')
    assert.ok(cancelKey || next.some(n => n === 'home' || n === 'lead_cancel' || n.startsWith('cl:')), `${data}: no way back`)
    for (const b of buttons(cs)) if ('callback_data' in b) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data)
    queue.push(...next)
  }
  for (const must of ['managers', 'kontakty', 'reviews', 'faq:3', 'info_moto', 'cc:2:0:a.crossover.0', 'lead:car:3']) assert.ok(seen.has(must), must)
})

test('buttons of the previous client menu still work', async () => {
  for (const data of ['prodazh', 'vykup', 'ssha', 'moto']) has(shown(await press(CLIENT, data)), 'Як вас звати')
  has(shown(await press(CLIENT, 'kontakty')), 'Валентинівська')
})

test('catalog: categories typed by hand are filtered, sold cars go last and are marked', async () => {
  has(buttons(await press(CLIENT, 'cl:a:crossover:0')).map(b => b.text).join(), 'Mitsubishi')
  await db.query('UPDATE cars SET is_sold = true WHERE id = 1')
  const cars = buttons(await press(CLIENT, 'cl:a:all:0')).filter(b => 'callback_data' in b && b.callback_data.startsWith('cc:'))
  assert.deepEqual(cars.map(b => b.text.startsWith('🏷 ПРОДАНО')), [false, true])
  const card = await press(CLIENT, 'cc:1:0:a.all.0')
  has(shown(card), 'ПРОДАНО')
  assert.ok(callbacks(card).includes('lead:similar:1') && !callbacks(card).includes('lead:car:1'))
  has(card.find(c => c.method === 'sendPhoto')!.payload.photo, 'l_text')
})

test('caption stays within the Telegram limit; paging a photo edits the same message', async () => {
  const cs = await press(CLIENT, 'cc:1:1:a.all.0', { photo: [{ file_id: 'x' }] })
  const edit = cs.find(c => c.method === 'editMessageMedia')!
  const plain = edit.payload.media.caption.replace(/<[^>]+>/g, '').replace(/&\w+;/g, 'x')
  assert.ok(plain.length <= 1024, String(plain.length))
})

test('a photo Telegram refuses still shows the card as text', async () => {
  setReject(c => (c.method === 'sendPhoto' ? 'wrong file identifier' : undefined))
  has(shown((await press(CLIENT, 'cc:1:0:a.all.0')).filter(c => c.method !== 'sendPhoto')), 'BMW_X5')
})

test('lead: full path saves it and tells every admin', async () => {
  has(shown(await fillLead()), 'Перевірте заявку')
  const cs = await press(CLIENT, 'lead_send')
  has(shown(cs, CLIENT), 'протягом 30 хвилин')
  const note = shown(cs, ADMIN)
  for (const part of ['Іван_*&lt;b&gt;', '+380681234567', '$5 000 – 10 000', 'BMW X5 &amp; більше', '@client_x']) has(note, part)
  assert.ok(buttons(cs).some(b => 'url' in b && b.url === `tg://user?id=${CLIENT}`))
  const { rows } = await db.query('SELECT name, phone, budget, status FROM leads')
  assert.deepEqual(rows, [{ name: 'Іван_*<b>', phone: '+380681234567', budget: '$5 000 – 10 000', status: 'new' }])
})

test('lead: double press sends once', async () => {
  await fillLead()
  await Promise.all([press(CLIENT, 'lead_send'), press(CLIENT, 'lead_send')])
  assert.equal((await db.query('SELECT id FROM leads')).rowCount, 1)
})

test('lead: tg://user button refused by privacy settings falls back to @username', async () => {
  await fillLead()
  setReject(c => (JSON.stringify(c.payload).includes('tg://user') ? 'BUTTON_USER_PRIVACY_RESTRICTED' : undefined))
  const cs = await press(CLIENT, 'lead_send')
  const last = cs.filter(c => String(c.payload.chat_id) === String(ADMIN)).at(-1)!
  has(JSON.stringify(last.payload), 'https://t.me/client_x')
})

test('lead: bad phone and somebody else\'s contact are refused, own contact is taken', async () => {
  await press(CLIENT, 'lead:car:1')
  await press(CLIENT, 'lead_name')
  has(shown(await text(CLIENT, '12345')), 'Не схоже')
  has(shown(await contact(CLIENT, '380501112233', 999)), 'чужий контакт')
  has(shown(await contact(CLIENT, '380501112233')), '+380501112233')
  has(shown(await press(CLIENT, 'lead_skip')), 'BMW_X5')
})

test('lead: no more than 3 an hour', async () => {
  for (let i = 0; i < 3; i++) { await fillLead(); await press(CLIENT, 'lead_send') }
  has(shown(await press(CLIENT, 'lead:zayavka')), 'вже залишили')
  assert.equal((await db.query('SELECT id FROM leads')).rowCount, 3)
})

test('lead: survives a missing leads table', async () => {
  await fillLead()
  await db.query('DROP TABLE leads')
  has(shown(await press(CLIENT, 'lead_send'), CLIENT), 'прийнято')
  assert.equal((await db.query(`SELECT id FROM applications WHERE type = 'zayavka'`)).rowCount, 1)
  has(shown(await press(ADMIN, 'admin_list')), 'Іван')
})

test('lead: admins are told even when the reply to the client fails', async () => {
  await fillLead()
  setReject(c => (String(c.payload.chat_id) === String(CLIENT) ? 'Forbidden: bot was blocked by the user' : undefined))
  has(shown(await press(CLIENT, 'lead_send'), ADMIN), 'Нова заявка')
})

test('lead: pressing send twice does not read as a failure', async () => {
  await fillLead()
  await press(CLIENT, 'lead_send')
  assert.equal(shown(await press(CLIENT, 'lead_send')).includes('неактивна'), false)
})

test('lead: photos during the form keep it open, a caption is the answer', async () => {
  const photo = (extra = {}) => message(CLIENT, { photo: [{ file_id: 'f', file_unique_id: 'u', width: 1, height: 1 }], ...extra })
  await press(CLIENT, 'lead:prodazh')
  has(shown(await photo()), 'Як вас звати')
  await press(CLIENT, 'lead_name')
  await text(CLIENT, '0681234567')
  has(shown(await photo({ media_group_id: 'g', caption: 'BMW X5, 2019' })), 'BMW X5, 2019')
  assert.equal(shown(await photo({ media_group_id: 'g' })), '')
  has(shown(await press(CLIENT, 'lead_send'), ADMIN), 'BMW X5, 2019')
})

test('lead: a form opened in the previous version can be finished', async () => {
  await redis.set(`session:${CLIENT}`, JSON.stringify({ type: 'ssha', step: 'details', name: 'Іван', phone: '+380681234567' }))
  has(shown(await text(CLIENT, 'Audi Q5')), 'Audi Q5')
})

test('lead: another button leaves the form, so later text is not taken as an answer', async () => {
  await press(CLIENT, 'lead:zayavka')
  await press(CLIENT, 'faq')
  has(shown(await text(CLIENT, 'привіт')), 'Не зовсім зрозумів')
})

test('stickers, voice, empty captions and unknown buttons get a hint; groups stay quiet', async () => {
  for (const c of [{ sticker: { file_id: 'x' } }, { voice: { file_id: 'x' } }, { photo: [{ file_id: 'x' }] }, { text: '/nope' }]) {
    for (const who of [CLIENT, ADMIN]) assert.ok(callbacks(await message(who, c)).length > 0, JSON.stringify(c))
  }
  has(JSON.stringify(await press(CLIENT, 'garbage:1')), 'не працює')
  assert.deepEqual(await message(CLIENT, { text: 'hi' }, { id: -5, type: 'group', title: 'g' }), [])
})

test('processUpdate never rejects', async () => {
  setReject(() => 'boom')
  await text(CLIENT, '/start')
  for (const u of [{}, undefined, { update_id: 1, channel_post: { chat: { id: 1, type: 'channel' }, text: '/admin' } }]) await processUpdate(bot, u as any)
})

test('clients cannot use admin buttons or commands', async () => {
  const forged = ['admin_home', 'admin_list', 'admin_admins', 'admin_sold', 'admin_cars', 'admin_add', 'adm_phone', `adm_show:${ADMIN}:1`, `del_admin:${ADMIN}`,
    'sold_ask:1:1:cars.0', 'sold_set:1:1:cars.0', 'sold_no:1:cars.0', 'car_toggle:1:0', 'car_delete:1:0', 'del_car:1:0', 'edit_car:1', 'edit_field:1:title', 'edit_full:1', 'setcat:1:moto', 'edit_cover:1', 'list:sold:0']
  for (const data of forged) assert.deepEqual((await press(CLIENT, data)).filter(c => c.method !== 'answerCallbackQuery'), [], data)
  for (const cmd of ['/addcar', '/done', '/deletecars']) assert.doesNotMatch(shown(await text(CLIENT, cmd)), /Крок|Оберіть авто/)
  const { rows } = await db.query('SELECT is_active, is_sold, category FROM cars WHERE id = 1')
  assert.deepEqual(rows[0], { is_active: true, is_sold: false, category: 'suv' })
})

test('sold: asks first, updates in place, can be undone, leaves is_active alone', async () => {
  const list = await press(ADMIN, 'admin_cars')
  assert.ok(callbacks(list).includes('sold_ask:1:1:cars.0'))
  assert.ok(callbacks(await press(ADMIN, 'sold_ask:1:1:cars.0')).includes('sold_set:1:1:cars.0'))
  assert.equal((await db.query('SELECT is_sold FROM cars WHERE id = 1')).rows[0].is_sold, false)

  const done = await press(ADMIN, 'sold_set:1:1:cars.0')
  assert.ok(done.some(c => c.method === 'editMessageText') && callbacks(done).includes('sold_ask:1:0:cars.0'))
  await press(ADMIN, 'sold_set:1:1:cars.0')
  let row = (await db.query('SELECT is_sold, is_active, sold_at FROM cars WHERE id = 1')).rows[0]
  assert.ok(row.is_sold && row.is_active && row.sold_at)

  assert.ok(callbacks(await press(ADMIN, 'list:sold:0')).includes('sold_ask:1:0:sold.0'))
  assert.ok(!callbacks(await press(ADMIN, 'list:tosell:0')).includes('sold_ask:1:1:tosell.0'))
  has(shown(await press(ADMIN, 'sold_set:1:0:edit')), 'BMW_X5')
  row = (await db.query('SELECT is_sold, sold_at FROM cars WHERE id = 1')).rows[0]
  assert.deepEqual(row, { is_sold: false, sold_at: null })
})

test('lists still work before the is_sold column exists', async () => {
  await db.query('ALTER TABLE cars DROP COLUMN is_sold')
  assert.ok(callbacks(await press(ADMIN, 'admin_cars')).includes('car_toggle:1:0'))
  has(buttons(await press(CLIENT, 'cl:a:all:0')).map(b => b.text).join(), 'BMW')
  has(JSON.stringify(await press(ADMIN, 'sold_set:1:1:cars.0')), 'Не вдалося')
})

test('admins: profile refresh, own phone only, visibility decides what clients see', async () => {
  has(shown(await press(CLIENT, 'managers')), '+380688961316')
  await text(ADMIN, '/admin')
  await contact(ADMIN, '380670000000', 555)
  await contact(ADMIN, '380671112233')
  const { rows } = await db.query('SELECT username, first_name, phone FROM admins')
  assert.deepEqual(rows[0], { username: 'boss', first_name: 'Адмін', phone: '+380671112233' })
  assert.doesNotMatch(shown(await press(CLIENT, 'managers')), /Адмін/)
  await press(ADMIN, `adm_show:${ADMIN}:1`)
  const cs = await press(CLIENT, 'managers')
  has(shown(cs), '+380671112233')
  assert.ok(buttons(cs).some(b => 'url' in b && b.url === 'https://t.me/boss'))
  await press(ADMIN, `del_admin:${ADMIN}`)
  assert.equal((await db.query('SELECT id FROM admins')).rowCount, 1)
})

test('admin: add car, edit a field, category by button, add admin', async () => {
  has(shown(await press(ADMIN, 'admin_addcar')), 'Крок 1/7')
  for (const t of ['Audi_A6', '$1', '2020', '10', '2.0', 'опис']) await text(ADMIN, t)
  await press(ADMIN, 'cat:sedan')
  has(shown(await text(ADMIN, '/done')), 'Авто додано')
  const id = (await db.query(`SELECT id FROM cars WHERE title = 'Audi_A6'`)).rows[0].id
  await press(ADMIN, `edit_field:${id}:price`)
  has(shown(await text(ADMIN, '$2')), '$2')
  await press(ADMIN, `edit_field:${id}:category`)
  await press(ADMIN, `setcat:${id}:premium`)
  assert.equal((await db.query('SELECT category FROM cars WHERE id = $1', [id])).rows[0].category, 'premium')
  await press(ADMIN, 'admin_add')
  has(shown(await text(ADMIN, '777'), ADMIN), 'додано')
  assert.equal((await db.query('SELECT id FROM admins WHERE chat_id = 777')).rowCount, 1)
})

test('an admin can also fill in the client form', async () => {
  await press(ADMIN, 'lead:ssha')
  has(shown(await text(ADMIN, 'Тест Адмін')), 'номер телефону')
})
