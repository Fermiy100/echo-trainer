import { describe, expect, it } from "vitest";
import { addDays, dateInMoscow, effectiveRatio, nextSchedule, updateMissedIndices } from "./schedule";

const TODAY = "2026-10-20";

describe("nextSchedule", () => {
  it("первый пересказ — завтра, при любом результате", () => {
    expect(nextSchedule(null, 1, TODAY)).toEqual({ stage: 0, dueOn: "2026-10-21" });
    expect(nextSchedule(null, 0, TODAY)).toEqual({ stage: 0, dueOn: "2026-10-21" });
  });

  it("хороший результат в срок поднимает ступень: 1 → 3 → 7 → 21 → 45 дней", () => {
    let s = nextSchedule(null, 1, TODAY);
    const gaps: number[] = [];
    let day = TODAY;
    for (let i = 0; i < 5; i++) {
      day = s.dueOn;
      const next = nextSchedule(s, 0.9, day);
      gaps.push((Date.parse(next.dueOn) - Date.parse(day)) / 86_400_000);
      s = next;
    }
    expect(gaps).toEqual([3, 7, 21, 45, 45]);
  });

  it("средний результат оставляет ступень и повторяет тот же интервал", () => {
    expect(nextSchedule({ stage: 2, dueOn: TODAY }, 0.6, TODAY)).toEqual({ stage: 2, dueOn: addDays(TODAY, 7) });
  });

  it("забытое возвращается завтра и на ступень назад", () => {
    expect(nextSchedule({ stage: 3, dueOn: TODAY }, 0.2, TODAY)).toEqual({ stage: 2, dueOn: "2026-10-21" });
    expect(nextSchedule({ stage: 0, dueOn: TODAY }, 0, TODAY)).toEqual({ stage: 0, dueOn: "2026-10-21" });
  });

  it("повтор раньше срока не двигает лестницу вверх", () => {
    const prev = { stage: 1, dueOn: "2026-10-23" };
    expect(nextSchedule(prev, 1, TODAY)).toEqual(prev);
  });

  it("провал раньше срока приближает дату, но не отодвигает её", () => {
    expect(nextSchedule({ stage: 2, dueOn: "2026-10-27" }, 0.1, TODAY)).toEqual({ stage: 1, dueOn: "2026-10-21" });
    expect(nextSchedule({ stage: 0, dueOn: "2026-10-21" }, 0.1, TODAY)).toEqual({ stage: 0, dueOn: "2026-10-21" });
  });
});

describe("effectiveRatio", () => {
  it("идея с подсказкой не считается вспомненной", () => {
    expect(effectiveRatio(4, 5, 0)).toBeCloseTo(0.8);
    expect(effectiveRatio(4, 5, 2)).toBeCloseTo(0.4);
  });
  it("не уходит ниже нуля и выше единицы", () => {
    expect(effectiveRatio(1, 5, 9)).toBe(0);
    expect(effectiveRatio(5, 5, 0)).toBe(1);
    expect(effectiveRatio(0, 0, 0)).toBe(0);
  });
});

describe("updateMissedIndices", () => {
  it("обычный пересказ: всё, что не названо", () => {
    expect(updateMissedIndices(5, [0, 2], "guided", null)).toEqual([1, 3, 4]);
  });
  it("режим пропущенного: вычёркиваем названное из прошлого списка", () => {
    expect(updateMissedIndices(5, [1], "recall", [1, 3, 4])).toEqual([3, 4]);
  });
});

describe("даты", () => {
  it("addDays переходит через конец месяца", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
  });
  it("дата по Москве считается в часовом поясе Москвы", () => {
    expect(dateInMoscow(new Date("2026-10-20T22:30:00Z"))).toBe("2026-10-21");
  });
});
