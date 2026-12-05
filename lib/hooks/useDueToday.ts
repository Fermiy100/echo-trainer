"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-session";

export type DueItem = {
  paragraphId: string;
  subject: string | null;
  stage: number;
  dueOn: string;
  missedIndices: number[];
};

// Первые повторы (завтра, через 3 дня) — "закрой пробелы" по тому, что не
// назвал; дальше — без подсказок, как у доски.
export function retellHrefForDue(item: DueItem): string {
  if (item.stage <= 1 && item.missedIndices.length > 0) {
    return `/retell/${item.paragraphId}?mode=recall&focus=${item.missedIndices.join(",")}`;
  }
  return `/retell/${item.paragraphId}?mode=battle`;
}

export function useDueToday(): { isLoading: boolean; due: DueItem[]; nextDueOn: string | null; error: string | null } {
  const [state, setState] = useState<{ isLoading: boolean; due: DueItem[]; nextDueOn: string | null; error: string | null }>({
    isLoading: true,
    due: [],
    nextDueOn: null,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/review/today")
      .then(async (res) => {
        if (res.ok) return { ...(await res.json()), error: null };
        return { due: [], nextDueOn: null, error: "Не удалось загрузить расписание повторений" };
      })
      .then((data) => {
        if (!cancelled) setState({ isLoading: false, due: data.due ?? [], nextDueOn: data.nextDueOn ?? null, error: data.error ?? null });
      })
      .catch((err) => {
        console.error("useDueToday: /api/review/today недоступен", err);
        if (!cancelled) setState({ isLoading: false, due: [], nextDueOn: null, error: "Не удалось загрузить расписание повторений" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
