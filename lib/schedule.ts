// Интервальные повторы: после занятия параграф возвращается через растущие
// промежутки — завтра, через 3 дня, неделю, три недели (Cepeda 2006: разнесённые
// повторы работают лучше сплошных). Забытое возвращается ближе, а не по графику.
// Чистые функции без базы и часов — их проще проверять и менять.
import { pluralizeRu } from "./pluralize";

export const LADDER_DAYS = [1, 3, 7, 21, 45] as const;
const LAST_STAGE = LADDER_DAYS.length - 1;

export const GOOD_RATIO = 0.8;
export const WEAK_RATIO = 0.5;

export type Schedule = { stage: number; dueOn: string };

export function dateInMoscow(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Доля удержанных идей: идея, названная только с подсказкой, засчитывается как не вспомненная. */
export function effectiveRatio(coveredCount: number, totalCount: number, hintsUsed: number): number {
  if (totalCount <= 0) return 0;
  const unaided = Math.max(0, coveredCount - Math.max(0, hintsUsed));
  return Math.min(1, unaided / totalCount);
}

export function nextSchedule(prev: Schedule | null, ratio: number, today: string): Schedule {
  // Первый пересказ: возвращаемся завтра, какой бы ни был результат.
  if (!prev) return { stage: 0, dueOn: addDays(today, LADDER_DAYS[0]) };

  const isDue = today >= prev.dueOn;
  const weak = ratio < WEAK_RATIO;
  const good = ratio >= GOOD_RATIO;

  if (weak) {
    // Забыл — на ступень назад и уже завтра, даже если повторил раньше срока.
    const stage = Math.max(prev.stage - 1, 0);
    const tomorrow = addDays(today, LADDER_DAYS[0]);
    return { stage, dueOn: tomorrow < prev.dueOn || isDue ? tomorrow : prev.dueOn };
  }
  // Повтор раньше срока (например, сразу после занятия) лестницу не двигает.
  if (!isDue) return prev;

  if (good) {
    const stage = Math.min(prev.stage + 1, LAST_STAGE);
    return { stage, dueOn: addDays(today, LADDER_DAYS[stage]) };
  }
  return { stage: prev.stage, dueOn: addDays(today, LADDER_DAYS[prev.stage]) };
}

/** Какие идеи остались непройденными после попытки. Для режима "пропущенное" (recall) — только вычеркиваем названные из прошлого списка. */
export function updateMissedIndices(
  total: number,
  coveredIndices: number[],
  mode: string | null,
  prevMissed: number[] | null,
): number[] {
  if (mode === "recall" && prevMissed) {
    return prevMissed.filter((i) => !coveredIndices.includes(i));
  }
  return Array.from({ length: total }, (_, i) => i).filter((i) => !coveredIndices.includes(i));
}

/** "завтра", "через 3 дня" — для экранов результата и параграфа. */
export function describeDue(dueOn: string, today: string): string {
  const diff = Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff <= 0) return "сегодня";
  if (diff === 1) return "завтра";
  return `через ${diff} ${pluralizeRu(diff, "день", "дня", "дней")}`;
}
