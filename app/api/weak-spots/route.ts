import { NextRequest, NextResponse } from "next/server";
import { getWeakSpots } from "@/lib/db";
import { getSessionStudentId } from "@/lib/session";

export async function GET(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  if (!studentId) {
    return NextResponse.json({ error: "Нет сессии" }, { status: 401 });
  }

  const spots = await getWeakSpots(studentId);
  return NextResponse.json({ isLive: spots !== null, spots: spots ?? [] });
}
