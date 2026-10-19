import { NextRequest, NextResponse } from "next/server";
import { getParagraphForStudent, saveQuizResult } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  if (!studentId) {
    return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  }
  const { paragraphId, correct, total, wrongTerms } = await req.json().catch(() => ({}));
  if (
    typeof paragraphId !== "string" ||
    !UUID.test(paragraphId) ||
    !Number.isInteger(correct) ||
    !Number.isInteger(total) ||
    correct < 0 ||
    total < 1 ||
    total > 50 ||
    correct > total ||
    !Array.isArray(wrongTerms) ||
    wrongTerms.length > 50 ||
    !wrongTerms.every((t) => typeof t === "string" && t.length <= 100)
  ) {
    return NextResponse.json({ error: "Некорректный результат квиза" }, { status: 400 });
  }
  const stored = await getParagraphForStudent(studentId, paragraphId);
  if (!stored) {
    return NextResponse.json({ error: "Параграф не найден" }, { status: 404 });
  }
  await saveQuizResult(studentId, paragraphId, correct, total, wrongTerms);
  return NextResponse.json({ ok: true });
}
