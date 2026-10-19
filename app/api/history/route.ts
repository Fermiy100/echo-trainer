import { NextRequest, NextResponse } from "next/server";
import { getStudentSummary } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";

export async function GET(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  if (!studentId) {
    return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  }

  const summary = await getStudentSummary(studentId);
  return NextResponse.json({
    isLive: summary !== null,
    entries: summary?.entries ?? [],
    totalParagraphs: summary?.totalParagraphs ?? 0,
    streakDays: summary?.streakDays ?? 0,
  });
}
