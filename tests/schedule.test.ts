import { describe, expect, it } from "vitest";
import { nextRelease, seasonSchedule } from "@/lib/schedule";
import { brtInputToIso, isoToBrtInput } from "@/lib/datetime";

// 19h em Brasília = 22h UTC.
describe("nextRelease", () => {
  it("vai para a próxima segunda 19h BRT", () => {
    // Quarta, 2 dez 2026, 15h BRT
    expect(nextRelease(new Date("2026-12-02T18:00:00Z")).toISOString()).toBe("2026-12-07T22:00:00.000Z");
  });

  it("segunda antes das 19h usa a mesma segunda", () => {
    expect(nextRelease(new Date("2026-12-07T21:59:00Z")).toISOString()).toBe("2026-12-07T22:00:00.000Z");
  });

  it("segunda exatamente às 19h pula para a semana seguinte", () => {
    expect(nextRelease(new Date("2026-12-07T22:00:00Z")).toISOString()).toBe("2026-12-14T22:00:00.000Z");
  });

  it("domingo 23h BRT (segunda 02h UTC) vai para segunda 19h", () => {
    expect(nextRelease(new Date("2026-12-07T02:00:00Z")).toISOString()).toBe("2026-12-07T22:00:00.000Z");
  });
});

describe("seasonSchedule", () => {
  it("capítulo 1 na estreia e os seguintes às segundas", () => {
    const premiere = new Date("2026-12-04T23:00:00Z"); // sexta 20h BRT
    const dates = seasonSchedule(premiere, 6).map((d) => d.toISOString());
    expect(dates).toEqual([
      "2026-12-04T23:00:00.000Z",
      "2026-12-07T22:00:00.000Z",
      "2026-12-14T22:00:00.000Z",
      "2026-12-21T22:00:00.000Z",
      "2026-12-28T22:00:00.000Z",
      "2027-01-04T22:00:00.000Z",
    ]);
  });

  it("estreia numa segunda 19h mantém intervalo semanal", () => {
    const dates = seasonSchedule(new Date("2026-12-07T22:00:00Z"), 3).map((d) => d.toISOString());
    expect(dates).toEqual(["2026-12-07T22:00:00.000Z", "2026-12-14T22:00:00.000Z", "2026-12-21T22:00:00.000Z"]);
  });
});

describe("datetime-local em Brasília", () => {
  it("converte ida e volta", () => {
    expect(brtInputToIso("2026-12-07T19:00")).toBe("2026-12-07T22:00:00.000Z");
    expect(isoToBrtInput("2026-12-07T22:00:00.000Z")).toBe("2026-12-07T19:00");
    expect(brtInputToIso("")).toBeNull();
  });
});
