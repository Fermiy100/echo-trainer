import { NextRequest, NextResponse } from "next/server";
import { getVerification } from "@/lib/ai/fallback";
import { checkRateLimit } from "@/lib/cache";
import { saveAttempt, getParagraphForStudent } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";

// Разумные потолки на пересказ (90с речи — это в разы меньше) и число ключевых
// пунктов, чтобы кто-нибудь не закинул мегабайты текста в один запрос.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TRANSCRIPT_LENGTH = 10_000;
const MAX_KEY_POINTS = 50;

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { transcript, subject, paragraphId, mode, hintsUsed } = body;
  let keyPoints: unknown = body.keyPoints;
  const studentId = getSessionStudentId(req);

  // Для сохранённого параграфа идеи берём из базы, а не от клиента: иначе
  // /api/verify — открытая обёртка над LLM для любого текста, и результат
  // проверки нельзя доверять. Демо-параграфы (нет в базе) идут как раньше.
  const savedParagraphId = typeof paragraphId === "string" && UUID.test(paragraphId) ? paragraphId : null;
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

  const ip = req.headers.get("x-forwarded-for") ?? "local";
  const allowed = await checkRateLimit(`verify:${ip}`);
  if (!allowed) {
    return NextResponse.json(
      { error: "Сейчас многолюдно, попробуй через минуту" },
      { status: 429 },
    );
  }

  const result = await getVerification(keyPoints, transcript);

  if (studentId) {
    // Если модель не распознала тему — не теряем попытку молча, пишем с
    // заглушкой, чтобы прогресс ученика не пропадал из истории без следа.
    const safeSubject = typeof subject === "string" && subject.trim() ? subject : "Без темы";
    // Сохраняем не только счётчик, но и САМИ пропущенные идеи текстом — это и
    // есть карта слабых мест для "Эхо Про" (см. lib/db.ts getWeakSpots).
    const missedPoints = keyPoints.filter((_, i) => !result.coveredIndices.includes(i));
    try {
      await saveAttempt({
        studentId,
        subject: safeSubject,
        coveredCount: result.coveredIndices.length,
        totalCount: keyPoints.length,
        missedPoints,
        paragraphId: savedParagraphId,
        coveredIndices: result.coveredIndices,
        mode: typeof mode === "string" ? mode.slice(0, 20) : null,
        hintsUsed: Number.isInteger(hintsUsed) && hintsUsed >= 0 && hintsUsed <= 50 ? hintsUsed : 0,
      });
    } catch (err) {
      // История — не критично для ответа пользователю, не роняем запрос из-за неё
      console.error("verify: не удалось сохранить попытку в историю", err);
    }
  }

  return NextResponse.json(result);
}
