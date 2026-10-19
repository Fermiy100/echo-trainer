import { NextRequest, NextResponse } from "next/server";
import {
  getSessionStudentId,
  verifyValue,
  clearCookie,
  isLinkedId,
  PENDING_MERGE_COOKIE,
} from "@/lib/session";
import { countAttempts, adoptStudentData } from "@/lib/db";

// После входа через Яндекс на этом устройстве могла остаться анонимная
// история. Переносим её в аккаунт только с согласия ученика: на общем школьном
// компьютере молча слить чужую историю в новый аккаунт было бы ошибкой.
function pendingAnonId(req: NextRequest): string | null {
  const anon = verifyValue(req.cookies.get(PENDING_MERGE_COOKIE)?.value);
  return anon && !isLinkedId(anon) ? anon : null;
}

export async function GET(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  const anonId = pendingAnonId(req);
  if (!studentId || !isLinkedId(studentId) || !anonId) {
    return NextResponse.json({ pendingCount: 0 });
  }
  return NextResponse.json({ pendingCount: (await countAttempts(anonId)) ?? 0 });
}

export async function POST(req: NextRequest) {
  const studentId = getSessionStudentId(req);
  const anonId = pendingAnonId(req);
  const { accept } = await req.json().catch(() => ({ accept: false }));
  if (accept === true && studentId && isLinkedId(studentId) && anonId) {
    await adoptStudentData(anonId, studentId);
  }
  const res = NextResponse.json({ ok: true });
  clearCookie(res, PENDING_MERGE_COOKIE);
  return res;
}
