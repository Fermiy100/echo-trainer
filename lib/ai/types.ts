export type ExplainResult = {
  // Предохранитель от галлюцинаций: модель сама помечает нечитаемое фото вместо
  // того, чтобы придумать правдоподобный текст — код проверяет это поле и уходит
  // в честный фоллбэк, если оно true (см. lib/prompts.ts UNREADABLE_INSTRUCTION).
  unreadable?: boolean;
  subject: string | null;
  // Массив коротких абзацев вместо одной сплошной строки — интерфейс выводит их
  // с отступами между собой, читать заметно легче, чем стену текста.
  explanationBlocks: string[];
  keyTerms: string[];
  // Карточки-флешкарты по каждому термину (термин на лицевой стороне, простое
  // определение на обратной) — см. components/ui/TermCard.tsx. Опционально —
  // модель не всегда добавляет это поле, код должен переживать его отсутствие.
  // "example" — только если он реально проясняет термин (обычно математика),
  // модель сама решает, добавлять ли его для конкретного термина.
  termCards?: { term: string; definition: string; example?: string }[];
  keyPoints: string[];
  analogies: string[];
  // Заполняется только при нескольких фото: сколько страниц реально удалось
  // прочитать — если меньше pagesTotal, объяснение построено не по всем фото.
  pagesRead?: number;
  pagesTotal?: number;
};

// Для каждой НЕ названной идеи: "missing" — про неё не сказано вообще,
// "confused" — ученик сказал что-то неверное, и note коротко передаёт, что именно он сказал.
export type VerifyDetail = {
  index: number;
  status: "missing" | "confused";
  note?: string;
};

export type VerifyResult = {
  coveredIndices: number[];
  details?: VerifyDetail[];
};

export class ProviderError extends Error {
  constructor(
    public provider: string,
    message: string,
  ) {
    super(`[${provider}] ${message}`);
  }
}

export function normalizeExplainResult(value: unknown): ExplainResult {
  const item = value as Partial<ExplainResult> | null;
  const blocks = Array.isArray(item?.explanationBlocks) ? item.explanationBlocks.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  const points = Array.isArray(item?.keyPoints) ? item.keyPoints.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  const terms = Array.isArray(item?.keyTerms) ? item.keyTerms.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  const analogies = Array.isArray(item?.analogies) ? item.analogies.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  if (blocks.length === 0 || points.length === 0) throw new ProviderError("model", "Неполный ответ объяснения");
  return {
    unreadable: item?.unreadable === true,
    subject: typeof item?.subject === "string" ? item.subject.slice(0, 120) : null,
    explanationBlocks: blocks.slice(0, 12).map((v) => v.slice(0, 1200)),
    keyTerms: terms.slice(0, 20).map((v) => v.slice(0, 120)),
    termCards: Array.isArray(item?.termCards) ? item.termCards.filter((card) => card && typeof card.term === "string" && typeof card.definition === "string").slice(0, 20) : [],
    keyPoints: points.slice(0, 20).map((v) => v.slice(0, 300)),
    analogies: analogies.slice(0, 10).map((v) => v.slice(0, 500)),
    pagesRead: Number.isInteger(item?.pagesRead) ? item?.pagesRead : undefined,
    pagesTotal: Number.isInteger(item?.pagesTotal) ? item?.pagesTotal : undefined,
  };
}

export function normalizeVerifyResult(value: unknown): VerifyResult {
  const item = value as Partial<VerifyResult> | null;
  if (!Array.isArray(item?.coveredIndices)) throw new ProviderError("model", "Неполный ответ проверки");
  return {
    coveredIndices: item?.coveredIndices.filter((v): v is number => Number.isInteger(v) && v >= 0) ?? [],
    details: Array.isArray(item?.details) ? item.details : [],
  };
}
