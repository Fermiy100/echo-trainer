// Передаёт результат /api/verify из /retell в /review мгновенно (sessionStorage).
// Постоянный источник — последняя попытка на сервере (loadLastReview): так
// результат открывается и после закрытой вкладки, и из истории.
import { apiFetch } from "./client-session";

function key(id: string) {
  return `echo:review:${id}`;
}

export type StoredReview = {
  coveredIndices: number[];
  source?: "openai" | "nim" | "deepseek" | "heuristic";
  nextReviewOn?: string | null;
  details?: { index: number; status: "missing" | "confused"; note?: string }[];
  hintsUsed?: number;
};

export function storeReview(id: string, review: StoredReview) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(key(id), JSON.stringify(review));
  } catch (err) {
    console.error("review-store: не удалось сохранить", err);
  }
}

export function readReview(id: string): StoredReview | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key(id));
    return raw ? (JSON.parse(raw) as StoredReview) : null;
  } catch (err) {
    console.error("review-store: не удалось прочитать", err);
    return null;
  }
}

export async function loadLastReview(id: string): Promise<StoredReview | null> {
  const cached = readReview(id);
  if (cached) return cached;
  try {
    const res = await apiFetch(`/api/paragraphs/${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const last = (data.attempts ?? [])[0];
    if (!last || !Array.isArray(last.covered_indices)) return null;
    return {
      coveredIndices: last.covered_indices as number[],
      nextReviewOn: data.schedule?.dueOn ?? null,
      details: Array.isArray(last.verify_details) ? last.verify_details : undefined,
      hintsUsed: typeof last.hints_used === "number" ? last.hints_used : undefined,
    };
  } catch (err) {
    console.error("review-store: не удалось загрузить результат", err);
    return null;
  }
}
