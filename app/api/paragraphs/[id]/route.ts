import { NextRequest, NextResponse } from "next/server";
import { getParagraphForStudent, getParagraphAttempts, getScheduleRow } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Параграф отдаётся только владельцу: чужой/несуществующий id — одинаковый 404,
// чтобы по ответу нельзя было проверять, какие id существуют.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const studentId = getSessionStudentId(req);
  if (!studentId) {
    return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  }
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Параграф не найден" }, { status: 404 });
  }
  const stored = await getParagraphForStudent(studentId, id);
  if (!stored) {
    return NextResponse.json({ error: "Параграф не найден" }, { status: 404 });
  }
  const [attempts, schedule] = await Promise.all([
    getParagraphAttempts(studentId, id),
    getScheduleRow(studentId, id),
  ]);
  return NextResponse.json({
    paragraph: { ...stored.payload, id: stored.id, subject: stored.subject },
    attempts,
    schedule,
  });
}
