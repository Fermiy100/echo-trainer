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
