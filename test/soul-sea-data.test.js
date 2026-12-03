import { describe, it, expect } from "vitest";
import data from "../src/soul-sea/shadow-slave.json";

// The latest rune sheet of an item up to a chapter, as the panel replays it.
const sheetAt = (id, ch) =>
  data.events.filter((e) => e.id === id && e.type === "runes" && e.at[0] <= ch).at(-1)?.sheet;
const value = (sh, k) => sh.f.find(([j]) => j.toLowerCase() === k.toLowerCase())?.[1];

describe("Nightmare's counters", () => {
  it("follow every count the book prints", () => {
    expect([870, 873, 922, 1123].map((c) => value(sheetAt("nightmare", c), "Nightmares required"))).toEqual([
      "112/1000",
      "209/1000",
      "333/1000",
      "734/1000",
    ]);
    expect(value(sheetAt("nightmare", 1123), "Fragments")).toBe("179/300");
  });

  it("are gone once his Ability tallies the nightmares (1367)", () => {
    const sh = sheetAt("nightmare", 1367);
    expect(value(sh, "Dormant Nightmares")).toBeUndefined();
    expect(value(sh, "Nightmares required")).toBeUndefined();
    expect(value(sh, "Rank")).toBe("Ascended");
  });

  it("the story makes him Transcendent after that sheet, so its fragment count is the old Rank's", () => {
    const fact = data.events.find(
      (e) => e.id === "nightmare" && e.type === "fact" && e.label === "Rank" && e.value === "Transcendent"
    );
    expect(fact.at[0]).toBeGreaterThan(1367);
    expect(sheetAt("nightmare", fact.at[0]).f.some(([k]) => k === "Rank")).toBe(true);
  });
});
