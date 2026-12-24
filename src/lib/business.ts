// Company facts shown by the bot. WORKING_HOURS is a copy of src/lib/business.ts in the
// respect-car (site) repo — change both together.

export const WORKING_HOURS = [
  { label: 'Пн – Пт', opens: '10:00', closes: '18:00' },
  { label: 'Субота',  opens: '11:00', closes: '18:00' },
  { label: 'Неділя',  opens: '11:00', closes: '16:00' },
] as const

export const SITE = 'https://respectcar.com.ua'
export const PHONE_DISPLAY = '0 (68) 896 13 16'
export const PHONE = '+380688961316'
export const ADDRESS = 'Харків, вул. Валентинівська, 12'
export const MAPS_URL = 'https://maps.app.goo.gl/z4JEyMy3WkrN5Rqe8'
export const INSTAGRAM = [
  { handle: '@respect.car_kh', url: 'https://instagram.com/respect.car_kh', label: 'Продаж / Харків' },
  { handle: '@respectcar_usa', url: 'https://instagram.com/respectcar_usa', label: 'Авто з США' },
] as const

export const hoursText = () => WORKING_HOURS.map(h => `${h.label}: ${h.opens} – ${h.closes}`).join('\n')
