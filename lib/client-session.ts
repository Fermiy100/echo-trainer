// Браузерная сторона серверной сессии (см. lib/session.ts): один раз за
// загрузку страницы просим сервер выдать/подтвердить cookie, и только потом
// ходим за личными данными (история, слабые места, код для родителя).
import { setStudentId } from "./client-id";

const KEY = "echo:student-id";
const NAME_KEY = "echo:display-name";

let ready: Promise<void> | null = null;

export function ensureSession(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (!ready) {
    ready = (async () => {
      const stored = localStorage.getItem(KEY);
      // Анонимный id из localStorage отдаём серверу один раз, чтобы не потерять
      // историю пилота. Яндекс-id так передать нельзя — он выдаётся только входом.
      const legacyId = stored && !stored.startsWith("yx:") ? stored : undefined;
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ legacyId }),
      });
      const data = await res.json();
      if (typeof data.studentId === "string") setStudentId(data.studentId);
      if (!data.linked) localStorage.removeItem(NAME_KEY);
    })().catch((err) => {
      ready = null;
      console.error("session: не удалось получить сессию", err);
    });
  }
  return ready;
}

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  await ensureSession();
  return fetch(input, init);
}
