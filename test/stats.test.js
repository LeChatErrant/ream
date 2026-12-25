import { describe, it, expect } from "vitest";
import {
  dayKey,
  addDays,
  daysBetween,
  weekStart,
  readingDay,
  formatDay,
  formatDuration,
  formatHoursShort,
  wordsThrough,
  addMonths,
  averageWindow,
  formatExact,
  mergeRow,
} from "../src/lib/stats.js";

const at = (y, m, d, hh = 12) => new Date(y, m - 1, d, hh).getTime();

describe("day keys", () => {
  it("uses the local calendar day", () => {
    expect(dayKey(at(2026, 11, 25, 23))).toBe("2026-11-25");
    expect(dayKey(at(2026, 1, 5, 0))).toBe("2026-01-05");
  });
  it("adds days across month and year ends", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("counts whole days, DST included", () => {
    expect(daysBetween("2026-10-20", "2026-11-05")).toBe(16);
    expect(daysBetween("2026-03-25", "2026-04-05")).toBe(11);
  });
  it("finds the Monday of a week", () => {
    expect(weekStart("2026-11-25")).toBe("2026-11-23"); // a Wednesday
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
    expect(weekStart("2026-11-29")).toBe("2026-11-23"); // Sunday
  });
});

describe("reading day", () => {
  it("turns at 4 AM, not midnight", () => {
    expect(readingDay(at(2026, 11, 26, 23))).toBe("2026-11-26");
    expect(readingDay(at(2026, 11, 27, 1))).toBe("2026-11-26");
    expect(readingDay(at(2026, 11, 27, 3))).toBe("2026-11-26");
    expect(readingDay(at(2026, 11, 27, 4))).toBe("2026-11-27");
  });
});

describe("durations", () => {
  it("reads as hours and minutes", () => {
    expect(formatDuration(54 * 60000)).toBe("54 min");
    expect(formatDuration((3 * 60 + 36) * 60000)).toBe("3 h 36");
    expect(formatDuration((3 * 60 + 5) * 60000)).toBe("3 h 05");
    expect(formatDuration(2 * 3600000)).toBe("2 h");
    expect(formatDuration(256.4 * 3600000)).toBe("256 h");
  });
  it("has a short chart form", () => {
    expect(formatHoursShort(0)).toBe("");
    expect(formatHoursShort(19.4 * 3600000)).toBe("19 h");
    expect(formatHoursShort(45 * 60000)).toBe("45 m");
  });
});

describe("words left", () => {
  it("counts the unread words up to a chapter", () => {
    const ch = [
      { abs: 1, words: 100, frac: 1 },
      { abs: 2, words: 200, frac: 0.5 },
      { abs: 3, words: 300, frac: 0 },
    ];
    expect(wordsThrough(ch, 0)).toBe(0);
    expect(wordsThrough(ch, 1)).toBe(100);
    expect(wordsThrough(ch, 2)).toBe(400);
    expect(wordsThrough(ch, 9)).toBe(400);
    expect(wordsThrough(ch, 2, 2)).toBe(300);
  });
});

describe("formatDay", () => {
  it("adds the year only for dates about a year off", () => {
    expect(formatDay("2026-11-16", "2026-11-26")).toBe("Nov 16");
    expect(formatDay("2026-12-21", "2027-01-12")).toBe("Dec 21");
    expect(formatDay("2025-11-16", "2027-01-12")).toBe("Nov 16, 2025");
  });
});

describe("average windows", () => {
  it("steps whole months, kept inside the month", () => {
    expect(addMonths("2026-08-31", -6)).toBe("2026-02-28");
    expect(addMonths("2026-12-03", -12)).toBe("2025-12-03");
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
  });
  it("covers whole days, ending yesterday", () => {
    expect(averageWindow("4w", "2026-01-01", "2026-12-03")).toEqual({
      from: "2026-11-05",
      to: "2026-12-02",
      n: 28,
      full: true,
      live: false,
    });
    expect(averageWindow("12w", "2026-01-01", "2026-12-03").n).toBe(84);
    expect(averageWindow("1y", "2025-01-01", "2026-12-03")).toMatchObject({
      from: "2025-12-03",
      to: "2026-12-02",
      n: 365,
      full: true,
    });
  });
  it("is clamped to the first day read when the history is shorter", () => {
    expect(averageWindow("1y", "2026-08-24", "2026-12-03")).toEqual({
      from: "2026-08-24",
      to: "2026-12-02",
      n: 101,
      full: false,
      live: false,
    });
    expect(averageWindow("all", "2026-08-24", "2026-12-03")).toMatchObject({
      from: "2026-08-24",
      n: 101,
      full: true,
    });
  });
  it("falls back to today when it's the only day there is", () => {
    expect(averageWindow("4w", "2026-12-03", "2026-12-03")).toEqual({
      from: "2026-12-03",
      to: "2026-12-03",
      n: 1,
      full: false,
      live: true,
    });
    expect(averageWindow("4w", null, "2026-12-03")).toBeNull();
  });
});

describe("exact durations (developer mode)", () => {
  it("gives h:mm:ss to the second", () => {
    expect(formatExact(0)).toBe("0:00:00");
    expect(formatExact(270_000)).toBe("0:04:30");
    expect(formatExact(6_125_400)).toBe("1:42:05");
    expect(formatExact(100 * 3600_000)).toBe("100:00:00");
  });
});

describe("mergeRow (saving a day's row)", () => {
  const hours = (h, ms) => Array.from({ length: 24 }, (_, i) => (i === h ? ms : 0));
  const row = (ms, over = {}) => ({
    id: "d|b",
    day: "d",
    bookId: "b",
    ms,
    paceMs: ms,
    words: ms / 10,
    chapters: 1,
    sessions: 1,
    best: ms,
    hours: hours(9, ms),
    log: [{ from: 1, to: 1 + ms, ms }],
    ...over,
  });

  it("writes the row as it is when nothing is stored, or nobody else wrote", () => {
    expect(mergeRow(undefined, row(500), row(0))).toEqual(row(500));
    expect(mergeRow(row(100), row(500), row(100))).toEqual(row(500));
  });
  it("adds this window's time to what another one stored meanwhile", () => {
    // Both read the row at 100; the other window stored 1000, this one timed 50 more.
    const other = row(1000);
    const mine = row(150, { log: [...row(100).log, { from: 5000, to: 5050, ms: 50 }] });
    const out = mergeRow(other, mine, row(100));
    expect(out).toMatchObject({ ms: 1050, paceMs: 1050, words: 105, chapters: 1, sessions: 1, best: 1000 });
    expect(out.hours[9]).toBe(1050);
    expect(out.log).toEqual([...other.log, { from: 5000, to: 5050, ms: 50 }]);
  });
  it("starts from nothing when this window never saw the stored row", () => {
    const out = mergeRow(
      row(1000),
      row(50, { log: [{ from: 0, to: 50, ms: 50 }] }),
      row(0, { words: 0, chapters: 0, sessions: 0, log: undefined })
    );
    expect(out).toMatchObject({ ms: 1050, chapters: 2, sessions: 2 });
    expect(out.log.map((e) => e.from)).toEqual([0, 1]);
  });
  it("keeps a row without a log or pace as it was, and caps the log", () => {
    const old = { id: "d|b", ms: 100, words: 0, chapters: 0, sessions: 1 };
    expect(mergeRow(old, { ...old, words: 5 }, old)).toEqual({ ...old, words: 5, best: 0 });
    const log = [1, 2, 3].map((from) => ({ from, to: from, ms: 1 }));
    expect(mergeRow(row(1), row(1, { log }), row(1, { log: [] }), 2).log).toHaveLength(2);
  });
  it("saves an entry whose words alone changed, and both windows' finished chapters", () => {
    const e = { from: 1, to: 101, ms: 100 };
    const f = (at) => ({ at, ch: `Chapter ${at}`, href: `${at}.xhtml` });
    const was = row(100, { log: [e], finished: [f(1)] });
    const mine = row(100, { log: [{ ...e, words: 7 }], finished: [f(1), f(9)] });
    const out = mergeRow(row(100, { log: [e], finished: [f(1), f(5)], bookFinished: 5 }), mine, was);
    expect(out.log).toEqual([{ ...e, words: 7 }]);
    expect(out.finished.map((x) => x.at)).toEqual([1, 5, 9]);
    expect(out.bookFinished).toBe(5);
  });
});
