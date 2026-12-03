import { describe, expect, it } from "vitest";
import { clampFreeWindow, freeMonthClashMessage, monthWindow, monthWindowFor } from "@/lib/schedule";
import { brtInputToIso, isoToBrtInput } from "@/lib/datetime";

// Janela da "grátis do mês": mês de Brasília (UTC−3), fim exclusivo. 00:00 BRT = 03:00 UTC.
describe("monthWindow", () => {
  it("mês corrente em Brasília", () => {
    expect(monthWindow(new Date("2026-12-02T18:00:00Z"))).toEqual({
      startsAt: "2026-12-01T03:00:00.000Z",
      endsAt: "2027-01-01T03:00:00.000Z",
    });
  });

  it("1º do mês 01h UTC ainda é o mês anterior em Brasília", () => {
    expect(monthWindow(new Date("2027-01-01T01:00:00Z"))).toEqual({
      startsAt: "2026-12-01T03:00:00.000Z",
      endsAt: "2027-01-01T03:00:00.000Z",
    });
  });

  it("vira o mês à meia-noite de Brasília", () => {
    expect(monthWindow(new Date("2027-01-01T03:00:00Z")).startsAt).toBe("2027-01-01T03:00:00.000Z");
  });

  it("fevereiro", () => {
    expect(monthWindow(new Date("2027-02-14T12:00:00Z"))).toEqual({
      startsAt: "2027-02-01T03:00:00.000Z",
      endsAt: "2027-03-01T03:00:00.000Z",
    });
  });
});

describe("monthWindowFor", () => {
  it("aceita AAAA-MM", () => {
    expect(monthWindowFor("2027-01")).toEqual({ startsAt: "2027-01-01T03:00:00.000Z", endsAt: "2027-02-01T03:00:00.000Z" });
    expect(monthWindowFor("2026-12")?.endsAt).toBe("2027-01-01T03:00:00.000Z");
  });
  it("recusa formato inválido", () => {
    expect(monthWindowFor("2027-13")).toBeNull();
    expect(monthWindowFor("2027-1")).toBeNull();
    expect(monthWindowFor("")).toBeNull();
  });
});

// Bug: "Encerrar agora" fecha a grátis vigente em `agora`; marcar outra "Este mês" partia do dia 1º e
// cruzava a janela encerrada (o banco recusava e a encerrada não podia ser removida).
describe("clampFreeWindow (grátis do mês sem começar no passado)", () => {
  const now = new Date("2026-12-03T15:00:00Z");
  const ended = { startsAt: "2026-12-01T03:00:00.000Z", endsAt: "2026-12-03T14:59:00.000Z" };
  const overlaps = (a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }) =>
    a.startsAt < b.endsAt && b.startsAt < a.endsAt;

  it("mês corrente: de agora até o fim do mês, sem cruzar a janela encerrada", () => {
    const w = clampFreeWindow(monthWindow(now), now);
    expect(w).toEqual({ startsAt: "2026-12-03T15:00:00.000Z", endsAt: "2027-01-01T03:00:00.000Z" });
    expect(overlaps(monthWindow(now), ended)).toBe(true); // o comportamento antigo conflitava
    expect(overlaps(w, ended)).toBe(false);
  });

  it("\"AAAA-MM\" do mês atual vale o mesmo que \"Este mês\"", () => {
    expect(clampFreeWindow(monthWindowFor("2026-12")!, now).startsAt).toBe(now.toISOString());
  });

  it("mês futuro continua no dia 1º", () => {
    expect(clampFreeWindow(monthWindowFor("2027-01")!, now)).toEqual({
      startsAt: "2027-01-01T03:00:00.000Z",
      endsAt: "2027-02-01T03:00:00.000Z",
    });
  });

  it("período personalizado com início no passado começa agora; fim fica", () => {
    expect(clampFreeWindow({ startsAt: "2026-11-20T03:00:00.000Z", endsAt: "2026-12-10T03:00:00.000Z" }, now)).toEqual({
      startsAt: now.toISOString(),
      endsAt: "2026-12-10T03:00:00.000Z",
    });
  });
});

describe("freeMonthClashMessage", () => {
  const now = new Date("2026-12-03T15:00:00Z");
  it("vigente: diz qual, até quando e como resolver", () => {
    const msg = freeMonthClashMessage({ title: "Verão em Ubatuba", startsAt: "2026-12-01T03:00:00Z", endsAt: "2027-01-01T03:00:00Z" }, now);
    expect(msg).toContain("“Verão em Ubatuba” é a grátis do mês vigente (até 31/12)");
    expect(msg).toContain("Encerrar agora");
  });
  it("agendada: mostra o período (fim inclusivo)", () => {
    const msg = freeMonthClashMessage({ title: "Noite em Paraty", startsAt: "2027-01-01T03:00:00Z", endsAt: "2027-02-01T03:00:00Z" }, now);
    expect(msg).toContain("agendada como grátis do mês de 01/01 a 31/01");
    expect(msg).toContain("Remova essa janela");
  });
  it("sem a janela (corrida): mensagem genérica", () => {
    expect(freeMonthClashMessage(null, now)).toMatch(/^Já existe uma grátis do mês nesse período/);
  });
});

describe("datetime-local em Brasília", () => {
  it("converte ida e volta", () => {
    expect(brtInputToIso("2026-12-07T19:00")).toBe("2026-12-07T22:00:00.000Z");
    expect(isoToBrtInput("2026-12-07T22:00:00.000Z")).toBe("2026-12-07T19:00");
    expect(brtInputToIso("")).toBeNull();
  });
});
