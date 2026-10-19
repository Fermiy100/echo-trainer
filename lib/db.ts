// Neon Postgres — история параграфов и агрегированная статистика пилота
// (см. 02-ARCHITECTURE.md). Без DATABASE_URL все функции возвращают null,
// и вызывающий код показывает моковые данные вместо падения страницы.
import { neon } from "@neondatabase/serverless";

const sql = process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null;

let schemaReady = false;

async function ensureSchema() {
  if (!sql || schemaReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS attempts (
      id SERIAL PRIMARY KEY,
      student_id TEXT NOT NULL DEFAULT 'anon',
      subject TEXT NOT NULL,
      covered_count INT NOT NULL,
      total_count INT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  // Раньше писали только счётчик (сколько идей из скольких) — этого хватало
  // для "3 из 4" на экране результата, но не хватает для карты слабых мест:
  // нужно знать, КАКИЕ именно идеи не назвали, а не только сколько.
  await sql`ALTER TABLE attempts ADD COLUMN IF NOT EXISTS missed_points JSONB NOT NULL DEFAULT '[]'::jsonb`;
  // Код для родителя — без аккаунтов и паролей: короткий случайный код на
  // ученика, по которому открывается тот же прогресс в read-only виде.
  await sql`
    CREATE TABLE IF NOT EXISTS parent_codes (
      student_id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  // Сам параграф (разбор, термины, ключевые идеи) — чтобы к нему можно было
  // вернуться завтра, а не только пока открыта вкладка. Фото и текст пересказа
  // НЕ храним: нужен только производный разбор и индексы названных идей.
  await sql`
    CREATE TABLE IF NOT EXISTS paragraphs (
      id UUID PRIMARY KEY,
      student_id TEXT NOT NULL,
      subject TEXT,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS paragraphs_student_idx ON paragraphs (student_id, created_at DESC)`;
  await sql`ALTER TABLE attempts ADD COLUMN IF NOT EXISTS paragraph_id UUID REFERENCES paragraphs(id) ON DELETE SET NULL`;
  await sql`ALTER TABLE attempts ADD COLUMN IF NOT EXISTS covered_indices JSONB`;
  await sql`ALTER TABLE attempts ADD COLUMN IF NOT EXISTS mode TEXT`;
  await sql`ALTER TABLE attempts ADD COLUMN IF NOT EXISTS hints_used INT NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE attempts ADD COLUMN IF NOT EXISTS verify_details JSONB`;
  // Расписание повторов: одна строка на параграф ученика (см. lib/schedule.ts).
  // due_on — дата по Москве; missed_indices — что не назвал в последний раз.
  await sql`
    CREATE TABLE IF NOT EXISTS review_schedule (
      paragraph_id UUID PRIMARY KEY REFERENCES paragraphs(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL,
      stage INT NOT NULL DEFAULT 0,
      due_on DATE NOT NULL,
      last_ratio REAL,
      missed_indices JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS review_due_idx ON review_schedule (student_id, due_on)`;
  await sql`
    CREATE TABLE IF NOT EXISTS quiz_results (
      id SERIAL PRIMARY KEY,
      student_id TEXT NOT NULL,
      paragraph_id UUID NOT NULL REFERENCES paragraphs(id) ON DELETE CASCADE,
      correct INT NOT NULL,
      total INT NOT NULL,
      wrong_terms JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  schemaReady = true;
}

export type AttemptRow = {
  id: number;
  paragraph_id?: string | null;
  subject: string;
  covered_count: number;
  total_count: number;
  created_at: string;
  missed_points?: string[];
};

export type SaveAttemptInput = {
  studentId: string;
  subject: string;
  coveredCount: number;
  totalCount: number;
  missedPoints?: string[];
  paragraphId?: string | null;
  coveredIndices?: number[];
  mode?: string | null;
  hintsUsed?: number;
  details?: unknown[];
};

export async function saveAttempt(input: SaveAttemptInput) {
  if (!sql) return null;
  await ensureSchema();
  const [row] = await sql`
    INSERT INTO attempts (student_id, subject, covered_count, total_count, missed_points,
                          paragraph_id, covered_indices, mode, hints_used, verify_details)
    VALUES (${input.studentId}, ${input.subject}, ${input.coveredCount}, ${input.totalCount},
            ${JSON.stringify(input.missedPoints ?? [])}::jsonb,
            ${input.paragraphId ?? null}, ${input.coveredIndices ? JSON.stringify(input.coveredIndices) : null}::jsonb,
            ${input.mode ?? null}, ${input.hintsUsed ?? 0},
            ${input.details && input.details.length > 0 ? JSON.stringify(input.details) : null}::jsonb)
    RETURNING id, paragraph_id, subject, covered_count, total_count, created_at, missed_points
  `;
  return row as AttemptRow;
}

// Одна строка на параграф (последняя попытка): повторы одного и того же
// параграфа не должны раздувать "параграфов пройдено" и список истории.
// Старые попытки без paragraph_id остаются отдельными строками.
export async function getHistory(studentId: string, limit = 20): Promise<AttemptRow[] | null> {
  if (!sql) return null;
  await ensureSchema();
  const rows = await sql`
    SELECT * FROM (
      SELECT DISTINCT ON (COALESCE(paragraph_id::text, id::text))
        id, paragraph_id, subject, covered_count, total_count, created_at
      FROM attempts
      WHERE student_id = ${studentId}
      ORDER BY COALESCE(paragraph_id::text, id::text), created_at DESC
    ) latest
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return rows as AttemptRow[];
}

export type StoredParagraph = { id: string; subject: string | null; payload: Record<string, unknown>; createdAt: string };

export async function saveParagraph(
  studentId: string,
  id: string,
  subject: string | null,
  payload: Record<string, unknown>,
): Promise<boolean> {
  if (!sql) return false;
  await ensureSchema();
  await sql`
    INSERT INTO paragraphs (id, student_id, subject, payload)
    VALUES (${id}, ${studentId}, ${subject}, ${JSON.stringify(payload)}::jsonb)
  `;
  return true;
}

export async function getParagraphForStudent(studentId: string, id: string): Promise<StoredParagraph | null> {
  if (!sql) return null;
  await ensureSchema();
  const [row] = await sql`
    SELECT id, subject, payload, created_at FROM paragraphs
    WHERE id = ${id} AND student_id = ${studentId}
  `;
  if (!row) return null;
  return { id: row.id as string, subject: row.subject as string | null, payload: row.payload as Record<string, unknown>, createdAt: row.created_at as string };
}

export type ParagraphAttempt = {
  id: number;
  covered_count: number;
  total_count: number;
  covered_indices: number[] | null;
  verify_details: unknown[] | null;
  hints_used: number;
  mode: string | null;
  created_at: string;
};

export async function getParagraphAttempts(studentId: string, paragraphId: string, limit = 10): Promise<ParagraphAttempt[]> {
  if (!sql) return [];
  await ensureSchema();
  const rows = await sql`
    SELECT id, covered_count, total_count, covered_indices, verify_details, hints_used, mode, created_at
    FROM attempts
    WHERE student_id = ${studentId} AND paragraph_id = ${paragraphId}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return rows as ParagraphAttempt[];
}

/** Считает дни подряд с хотя бы одной попыткой, назад от сегодня (или вчера,
 *  если сегодня ещё не занимался — стрик не должен обнуляться раньше полуночи). */
function computeStreakDays(dates: string[]): number {
  const days = new Set(dates.map((d) => new Date(d).toISOString().slice(0, 10)));
  const cursor = new Date();
  cursor.setUTCHours(0, 0, 0, 0);

  if (!days.has(cursor.toISOString().slice(0, 10))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1); // ещё не заходил сегодня — начинаем считать со вчера
  }

  let streak = 0;
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export type StudentSummary = {
  entries: AttemptRow[];
  totalParagraphs: number;
  streakDays: number;
};

export async function getStudentSummary(studentId: string): Promise<StudentSummary | null> {
  if (!sql) return null;
  await ensureSchema();
  const entries = (await getHistory(studentId, 20)) ?? [];
  const allDates = await sql`
    SELECT created_at FROM attempts WHERE student_id = ${studentId}
  `;
  const [distinct] = await sql`
    SELECT COUNT(DISTINCT COALESCE(paragraph_id::text, id::text))::int AS n
    FROM attempts WHERE student_id = ${studentId}
  `;
  return {
    entries,
    totalParagraphs: (distinct?.n as number) ?? 0,
    streakDays: computeStreakDays(allDates.map((r) => r.created_at as string)),
  };
}

export type PilotStats = {
  uniqueStudents: number;
  totalParagraphs: number;
  // Вернулись на другой день: учеников с попытками минимум в два разных дня.
  returnedStudents: number;
  // Главная метрика: какая доля идей названа без подсказки в попытках, сделанных
  // через 2+ дня после первого пересказа того же параграфа. null — данных нет.
  delayedRecallRatio: number | null;
  delayedAttempts: number;
};

export async function getPilotStats(): Promise<PilotStats | null> {
  if (!sql) return null;
  await ensureSchema();
  const [row] = await sql`
    SELECT
      COUNT(DISTINCT student_id)::int AS unique_students,
      COUNT(DISTINCT COALESCE(paragraph_id::text, id::text))::int AS total_paragraphs
    FROM attempts
  `;
  const [returned] = await sql`
    SELECT COUNT(*) FILTER (WHERE days >= 2)::int AS returned FROM (
      SELECT student_id, COUNT(DISTINCT created_at::date) AS days FROM attempts GROUP BY student_id
    ) per_student
  `;
  const [delayed] = await sql`
    SELECT COUNT(*)::int AS n,
           AVG(GREATEST(a.covered_count - a.hints_used, 0)::float / NULLIF(a.total_count, 0)) AS ratio
    FROM attempts a
    JOIN (
      SELECT paragraph_id, MIN(created_at) AS first_at
      FROM attempts WHERE paragraph_id IS NOT NULL GROUP BY paragraph_id
    ) f ON f.paragraph_id = a.paragraph_id
    WHERE a.created_at >= f.first_at + interval '2 days'
  `;
  const delayedAttempts = (delayed?.n as number) ?? 0;
  return {
    uniqueStudents: row?.unique_students ?? 0,
    totalParagraphs: row?.total_paragraphs ?? 0,
    returnedStudents: (returned?.returned as number) ?? 0,
    delayedRecallRatio: delayedAttempts > 0 && delayed?.ratio != null ? Number(delayed.ratio) : null,
    delayedAttempts,
  };
}

export type WeakSpot = {
  point: string;
  subject: string;
  missedCount: number;
  lastMissedAt: string;
};

// Карта слабых мест (питч про "Эхо Про" и экзаменационный режим): не новая
// система, а агрегат того же missed_points, который уже пишет saveAttempt —
// сколько раз каждая конкретная мысль оставалась непересказанной, по всем
// предметам сразу, а не только по последнему параграфу.
export async function getWeakSpots(studentId: string, limit = 20): Promise<WeakSpot[] | null> {
  if (!sql) return null;
  await ensureSchema();
  // Слабое место — и непересказанная идея, и термин, на котором ошибся в квизе.
  const rows = await sql`
    SELECT point, subject, COUNT(*)::int AS missed_count, MAX(created_at) AS last_missed_at
    FROM (
      SELECT point, a.subject AS subject, a.created_at AS created_at
      FROM attempts a, jsonb_array_elements_text(a.missed_points) AS point
      WHERE a.student_id = ${studentId}
      UNION ALL
      SELECT 'Термин: ' || term AS point, p.subject AS subject, q.created_at AS created_at
      FROM quiz_results q
      JOIN paragraphs p ON p.id = q.paragraph_id,
      jsonb_array_elements_text(q.wrong_terms) AS term
      WHERE q.student_id = ${studentId}
    ) misses
    GROUP BY point, subject
    ORDER BY missed_count DESC, last_missed_at DESC
    LIMIT ${limit}
  `;
  return rows.map((r) => ({
    point: r.point as string,
    subject: r.subject as string,
    missedCount: r.missed_count as number,
    lastMissedAt: r.last_missed_at as string,
  }));
}

function generateCode(): string {
  // Без похожих на вид символов (0/O, 1/I) — код диктуют родителю вслух или
  // присылают скриншотом, ошибка при вводе не должна быть о буковку "О".
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let code = "";
  for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

export async function getOrCreateParentCode(studentId: string): Promise<string | null> {
  if (!sql) return null;
  await ensureSchema();
  const [existing] = await sql`SELECT code FROM parent_codes WHERE student_id = ${studentId}`;
  if (existing) return existing.code as string;

  // ON CONFLICT DO NOTHING вместо "проверил, потом вставил": между SELECT
  // выше и INSERT здесь тот же studentId мог прилететь вторым параллельным
  // запросом (например, React StrictMode в деве честно дважды вызывает
  // эффект) — без атомарного upsert второй запрос падал с ошибкой уникальности
  // student_id и никогда не мог "попробовать другой код", потому что дело не
  // в code, а в том, что строка для этого studentId уже есть.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    const [inserted] = await sql`
      INSERT INTO parent_codes (student_id, code) VALUES (${studentId}, ${code})
      ON CONFLICT (student_id) DO NOTHING
      RETURNING code
    `;
    if (inserted) return inserted.code as string;

    // Конфликт — либо по student_id (кто-то уже создал код параллельно,
    // читаем его), либо по code (совпадение, пробуем сгенерировать другой).
    const [row] = await sql`SELECT code FROM parent_codes WHERE student_id = ${studentId}`;
    if (row) return row.code as string;
  }
  return null;
}

export async function getStudentIdByParentCode(code: string): Promise<string | null> {
  if (!sql) return null;
  await ensureSchema();
  const [row] = await sql`SELECT student_id FROM parent_codes WHERE code = ${code.toUpperCase()}`;
  return (row?.student_id as string) ?? null;
}

export async function countAttempts(studentId: string): Promise<number | null> {
  if (!sql) return null;
  await ensureSchema();
  const [row] = await sql`SELECT COUNT(*)::int AS n FROM attempts WHERE student_id = ${studentId}`;
  return (row?.n as number) ?? 0;
}

/** Переносит историю анонимного ученика в аккаунт (вызывается только с согласия ученика). */
export async function adoptStudentData(fromId: string, toId: string): Promise<void> {
  if (!sql || fromId === toId) return;
  await ensureSchema();
  await sql`UPDATE attempts SET student_id = ${toId} WHERE student_id = ${fromId}`;
  // Код для родителя: если у аккаунта уже есть свой — оставляем его.
  await sql`
    UPDATE parent_codes SET student_id = ${toId}
    WHERE student_id = ${fromId}
      AND NOT EXISTS (SELECT 1 FROM parent_codes WHERE student_id = ${toId})
  `;
  await sql`DELETE FROM parent_codes WHERE student_id = ${fromId}`;
}

export type ScheduleRow = { stage: number; dueOn: string; missedIndices: number[] };

export async function getScheduleRow(studentId: string, paragraphId: string): Promise<ScheduleRow | null> {
  if (!sql) return null;
  await ensureSchema();
  const [row] = await sql`
    SELECT stage, due_on::text AS due_on, missed_indices FROM review_schedule
    WHERE paragraph_id = ${paragraphId} AND student_id = ${studentId}
  `;
  if (!row) return null;
  return { stage: row.stage as number, dueOn: row.due_on as string, missedIndices: (row.missed_indices as number[]) ?? [] };
}

export async function upsertScheduleRow(
  studentId: string,
  paragraphId: string,
  row: ScheduleRow & { lastRatio: number },
): Promise<void> {
  if (!sql) return;
  await ensureSchema();
  await sql`
    INSERT INTO review_schedule (paragraph_id, student_id, stage, due_on, last_ratio, missed_indices, updated_at)
    VALUES (${paragraphId}, ${studentId}, ${row.stage}, ${row.dueOn}::date, ${row.lastRatio},
            ${JSON.stringify(row.missedIndices)}::jsonb, now())
    ON CONFLICT (paragraph_id) DO UPDATE SET
      stage = EXCLUDED.stage, due_on = EXCLUDED.due_on, last_ratio = EXCLUDED.last_ratio,
      missed_indices = EXCLUDED.missed_indices, updated_at = now()
  `;
}

export type DueItem = { paragraphId: string; subject: string | null; stage: number; dueOn: string; missedIndices: number[] };

export async function getDueReviews(studentId: string, today: string, limit = 10): Promise<{ due: DueItem[]; nextDueOn: string | null } | null> {
  if (!sql) return null;
  await ensureSchema();
  const rows = await sql`
    SELECT rs.paragraph_id, p.subject, rs.stage, rs.due_on::text AS due_on, rs.missed_indices
    FROM review_schedule rs JOIN paragraphs p ON p.id = rs.paragraph_id
    WHERE rs.student_id = ${studentId} AND rs.due_on <= ${today}::date
    ORDER BY rs.due_on ASC
    LIMIT ${limit}
  `;
  const [next] = await sql`
    SELECT MIN(due_on)::text AS due_on FROM review_schedule
    WHERE student_id = ${studentId} AND due_on > ${today}::date
  `;
  return {
    due: rows.map((r) => ({
      paragraphId: r.paragraph_id as string,
      subject: r.subject as string | null,
      stage: r.stage as number,
      dueOn: r.due_on as string,
      missedIndices: (r.missed_indices as number[]) ?? [],
    })),
    nextDueOn: (next?.due_on as string | null) ?? null,
  };
}

export async function saveQuizResult(
  studentId: string,
  paragraphId: string,
  correct: number,
  total: number,
  wrongTerms: string[],
): Promise<void> {
  if (!sql) return;
  await ensureSchema();
  await sql`
    INSERT INTO quiz_results (student_id, paragraph_id, correct, total, wrong_terms)
    VALUES (${studentId}, ${paragraphId}, ${correct}, ${total}, ${JSON.stringify(wrongTerms)}::jsonb)
  `;
}
