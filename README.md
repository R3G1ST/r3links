# R3 Links

[![Deploy](https://github.com/R3G1ST/r3links/actions/workflows/deploy.yml/badge.svg)](https://github.com/R3G1ST/r3links/actions/workflows/deploy.yml)

Сократитель ссылок на Cloudflare Workers + D1: публичный сайт для создания коротких ссылок и отдельная админка со статистикой, QR, сроком жизни, лимитами и паролями.

Публичный сайт: **https://s.qmbox.ru**  
Админка: **https://r3.qmbox.ru**  
Резервная админка: **https://s.r-links.workers.dev/admin**

## Возможности

- Публичное создание ссылок: только случайный код, срок 30 дней, лимиты по IP, honeypot и опционально Turnstile.
- Короткие ссылки `/<slug>` с редиректом `302`.
- Кастомные слаги и генерация случайных (7 символов, без похожих `0/O/1/l/I`).
- Срок действия и лимит переходов.
- Пароль на ссылку: страница ввода, HttpOnly-cookie на час.
- Статистика: всего/уникальные/сегодня/7/30 дней, страны, источники, последние переходы.
- QR-код в SVG для каждой ссылки.
- Админка: создание, поиск, редактирование, включение/выключение, удаление, режимы входа.
- Публичные ссылки помечаются в админке и могут быть отключены или удалены.
- JSON API под Bearer-ключом; админский API недоступен на публичном домене.
- Бэкапы D1 по расписанию через GitHub Actions.
- IP посетителей не хранятся: только HMAC-хеш с солью и датой.

## Стек

- Cloudflare Workers, D1 (SQLite), [Hono](https://hono.dev/), TypeScript.
- [uqr](https://github.com/unjs/uqr) для QR-кодов.
- Vitest + `@cloudflare/vitest-plugin` (тесты выполняются в Workers runtime).
- GitHub Actions: деплой на push в `main`, еженедельный экспорт D1.

## Локальный запуск

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

Откройте `http://localhost:8787/` — публичный сайт, `http://localhost:8787/admin` — админка с `ADMIN_KEY` из `.dev.vars`.

Проверки:

```bash
npm run typecheck
npm test
```

## Доступ в админку

Режим входа настраивается в самой админке: кнопка **«Доступ»** в правом верхнем углу.

| Режим | Как работает |
|---|---|
| **Ключ Cloudflare** | Вход по `ADMIN_KEY` (по умолчанию). |
| **По паролю** | Пароль задаётся в админке, хранится как PBKDF2-хеш в D1. Пароль можно изменить в любой момент; старые сессии при этом перестают работать. |
| **Без пароля** | Открытый доступ: любой, кто знает `/admin`, может управлять ссылками. Показывается предупреждение. |

`ADMIN_KEY` работает как резервный вход в любом режиме. Если пароль забыт, на экране входа по паролю есть ссылка **«Войти по резервному ключу Cloudflare»**. Это защищает от блокировки админки.

Пароль должен содержать минимум 8 символов. Сессия по паролю действует 7 дней и хранится в `sessionStorage` вкладки.

## Деплой с нуля

### 1. База D1

```bash
npx wrangler d1 create r3links
```

Скопируйте `database_id` из вывода в `wrangler.jsonc` вместо `REPLACE_WITH_D1_DATABASE_ID`.

### 2. Секреты Worker

Сгенерируйте три значения и сохраните их в менеджере паролей:

```bash
openssl rand -hex 32   # ADMIN_KEY
openssl rand -hex 32   # IP_HASH_SECRET
openssl rand -hex 32   # UNLOCK_SECRET

npx wrangler secret put ADMIN_KEY
npx wrangler secret put IP_HASH_SECRET
npx wrangler secret put UNLOCK_SECRET
```

`ADMIN_KEY` — это пароль от админки, его нужно вводить в `/admin`.

### 3. Миграции и первый деплой

```bash
npm run db:migrate:remote
npx wrangler deploy
```

### 4. GitHub Actions

Добавьте секреты репозитория:

```bash
gh secret set CLOUDFLARE_API_TOKEN
gh secret set CLOUDFLARE_ACCOUNT_ID
```

Токен создаётся в Cloudflare: **My Profile → API Tokens → Create Custom Token** с правами:

| Тип | Ресурс | Право |
|---|---|---|
| Account | Workers Scripts | Edit |
| Account | D1 | Edit |
| Account | Account Settings | Read |

После этого каждый push в `main` проходит typecheck, тесты, миграции D1 и деплой.

## Переменные и биндинги

| Имя | Где | Назначение |
|---|---|---|
| `DB` | `wrangler.jsonc` | База D1 |
| `PUBLIC_BASE` | `wrangler.jsonc`, vars | Канонический адрес для коротких ссылок и QR |
| `PUBLIC_HOST` | `wrangler.jsonc`, vars | Публичный домен (`s.qmbox.ru`) |
| `ADMIN_HOST` | `wrangler.jsonc`, vars | Домен админки (`r3.qmbox.ru`) |
| `TURNSTILE_SITE_KEY` | `wrangler.jsonc`, vars | Публичный site key Turnstile; пусто — без капчи |
| `TURNSTILE_SECRET` | secret | Секрет Turnstile для проверки на сервере |
| `PUBLIC_RATE_PER_HOUR` | `wrangler.jsonc`, vars | Лимит публичных ссылок на IP в час (10) |
| `PUBLIC_RATE_PER_DAY` | `wrangler.jsonc`, vars | Лимит публичных ссылок на IP в сутки (30) |
| `PUBLIC_TTL_DAYS` | `wrangler.jsonc`, vars | Срок публичной ссылки в днях (30; 0 — без срока) |
| `ADMIN_KEY` | secret | Ключ доступа к API и админке |
| `IP_HASH_SECRET` | secret | Соль для хеширования IP |
| `UNLOCK_SECRET` | secret | Подпись cookie разблокировки ссылок с паролем |

`PUBLIC_BASE` указывает на `https://s.qmbox.ru`. Если подключите дополнительный домен, обновите его и выполните `npx wrangler deploy`.

## API

Публичный API работает на `s.qmbox.ru` и не требует авторизации:

```bash
curl -X POST https://s.qmbox.ru/api/public/links \
  -H "Content-Type: application/json" \
  -d '{"url":"https://reload23.ru/"}'
```

Ответ: `{ "slug": "...", "shortUrl": "https://s.qmbox.ru/...", "expiresAt": "..." }`. Публичные ссылки живут 30 дней, слаг случайный, лимиты — по IP.

Админский API работает только на `r3.qmbox.ru` (и на резервном `workers.dev`). На публичном домене `/api/links`, `/api/stats` и `/api/settings/*` отдают `404`.

В режиме **ключа** и **пароля** защищённые запросы требуют заголовок:

```
Authorization: Bearer <ADMIN_KEY или сессионный токен>
```

В режиме **без пароля** авторизация не нужна. Публичные маршруты входа (только админский домен):

```
GET  /api/auth/status     # текущий режим и наличие пароля
POST /api/auth/login      # { "password": "..." } → сессионный токен
```

Настройки доступа (защищены, как и остальной API):

```
GET   /api/settings/auth
PATCH /api/settings/auth  # { "mode": "key" | "password" | "open", "password": "..." }
```

### Создать ссылку через админку

```bash
curl -X POST https://r3.qmbox.ru/api/links \
  -H "Authorization: Bearer $ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://reload23.ru/download",
    "slug": "download",
    "note": "кнопка на сайте",
    "expiresAt": "2027-01-01T00:00:00Z",
    "maxClicks": 1000,
    "password": null
  }'
```

Поля:

| Поле | Обязательно | Описание |
|---|---|---|
| `url` | да | Только `http://` и `https://`, до 2048 символов |
| `slug` | нет | 3–32 символа: `a-z`, `0-9`, `-`, `_`; иначе генерируется |
| `note` | нет | Заметка до 200 символов |
| `expiresAt` | нет | ISO-дата или миллисекунды; пусто — без срока |
| `maxClicks` | нет | Целое 1…1 000 000; пусто — без лимита |
| `password` | нет | Пароль до 128 символов; `null` — без пароля |

### Остальные методы

```bash
GET    /api/stats
GET    /api/links?limit=30&offset=0&q=поиск&status=active
GET    /api/links/:id
PATCH  /api/links/:id          # url, slug, note, expiresAt, maxClicks, password, active
DELETE /api/links/:id
GET    /api/links/:id/clicks?limit=50
GET    /api/links/:id/qr.svg
```

У `PATCH` пароль можно убрать, передав `"password": null`; чтобы не менять — не передавать поле.

## Домены

- **`s.qmbox.ru`** — публичный сайт и короткие ссылки.
- **`r3.qmbox.ru`** — только админка.
- **`s.r-links.workers.dev`** — резервный вход (публичный корень + админка по `/admin`).

Оба кастомных домена прописаны в `routes`; для `r3.qmbox.ru` нужна проксируемая DNS-запись: `A → 192.0.2.0` или `AAAA → 100::`.

Чтобы добавить ещё один домен, допишите маршрут:

```jsonc
"routes": [
  { "pattern": "s.qmbox.ru", "custom_domain": true },
  { "pattern": "r3.qmbox.ru", "custom_domain": true },
  { "pattern": "go.reload23.ru", "custom_domain": true }
]
```

Затем `npx wrangler deploy` и обновите `PUBLIC_BASE`/`PUBLIC_HOST`, если домен публичный.

## Turnstile

Публичное создание защищено лимитами и honeypot. Для капчи:

1. Cloudflare → **Turnstile** → Add site → домен `s.qmbox.ru`, режим Managed.
2. Site key укажите в `wrangler.jsonc` → `TURNSTILE_SITE_KEY`.
3. Secret добавьте командой `npx wrangler secret put TURNSTILE_SECRET`.
4. Выполните `npx wrangler deploy`.

Пока `TURNSTILE_SECRET` не задан, капча пропускается и работают только лимиты. После настройки форма начнёт показывать виджет, а сервер будет проверять токен.

## Бэкапы

Вручную:

```bash
./scripts/backup.sh
```

Еженедельно GitHub Actions выгружает `backup.sql` в артефакты релиза (хранится 90 дней). Восстановление:

```bash
npx wrangler d1 execute r3links --remote --file=backups/r3links-YYYYMMDD-HHMMSS.sql
```

## Проверка живого деплоя

```bash
PUBLIC_BASE=https://s.qmbox.ru ADMIN_BASE=https://r3.qmbox.ru ADMIN_KEY=... ./scripts/smoke.sh
```

Пока DNS для `r3.qmbox.ru` не готов, в качестве `ADMIN_BASE` можно использовать `https://s.r-links.workers.dev`.

## Безопасность и ограничения

- Админ-ключ сравнивается за постоянное время; админский API недоступен на публичном домене.
- Публичное создание: случайный слаг, срок 30 дней, лимиты по IP, honeypot и Turnstile (если настроен).
- Публичные ссылки могут вести на фишинг: админ видит их в списке и может отключить или удалить.
- Пароль админки хранится как PBKDF2-хеш в D1. Сессионные токены подписаны `ADMIN_KEY`; смена пароля или режима инвалидирует старые токены.
- `ADMIN_KEY` всегда принимается как резервный вход, даже в открытом режиме.
- В режиме **без пароля** авторизации нет: любой посетитель админского домена получает полный доступ. Включайте осознанно.
- Для изменяющих запросов проверяется `Origin`.
- Пароли ссылок хранятся как PBKDF2-SHA-256 (10 000 итераций — чтобы укладываться в CPU-лимит бесплатного тарифа).
- Сырые IP не сохраняются: только усечённый HMAC от IP и даты.
- Пароль защищает от случайных посетителей, но не заменяет полноценную авторизацию.
- Лимит переходов проверяется перед редиректом; при одновременных запросах возможен небольшой перерасход.
- Для дополнительной защиты публичного создания можно добавить Rate Limiting в Cloudflare.
- Смена слага делает старый адрес недействительным: алиасы не ведутся.
- Каждый переход — одно чтение ссылки и две записи в D1 (клик и счётчик). Бесплатного лимита D1 (100 000 записей в день) хватает примерно на 50 000 переходов в день.
- Бесплатный тариф Workers — 100 000 запросов в день; для личного сократителя этого достаточно.

## Структура

```
r3links/
  src/
    index.ts        маршруты, редирект, пароль
    public.html     публичный сайт
    public-api.ts   публичное создание ссылок
    api.ts          JSON API админки
    admin.html      админка
    auth-routes.ts  вход по паролю
    settings.ts     режимы доступа
    session.ts      сессионные токены
    links.ts        валидация и работа со ссылками
    passwords.ts    PBKDF2 и cookie
    slugs.ts        слаги
    auth.ts         админ-ключ и Origin
    http.ts         разбор JSON и ошибки
    pages.ts        страницы ошибок и пароля
    types.ts        типы
    utils.ts        утилиты
  migrations/       SQL-миграции D1
  test/             тесты
  .github/workflows деплой и бэкап
  scripts/          backup.sh, smoke.sh
  wrangler.jsonc
```
