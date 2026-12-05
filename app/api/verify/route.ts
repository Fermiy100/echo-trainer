import { NextRequest, NextResponse } from "next/server";
import { getVerification } from "@/lib/ai/fallback";
import type { VerifyDetail } from "@/lib/ai/types";
import { checkRateLimit } from "@/lib/cache";
import { saveAttempt, getParagraphForStudent, getScheduleRow, upsertScheduleRow } from "@/lib/db";
import { dateInMoscow, effectiveRatio, nextSchedule, updateMissedIndices } from "@/lib/schedule";
import { getSessionStudentId } from "@/lib/session";

// Разумные потолки на пересказ (90с речи — это в разы меньше) и число ключевых
// пунктов, чтобы кто-нибудь не закинул мегабайты текста в один запрос.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TRANSCRIPT_LENGTH = 10_000;
const MAX_KEY_POINTS = 50;

function sanitizeDetails(raw: unknown, coveredIndices: number[], total: number): VerifyDetail[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const clean: VerifyDetail[] = [];
  for (const item of raw) {
    const index = item?.index;
    if (!Number.isInteger(index) || index < 0 || index >= total) continue;
    if (coveredIndices.includes(index) || seen.has(index)) continue;
    if (item.status !== "missing" && item.status !== "confused") continue;
    seen.add(index);
    const note = typeof item.note === "string" ? item.note.trim().slice(0, 200) : "";
    clean.push(item.status === "confused" && note ? { index, status: "confused", note } : { index, status: "missing" });
  }
  return clean;
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  }
  const { transcript, subject, paragraphId, mode, hintsUsed } = body as {
    transcript?: unknown;
    subject?: unknown;
    paragraphId?: unknown;
    mode?: unknown;
    hintsUsed?: unknown;
  };
  const safeHintsUsed = typeof hintsUsed === "number" && Number.isInteger(hintsUsed) && hintsUsed >= 0 && hintsUsed <= 50 ? hintsUsed : 0;
  let keyPoints: unknown = body.keyPoints;
  const studentId = getSessionStudentId(req);

  // Для сохранённого параграфа идеи берём из базы, а не от клиента: иначе
  // /api/verify — открытая обёртка над LLM для любого текста, и результат
  // проверки нельзя доверять. Демо-параграфы (нет в базе) идут как раньше.
  // Без Neon параграф живёт в sessionStorage/localStorage на клиенте. Не
  // пытаться искать его в несуществующей БД — иначе локальный режим всегда
  // заканчивается 404 на этапе проверки пересказа.
  const savedParagraphId = process.env.DATABASE_URL && typeof paragraphId === "string" && UUID.test(paragraphId)
    ? paragraphId
    : null;
  if (savedParagraphId) {
    if (!studentId) return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
    const stored = await getParagraphForStudent(studentId, savedParagraphId);
    if (!stored) return NextResponse.json({ error: "Параграф не найден" }, { status: 404 });
    const points = stored.payload.keyPoints;
    if (Array.isArray(points)) keyPoints = points;
  }

  if (
    !Array.isArray(keyPoints) ||
    keyPoints.length > MAX_KEY_POINTS ||
    !keyPoints.every((p) => typeof p === "string") ||
    typeof transcript !== "string"
  ) {
    return NextResponse.json({ error: "Ожидаются keyPoints[] и transcript" }, { status: 400 });
  }
  if (transcript.trim().length === 0) {
    return NextResponse.json({ error: "Пересказ пустой — попробуй ещё раз" }, { status: 400 });
  }
  if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
    return NextResponse.json({ error: "Пересказ слишком длинный" }, { status: 413 });
  }

  const ip = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? "local";
  const allowed = await checkRateLimit(`verify:${studentId ?? ip}`);
  if (!allowed) {
    return NextResponse.json(
      { error: "Сейчас многолюдно, попробуй через минуту" },
      { status: 429 },
    );
  }

  const result = await getVerification(keyPoints, transcript);
  const coveredIndices = [...new Set(result.coveredIndices)].filter(
    (index) => Number.isInteger(index) && index >= 0 && index < keyPoints.length,
  );
  // Модель может прислать мусор — оставляем только корректные записи про
  // реально НЕ засчитанные идеи и режем длину поправки.
  const details = sanitizeDetails(result.details, coveredIndices, keyPoints.length);

  if (studentId) {
    // Если модель не распознала тему — не теряем попытку молча, пишем с
    // заглушкой, чтобы прогресс ученика не пропадал из истории без следа.
    const safeSubject = typeof subject === "string" && subject.trim() ? subject : "Без темы";
    // Сохраняем не только счётчик, но и САМИ пропущенные идеи текстом — это и
    // есть карта слабых мест для "Эхо Про" (см. lib/db.ts getWeakSpots).
    const missedPoints = keyPoints.filter((_, i) => !coveredIndices.includes(i));
    try {
      await saveAttempt({
        studentId,
        subject: safeSubject,
        coveredCount: coveredIndices.length,
        totalCount: keyPoints.length,
        missedPoints,
        paragraphId: savedParagraphId,
        coveredIndices,
        mode: typeof mode === "string" ? mode.slice(0, 20) : null,
        hintsUsed: safeHintsUsed,
        details,
      });
    } catch (err) {
      // История — не критично для ответа пользователю, не роняем запрос из-за неё
      console.error("verify: не удалось сохранить попытку в историю", err);
    }
  }

  // Расписание повторов: только для сохранённых параграфов ученика.
  let schedule: { stage: number; dueOn: string } | null = null;
  if (studentId && savedParagraphId) {
    try {
      const hints = safeHintsUsed;
      const prevRow = await getScheduleRow(studentId, savedParagraphId);
      const missedIndices = updateMissedIndices(
        keyPoints.length,
        coveredIndices,
        typeof mode === "string" ? mode : null,
        prevRow?.missedIndices ?? null,
      );
      const ratio = effectiveRatio(keyPoints.length - missedIndices.length, keyPoints.length, hints);
      schedule = nextSchedule(prevRow ? { stage: prevRow.stage, dueOn: prevRow.dueOn } : null, ratio, dateInMoscow());
      await upsertScheduleRow(studentId, savedParagraphId, { ...schedule, missedIndices, lastRatio: ratio });
    } catch (err) {
      console.error("verify: не удалось обновить расписание повторов", err);
    }
  }

  return NextResponse.json({ ...result, coveredIndices, details, nextReviewOn: schedule?.dueOn ?? null });
}
