import { NextRequest, NextResponse } from "next/server";
import { getOrCreateParentCode, getStudentIdByParentCode, getStudentSummary } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";
import { checkRateLimit } from "@/lib/cache";

export async function POST(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  if (!studentId) {
    return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  }
  const code = await getOrCreateParentCode(studentId);
  if (!code) {
    return NextResponse.json({ error: "База данных недоступна" }, { status: 503 });
  }
  return NextResponse.json({ code });
}

// Публичный просмотр по коду — без studentId в URL, чтобы код можно было
// спокойно показать родителю скриншотом, не раскрывая внутренний id ученика.
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  if (!code) {
    return NextResponse.json({ error: "Ожидается code" }, { status: 400 });
  }
  // Код короткий (6 знаков) — без лимита его можно перебирать.
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  if (!(await checkRateLimit(`parent-code:${ip}`))) {
    return NextResponse.json({ error: "Слишком много попыток, подожди минуту" }, { status: 429 });
  }
  const studentId = await getStudentIdByParentCode(code);
  if (!studentId) {
    return NextResponse.json({ found: false });
  }
  const summary = await getStudentSummary(studentId);
  return NextResponse.json({
    found: true,
    entries: summary?.entries ?? [],
    totalParagraphs: summary?.totalParagraphs ?? 0,
    streakDays: summary?.streakDays ?? 0,
  });
}
