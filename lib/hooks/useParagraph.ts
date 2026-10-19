"use client";

import { useEffect, useState } from "react";
import { getDemoParagraph, isDemoId, type Paragraph } from "@/lib/mock-data";
import { readParagraph, storeParagraph } from "@/lib/paragraph-store";
import { apiFetch } from "@/lib/client-session";

export type ParagraphState =
  | { status: "loading" }
  | { status: "ready"; paragraph: Paragraph }
  | { status: "missing" };

// sessionStorage — быстрый кеш для перехода между экранами; настоящий источник —
// сервер (GET /api/paragraphs/[id]), поэтому параграф переживает закрытую
// вкладку и смену устройства. Читаем только после маунта: на сервере хранилища
// нет, а первый клиентский рендер обязан совпасть с серверным.
export function useParagraph(id: string): ParagraphState {
  const [state, setState] = useState<ParagraphState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    if (isDemoId(id)) {
      setState({ status: "ready", paragraph: getDemoParagraph(id) });
      return;
    }
    const cached = readParagraph(id);
    if (cached) {
      setState({ status: "ready", paragraph: cached });
      return;
    }
    setState({ status: "loading" });
    apiFetch(`/api/paragraphs/${encodeURIComponent(id)}`)
      .then(async (res) => (res.ok ? ((await res.json()).paragraph as Paragraph) : null))
      .then((paragraph) => {
        if (cancelled) return;
        if (paragraph) {
          storeParagraph(id, paragraph);
          setState({ status: "ready", paragraph });
        } else {
          setState({ status: "missing" });
        }
      })
      .catch((err) => {
        console.error("useParagraph: не удалось загрузить параграф", err);
        if (!cancelled) setState({ status: "missing" });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  return state;
}
