import test from 'node:test'
import assert from 'node:assert/strict'
import { parseContactPhone, parseUaPhone } from '../src/lib/phone'
import { esc, truncate, unescapeSite } from '../src/lib/html'
import { normalizeCategory, photoUrl } from '../src/services/cars'
import { db } from '../src/services/db'
test.after(async () => { await db.end() })

test('UA phone numbers are normalised, everything else is rejected', () => {
  for (const ok of ['0681234567', '068 123 45 67', '+38 (068) 123-45-67', '380681234567', '80681234567']) assert.equal(parseUaPhone(ok), '+380681234567', ok)
  for (const bad of ['', '123', '06812345678', '+48123456789', 'abc0681234567', '0081234567']) assert.equal(parseUaPhone(bad), null, bad)
  assert.equal(parseContactPhone('48123456789'), '+48123456789')
})
test('text helpers', () => {
  assert.equal(esc('<a> & b'), '&lt;a&gt; &amp; b')
  assert.equal(truncate('абвгд', 3), 'аб…')
  assert.equal(unescapeSite('\\+38 \\(068\\) a\\_b'), '+38 (068) a_b')
})
test('categories typed by hand map to the site filters', () => {
  assert.equal(normalizeCategory('КРОСОВЕР'), 'crossover')
  assert.equal(normalizeCategory(' suv '), 'suv')
})
test('sold photo is a stamped transformation of the same original', () => {
  const url = 'https://res.cloudinary.com/x/image/upload/v1/a.jpg'
  assert.match(photoUrl(url, true), /l_text:.*\/v1\/a\.jpg$/)
  assert.doesNotMatch(photoUrl(url, false), /l_text/)
  assert.equal(photoUrl('https://other/x.jpg', true), 'https://other/x.jpg')
})

test('truncate never leaves half an emoji', () => {
  assert.equal(truncate('abc😀def', 5), 'abc…')
})
