# Respect Car — Telegram-бот

Бот автомайданчика (Харків): каталог і заявки для клієнтів, керування каталогом для адмінів.
Сайт — окремий репо `respect-car` (`~/Downloads/respect-car`), спільна БД. Прогрес великої задачі — `PROGRESS.md` у репо сайту.

## Стек
Node 20, TypeScript, grammY (webhook), Express, PostgreSQL (`pg`, без ORM), Redis, Cloudinary. Railway, деплой з `main`.

## Структура
- `src/index.ts` — Express: `/health`, `/api/contact` (форма сайту), `/webhook`; старт: міграції → `bot.init` → listen → webhook → команди
- `src/bot.ts` — `createBot()` (порядок обробників важливий) і `processUpdate()` (ніколи не кидає помилку)
- `src/handlers/` — `client` (меню, інфо, fallback), `catalog`, `leads` (анкета), `sold`, `admins`, `admin` (додати/редагувати, заявки), `carLists`, `cover`, `menus`
- `src/services/` — `db` (схема + `MIGRATIONS`), `cars`, `session` (анкета в Redis), `photos`, `redis`
- `src/content.ts` — тексти з сайту; `src/lib/business.ts` — графік і контакти (копія з сайту, міняти разом)

## Таблиці
- `cars`: id, title, price, year, mileage, engine, description, photos[], category (sedan|suv|crossover|premium|moto; старі рядки можуть мати "Кросовер" — див. `normalizeCategory`), is_active, is_sold, sold_at, created_at. Продане ≠ приховане.
- `admins`: chat_id (= telegram id), username, first_name, phone, role, show_to_clients, added_by, created_at
- `leads`: заявки з бота. `applications`: заявки з сайту і старі. Номери спільні (одна sequence).

## Redis
`session:<id>` анкета клієнта · `lead_limit:<id>` 3/год · `addcar:`, `photos_list:`, `edit_field:`, `edit_cover:`, `admin_action:` — стани адміна

## Команди
- `npm run build`, `npx tsc --noEmit`
- Тести (Telegram підмінено, назовні нічого не йде), потрібні локальні одноразові БД — таблиці в них видаляються:
  `TEST_DATABASE_URL=postgresql://…@127.0.0.1/rc_test TEST_REDIS_URL=redis://127.0.0.1:6379/5 npm test`

## Правила
- Прод живий. Міграції тільки адитивні й ідемпотентні, у `MIGRATIONS`, застосовуються при старті. Без DROP/RENAME.
- Старі `callback_data` мають працювати: кнопки лишаються в чатах клієнтів.
- Повідомлення — `parse_mode: 'HTML'`, усе введене людиною — через `esc()`.
- Кожен екран має «🏠 Головне меню» або «❌ Скасувати». callback_data ≤ 64 байти.
- Порядок деплою: бот (він робить міграцію) → сайт. Push у `main` = деплой.
- Пуш: `https://respectcar1654-pixel@github.com/respectcar1654-pixel/BOT-.git`. Акаунти `gh` не перемикати.
- Українська мова, `.env` не комітити.
