# 10 — План доработки по внешнему аудиту (возвраты + хранение)

Сверено с реальным кодом ветки `dev` (2026-10-19). Аудитор смотрел прод `echoretell` (ветка `main`, заморожена) —
поэтому часть его пунктов на `dev` уже закрыта, а часть он принял за измерение то, что измерением не является.

## Статус (2026-10-19, ветка `retention`, выкачено на echoforschool.vercel.app)

| Шаг | Статус |
|---|---|
| 1. Тихая подмена демо-текстом | сделано |
| 2. Серверная сессия (подписанная cookie) | сделано; `SESSION_SECRET` задан в `echo-forschool` |
| 3. Параграфы и попытки на сервере, нажимаемая история | сделано (`/paragraph/[id]`, `GET /api/paragraphs/[id]`) |
| 4. Расписание повторов и «На сегодня» | сделано (`lib/schedule.ts`, 12 тестов, `/api/review/today`) |
| 5. Напоминания вне приложения | **отложено по решению владельца** |
| 6. Упражнения и обратная связь | сделано: разбор ошибок, подсказки в оценке, квиз с объяснением и сохранением, связки «потому что», «писать» |
| 7. Честные метрики | сделано (реальный возврат и вспоминание без подсказки через 2+ дня) |

Откат: тег `backup-pre-retention-2026-10-19`, ветка `backup/pre-retention`, бандл `../echo-backups/`; прошлая
живая версия — деплой `echo-forschool-fz2qybcjr-…vercel.app` (вернуть командой `vercel alias set <тот деплой>
echoforschool.vercel.app`). Схема БД менялась только добавлением (`IF NOT EXISTS`), откат кода её не ломает.

Не закрыто (вне этого плана): Pro-статус и квоты по-прежнему в `localStorage` и обходятся из консоли
(`09-CRITICAL-AUDIT.md`, п.1); нет service worker — это не настоящее офлайн-PWA.

## 0. Что в аудите не совпадает с кодом

| Пункт аудита | Что на самом деле в `dev` |
|---|---|
| «Сервер хранит только предмет и счётчики» | Уже пишется `attempts.missed_points` (тексты пропущенных идей), есть карта слабых мест. Нет только `paragraph_id` и самого параграфа. |
| «Первый пересказ идёт с планом на экране» | Подсказки уже скрыты и открываются по одной кнопкой «Хочу подсказку». Не хватает другого: подсказки не влияют на оценку (см. шаг 6). |
| «Идентичность только в браузере» | Вход через Яндекс есть, но `studentId` по-прежнему приходит от клиента в теле/query — это дыра (см. `09-CRITICAL-AUDIT.md`, п.2). Починка нужна **до** хранения параграфов. |
| «Средняя серия 0 — сигнал» | **Это не измерение.** `getPilotStats()` в `lib/db.ts:131-135` возвращает `averageStreakDays: 0` константой. Страница «О проекте» показывает захардкоженный ноль. Убрать/посчитать — шаг 7. |

Две вещи, которых аудитор не нашёл: (1) при падении обоих ИИ `/api/explain` отдаёт `source:"offline-example"`
(биология), а `/capture` это не проверяет — это та же «тихая подмена»; (2) `/api/verify` принимает `keyPoints` от клиента,
то есть его можно использовать как бесплатный вызов LLM с любым текстом.

## 1. Порядок работ

Порядок изменён относительно плана аудитора: **идентичность → хранение → расписание**, иначе хранить параграфы
по `studentId` из query-параметра небезопасно.

### Шаг 1 — убрать тихую подмену демо-текстом (D3) · ~0,5 дня · без БД
- **Файлы:** `lib/mock-data.ts` (`getParagraph` → `getDemoParagraph`, только для id `demo-*`), страницы
  `app/explain/[id]`, `app/retell/[id]`, `app/review/[id]`, `app/quiz/[id]` (состояние `paragraph: Paragraph | null`,
  вместо `useState(() => getParagraph(id))` — loading/ready/missing), новый `components/ui/ParagraphMissing.tsx`
  («Параграф не найден — загрузи снова» + кнопка на `/capture`), `app/capture/page.tsx` (если
  `result.source === "offline-example"` — не вызывать `storeParagraph`, показать «Не смог прочитать фото, переснимай»),
  убрать `DEMO_REVIEW` из `review`.
- **Роуты/таблицы:** нет. `/demo` остаётся явным входом для жюри.
- **Проверка:** очистить sessionStorage → открыть `/explain/<любой-uuid>` → видно «не найден», а не биологию.

### Шаг 2 — серверная идентичность (подписанная cookie)
- **Зачем:** без неё нельзя безопасно отдавать параграфы/историю по id; заодно закрывает чтение чужой истории.
- **Файлы:** новый `lib/session.ts` (HMAC-подпись через `node:crypto`, `getSessionStudentId(req)`), новый
  `app/api/session/route.ts` (POST: выдаёт httpOnly-cookie `echo_session`), `app/api/auth/yandex/callback/route.ts`
  (ставит подписанную сессию `yx:<id>` вместо transfer-cookie), `app/auth/welcome/page.tsx` (читает только имя),
  `lib/client-id.ts` (id остаётся для UI/локального кеша, на сервер больше не уходит), роуты
  `history`, `weak-spots`, `parent-code`, `verify` — убрать `studentId` из query/body, брать из cookie.
- **Миграция пилота:** при первом `POST /api/session` клиент один раз присылает старый UUID из localStorage; сервер
  принимает его **только если он не начинается с `yx:`** и выдаёт сессию — история пилота не пропадёт. При входе
  через Яндекс: `UPDATE attempts SET student_id='yx:…' WHERE student_id=<анон>`; для `parent_codes` (PK по
  `student_id`) — оставить код Яндекс-аккаунта, если он уже есть.
- **Env:** `SESSION_SECRET` (только в проект `echo-forschool`; `main` не трогаем).
- **Таблицы:** без изменений схемы.

### Шаг 3 — параграфы и попытки на сервере; нажимаемая история (D1/D2) · ~2 дня
- **Схема** (в `ensureSchema()` в `lib/db.ts`, как уже сделано для остальных таблиц):
  ```sql
  CREATE TABLE IF NOT EXISTS paragraphs (
    id UUID PRIMARY KEY, student_id TEXT NOT NULL, subject TEXT,
    payload JSONB NOT NULL,            -- explanationBlocks, keyTerms, termCards, keyPoints, analogies
    created_at TIMESTAMPTZ NOT NULL DEFAULT now());
  CREATE INDEX IF NOT EXISTS paragraphs_student_idx ON paragraphs(student_id, created_at DESC);
  ALTER TABLE attempts ADD COLUMN IF NOT EXISTS paragraph_id UUID REFERENCES paragraphs(id) ON DELETE SET NULL;
  ALTER TABLE attempts ADD COLUMN IF NOT EXISTS covered_indices JSONB;
  ALTER TABLE attempts ADD COLUMN IF NOT EXISTS mode TEXT;
  ALTER TABLE attempts ADD COLUMN IF NOT EXISTS hints_used INT NOT NULL DEFAULT 0;
  ```
  Текст пересказа (`transcript`) **не храним** — это речь ребёнка, для расписания достаточно индексов.
- **Роуты:** `POST /api/explain` — после успешного ответа (кроме `offline-example`) пишет строку в `paragraphs` и
  возвращает её UUID как `id`; новый `GET /api/paragraphs/[id]` (проверка `student_id` = сессия, иначе 404, + последняя
  попытка); `POST /api/verify` принимает `paragraphId`, **берёт `keyPoints` из БД**, а не от клиента.
- **Клиент:** `lib/paragraph-store.ts` остаётся кешем (мгновенный переход), добавить `lib/hooks/useParagraph.ts`:
  кеш → `GET /api/paragraphs/[id]` → `missing`. `lib/review-store.ts` заменяется ответом сервера (последняя попытка).
- **История:** `app/history/page.tsx` — строки становятся ссылками на новую `app/paragraph/[id]/page.tsx`
  (предмет, последний результат, кнопки «Повторить», «Разбор», «Квиз»); `/api/history` отдаёт `paragraph_id`.
- **Без `DATABASE_URL`** (локальный режим) — остаётся sessionStorage-путь, как сейчас.

### Шаг 4 — расписание повторов и экран «На сегодня» (A) · ~2–3 дня
- **Схема:**
  ```sql
  CREATE TABLE IF NOT EXISTS review_schedule (
    paragraph_id UUID PRIMARY KEY REFERENCES paragraphs(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL, stage INT NOT NULL DEFAULT 0,
    due_on DATE NOT NULL, last_ratio REAL,
    missed_indices JSONB NOT NULL DEFAULT '[]', updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
  CREATE INDEX IF NOT EXISTS review_due_idx ON review_schedule(student_id, due_on);
  ```
- **Логика** — чистая функция `lib/schedule.ts` `nextSchedule(stage, ratio, today)`: лестница 1 → 3 → 7 → 21 день;
  `ratio ≥ 0,8` — следующая ступень; `0,5–0,8` — та же ступень; `< 0,5` — на ступень назад, завтра. `ratio`
  считается **с поправкой на подсказки** (шаг 6). `due_on` считаем по `Europe/Moscow` (допущение: аудитория в РФ).
  Это первая логика проекта, которую стоит покрыть тестами (добавить `vitest`, ~10 кейсов на функцию).
- **Роуты:** `/api/verify` в той же транзакции обновляет `review_schedule`; новый `GET /api/review/today` →
  `[{paragraphId, subject, stage, missedCount}]`.
- **UI:** `app/page.tsx` — блок «На сегодня» над кнопкой «Сфотографировать»; `app/retell/[id]/page.tsx` —
  режим по ступени: 0 → без плана, 1 → `recall` с `focus=missed`, ≥2 → `battle` (параметр `?from=schedule`);
  новый `lib/hooks/useDueToday.ts`.

### Шаг 5 — напоминания вне приложения · ~2 дня · **нужно твоё решение**
Без этого шага расписание из шага 4 увидит только тот, кто сам открыл приложение.
| Канал | За | Против |
|---|---|---|
| Telegram-бот (рекомендую) | у школьников почти у всех, доставка надёжная, deep-link `t.me/<bot>?start=<token>` | нужен бот и токен от BotFather |
| Web Push | не нужен внешний сервис | нужен настоящий service worker (заодно честный «PWA»); на iPhone работает только из установленного на экран приложения |
| Email | универсально | Яндекс-вход сейчас запрашивает только `login:info` — почту пришлось бы добавлять в scope и пересогласовывать |
- **Для Telegram:** таблица `notify_channels(student_id, channel, chat_id, created_at)`, `app/api/telegram/route.ts`
  (webhook), `app/api/cron/remind/route.ts` + `vercel.ts` с `crons` раз в день ~16:00 МСК (проверка `CRON_SECRET`),
  кнопка «Напоминать в Telegram» на `/history`.

### Шаг 6 — упражнения и обратная связь (B/C) · ~3 дня
- **Подсказки учитываются в оценке:** `retell` шлёт `hintsUsed`, `verify` пишет в `attempts.hints_used`, `review`
  показывает «4 из 5, из них 2 с подсказкой», расписание считает `ratio = (covered − hintsUsed) / total`.
- **Разбор ошибок:** `lib/ai/types.ts` (`VerifyResult.details?: {index, status:"ok"|"confused"|"missing", note}[]`),
  `VERIFY_SYSTEM_PROMPT` и `buildVerifyUserPrompt` в `lib/prompts.ts`, парсеры в `lib/ai/openai.ts`, `nim.ts`,
  `deepseek.ts`; эвристический фоллбэк `details` не возвращает. **Строгость промпта не ослаблять** — прогнать 8
  проверочных фраз аудитора до и после.
- **Идеи-связки:** строка `keyPoints` в `buildExplainSystemPrompt`/`buildExplainFromTextPrompt` → «A, потому что B,
  поэтому C».
- **Квиз:** `app/quiz/[id]/page.tsx` — после ответа показывать «Это определение термина «Y»» (неверные варианты уже
  определения других терминов — бесплатно, без ИИ); результат писать в `attempts` с `mode='quiz'`.
- **Говорить/писать:** переключатель на старте экрана пересказа, `app/retell/[id]/page.tsx`.

### Шаг 7 — честные метрики · ~0,5 дня
- `getPilotStats()` (`lib/db.ts`) + `app/about/page.tsx`: убрать «средний стрик» или посчитать по-настоящему;
  добавить возврат на 2-й и 7-й день и среднюю долю идей без подсказки на ступенях ≥1 — это и есть главная метрика
  аудитора, и она появляется «бесплатно» из шагов 3–4.

## 2. Итог по срокам и рискам
Шаги 1–4 — около 1,5 недель и уже дают «возвращайся завтра» внутри приложения; шаг 5 делает это работающим для
тех, кто сам не заходит; 6–7 — качество. Схемы создаются через `ensureSchema()` (`CREATE … IF NOT EXISTS`), всё
катится только на `dev` / `echoforschool.vercel.app`; `main` остаётся замороженной, пока ты не скажешь иначе.
Риски: (а) хранение текстов параграфов привязано к ученику — писать об этом в политике/на странице «О проекте»;
(б) `SESSION_SECRET` нужно задать до деплоя шага 2, иначе вход перестанет работать; (в) сдвиг `keyPoints` на связки
может снизить долю «засчитанных» идей — смотреть на метриках, не на ощущениях.
