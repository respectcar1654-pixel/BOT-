import { InlineKeyboard } from 'grammy'
import { MAPS_URL, SITE } from '../lib/business'
import { CATEGORIES } from '../services/cars'

export const HOME = '🏠 Головне меню'

// Callback names of the first client menu (prodazh, vykup, ssha, moto, kontakty) are still
// handled: they live on in messages people already have in their chats.
export function mainMenu(admin = false) {
  const kb = new InlineKeyboard()
    .text('🚗 Авто в наявності', 'cl:a:all:0').row()
    .text('🏍 Мотоцикли', 'cl:m:all:0').row()
    .text('🇺🇸 Пригін з США', 'info_usa').row()
    .text('💰 Продати своє авто', 'info_sell').row()
    .text('📝 Залишити заявку', 'lead:zayavka').row()
    .text("📞 Зв'язатися з менеджером", 'managers').row()
    .text('📍 Контакти і графік', 'kontakty').text('⭐ Відгуки', 'reviews').row()
    .text('❓ Часті питання', 'faq').url('🌐 Сайт', SITE)
  if (admin) kb.row().text('⚙️ Адмін панель', 'admin_home')
  return kb
}

export const homeKeyboard = () => new InlineKeyboard().text(HOME, 'home')

export const reviewsKeyboard = () => new InlineKeyboard()
  .url('🌐 Відгуки на сайті', `${SITE}/vidhuky`).row()
  .url('⭐ Google Maps', MAPS_URL).row()
  .text(HOME, 'home')

export function adminMenu() {
  return new InlineKeyboard()
    .text('🚗 Додати авто', 'admin_addcar').row()
    .text('✏️ Редагувати авто', 'admin_editcar').row()
    .text('🗑 Мої авто', 'admin_cars').row()
    .text('🏷 Продані авто', 'admin_sold').row()
    .text('📋 Всі заявки', 'admin_list').row()
    .text('➕ Додати адміна', 'admin_add').row()
    .text('👥 Адміністратори', 'admin_admins').row()
    .text('👤 Меню клієнта', 'admin_client_menu').row()
    .text('📖 Інструкція', 'admin_help')
}

/** `prefix` + category key is the callback data: "cat:" when adding, "setcat:<id>:" when editing. */
export function categoryKeyboard(prefix = 'cat:') {
  return new InlineKeyboard()
    .text('🚗 Седан', `${prefix}sedan`).text('🚙 SUV', `${prefix}suv`).row()
    .text('🚐 Кросовер', `${prefix}crossover`).text('💎 Преміум', `${prefix}premium`).row()
    .text('🏍 Мотоцикл', `${prefix}moto`)
}

export const categoryLabel = (key: string) => CATEGORIES[key] ?? key

export const ADMIN_HELP_TEXT = `📖 <b>Повне керівництво адміна Respect Car</b>

━━━ 🚗 КАТАЛОГ АВТО ━━━
<b>Додати авто</b> — /addcar або кнопка
Кроки: назва → ціна → рік → пробіг → двигун → опис → категорія → фото (до 10)
Після фото надішліть /done щоб зберегти

<b>Редагувати авто</b> — змінити одне поле або все авто
Можна змінити: назву, ціну, рік, пробіг, двигун, категорію, опис
"🖼 Головне фото" — надішліть одне нове фото, воно стане обкладинкою авто на сайті (решта фото лишаються)
"Змінити все + фото" — повний перезапис
"Змінити все (фото зберегти)" — лишає старі фото

<b>Мої авто</b> — список авто з перемикачем активності
✅ активне (видно на сайті) / ❌ приховане
Кнопка 🗑 Видалити — повністю видаляє авто

━━━ 🏷 ПРОДАНО ━━━
Кнопка "🏷 Позначити як продане" є під кожним авто в "Мої авто" та "Редагувати авто", а також у розділі "🏷 Продані авто".
Продане авто лишається на сайті з плашкою ПРОДАНО в кінці каталогу. Щоб прибрати його зовсім — приховайте в "Мої авто".
"↩️ Зняти позначку" повертає авто у продаж.

━━━ 📋 ЗАЯВКИ ━━━
<b>Всі заявки</b> — останні 10 заявок з бота та сайту
Кожна нова заявка одразу приходить усім адмінам з кнопкою "Написати клієнту"

━━━ 👥 АДМІНИ ━━━
<b>Додати адміна</b> — введіть Telegram ID людини
Дізнатись ID: попросіть написати @userinfobot
<b>Адміністратори</b> — імена, телефони, видалення
"📱 Поділитись номером" — додати свій телефон
"Показувати клієнтам" — кого клієнт побачить у "Зв'язатися з менеджером"
⚠️ Супер-адміна видалити неможливо

━━━ 📸 ФОТО ━━━
- До 10 фото на авто
- Надсилайте по одному або альбомом
- Після всіх фото — /done

━━━ ⚡ ШВИДКІ КОМАНДИ ━━━
/start — головне меню клієнта
/admin — адмін панель
/addcar — додати авто (швидкий старт)
/deletecars — прибрати авто з каталогу
/done — завершити додавання авто`
