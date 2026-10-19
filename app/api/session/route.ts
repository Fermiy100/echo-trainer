import { NextRequest, NextResponse } from "next/server";
import { getSessionStudentId, setSessionCookie, clearCookie, isLinkedId, SESSION_COOKIE } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Клиент зовёт это один раз за загрузку страницы. Если сессии нет, один раз
// принимаем старый анонимный UUID из localStorage (он случайный и секретный,
// как и сама cookie) — так история пилота не пропадает при переходе на
// серверные сессии. "yx:"-id принять нельзя: он предсказуем, и по нему
// можно было бы выдать себе чужой аккаунт.
export async function POST(req: NextRequest) {
  const existing = getSessionStudentId(req);
  let studentId: string;
  if (existing) {
    studentId = existing;
  } else {
    const body = await req.json().catch(() => ({}));
    const legacyId = typeof body?.legacyId === "string" ? body.legacyId : "";
    studentId = UUID.test(legacyId) ? legacyId : crypto.randomUUID();
  }
  const minted = !existing;
  const res = NextResponse.json({ studentId, linked: isLinkedId(studentId) });
  if (minted) setSessionCookie(res, studentId);
  return res;
}

// Выход: сессия стирается на сервере, следующий POST выдаст новую анонимную.
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  clearCookie(res, SESSION_COOKIE);
  return res;
}
