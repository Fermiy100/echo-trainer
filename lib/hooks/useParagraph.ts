"use client";

import { useEffect, useState } from "react";
import { getDemoParagraph, isDemoId, type Paragraph } from "@/lib/mock-data";
import { readParagraph } from "@/lib/paragraph-store";

export type ParagraphState =
  | { status: "loading" }
  | { status: "ready"; paragraph: Paragraph }
  | { status: "missing" };

// Читаем только после маунта: sessionStorage на сервере нет, а первый клиентский
// рендер обязан совпасть с серверным (иначе ошибка гидратации).
export function useParagraph(id: string): ParagraphState {
  const [state, setState] = useState<ParagraphState>({ status: "loading" });

  useEffect(() => {
    if (isDemoId(id)) {
      setState({ status: "ready", paragraph: getDemoParagraph(id) });
      return;
    }
    const stored = readParagraph(id);
    setState(stored ? { status: "ready", paragraph: stored } : { status: "missing" });
  }, [id]);

  return state;
}
