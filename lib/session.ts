// Серверная идентичность ученика: подписанная httpOnly-cookie вместо id,
// который раньше приходил от браузера в query/body и которому сервер верил на
// слово (см. 09-CRITICAL-AUDIT.md, п.2). Подделать id без SESSION_SECRET нельзя.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE = "echo_session";
export const PENDING_MERGE_COOKIE = "echo_pending_merge";
const ONE_YEAR = 60 * 60 * 24 * 365;

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV !== "production") return "echo-dev-only-secret";
  throw new Error("SESSION_SECRET не задан");
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function signValue(value: string): string {
  const payload = Buffer.from(value, "utf8").toString("base64url");
  return `v1.${payload}.${sign(payload)}`;
}

export function verifyValue(token: string | undefined): string | null {
  if (!token) return null;
  const [version, payload, signature] = token.split(".");
  if (version !== "v1" || !payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  return Buffer.from(payload, "base64url").toString("utf8");
}

export function getSessionStudentId(req: NextRequest): string | null {
  return verifyValue(req.cookies.get(SESSION_COOKIE)?.value);
}

export function setSessionCookie(res: NextResponse, studentId: string) {
  res.cookies.set(SESSION_COOKIE, signValue(studentId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ONE_YEAR,
    path: "/",
  });
}

export function clearCookie(res: NextResponse, name: string) {
  res.cookies.set(name, "", { maxAge: 0, path: "/" });
}

export function setShortCookie(res: NextResponse, name: string, value: string, maxAge: number) {
  res.cookies.set(name, signValue(value), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge,
    path: "/",
  });
}

export function isLinkedId(studentId: string): boolean {
  return studentId.startsWith("yx:");
}
