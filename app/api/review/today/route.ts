import { NextRequest, NextResponse } from "next/server";
import { getDueReviews } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";
import { dateInMoscow } from "@/lib/schedule";

export async function GET(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  if (!studentId) {
    return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  }
  const result = await getDueReviews(studentId, dateInMoscow());
  return NextResponse.json({ isLive: result !== null, due: result?.due ?? [], nextDueOn: result?.nextDueOn ?? null });
}
