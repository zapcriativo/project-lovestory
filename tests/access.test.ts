import { describe, expect, it } from "vitest";
import { chapterState, isLockedInLibrary, type AccessContext } from "@/lib/access";
import { isAdult } from "@/lib/age";

const now = new Date("2026-12-02T12:00:00Z");
const past = "2026-11-30T22:00:00Z";
const future = "2026-12-07T22:00:00Z";

const base: AccessContext = {
  tier: "free",
  isComplete: false,
  hasPremium: false,
  followedVia: null,
  freeSlotsUsed: 0,
  freeSlotLimit: 2,
};

describe("chapterState", () => {
  it("capítulo futuro é 'upcoming' para todos (menos admin)", () => {
    expect(chapterState({ number: 2, publish_at: future }, { ...base, hasPremium: true }, now)).toBe("upcoming");
    expect(chapterState({ number: 2, publish_at: future }, { ...base, isAdmin: true }, now)).toBe("readable");
  });

  it("capítulo 1 publicado é leitura livre, inclusive Premium", () => {
    expect(chapterState({ number: 1, publish_at: past }, { ...base, tier: "premium" }, now)).toBe("readable");
  });

  it("grátis em publicação pede vaga, e avisa quando estão cheias", () => {
    expect(chapterState({ number: 2, publish_at: past }, base, now)).toBe("needs_follow");
    expect(chapterState({ number: 2, publish_at: past }, { ...base, freeSlotsUsed: 2 }, now)).toBe("slots_full");
    expect(chapterState({ number: 2, publish_at: past }, { ...base, followedVia: "free_slot", freeSlotsUsed: 2 }, now)).toBe("readable");
  });

  it("grátis completa é aberta", () => {
    expect(chapterState({ number: 3, publish_at: past }, { ...base, isComplete: true, freeSlotsUsed: 2 }, now)).toBe("readable");
  });

  it("Premium exige assinatura", () => {
    expect(chapterState({ number: 2, publish_at: past }, { ...base, tier: "premium" }, now)).toBe("premium_locked");
    expect(chapterState({ number: 2, publish_at: past }, { ...base, tier: "premium", hasPremium: true }, now)).toBe("readable");
  });

  it("grátis seguida via Premium fica bloqueada quando a assinatura acaba", () => {
    expect(chapterState({ number: 2, publish_at: past }, { ...base, followedVia: "premium" }, now)).toBe("needs_follow");
  });
});

describe("isLockedInLibrary", () => {
  it("Premium sem assinatura fica com cadeado", () => {
    expect(isLockedInLibrary({ ...base, tier: "premium", followedVia: "premium" })).toBe(true);
    expect(isLockedInLibrary({ ...base, tier: "premium", followedVia: "premium", hasPremium: true })).toBe(false);
  });
  it("grátis com vaga ou completa fica aberta", () => {
    expect(isLockedInLibrary({ ...base, followedVia: "free_slot" })).toBe(false);
    expect(isLockedInLibrary({ ...base, isComplete: true })).toBe(false);
  });
});

describe("isAdult", () => {
  const today = new Date(2026, 11, 2);
  it("18 anos completos no dia do aniversário", () => {
    expect(isAdult("2008-12-02", today)).toBe(true);
    expect(isAdult("2008-12-03", today)).toBe(false);
  });
  it("rejeita datas inválidas", () => {
    expect(isAdult("", today)).toBe(false);
    expect(isAdult("1800-01-01", today)).toBe(false);
  });
});
