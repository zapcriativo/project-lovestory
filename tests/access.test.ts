import { describe, expect, it } from "vitest";
import {
  fullPositionToSample,
  isFreeWindowActive,
  isLocked,
  isReleased,
  samplePositionToFull,
  storyAccess,
  type AccessInput,
} from "@/lib/access";
import { isAdult } from "@/lib/age";

// Espelho de public.story_access (o banco decide; os testes pgTAP cobrem o RLS).
const now = new Date("2026-12-02T12:00:00Z");
const past = "2026-11-30T22:00:00Z";
const future = "2026-12-07T22:00:00Z";
const currentWindow = { startsAt: "2026-12-01T03:00:00Z", endsAt: "2027-01-01T03:00:00Z" };
const lastWindow = { startsAt: "2026-11-01T03:00:00Z", endsAt: "2026-12-01T03:00:00Z" };
const nextWindow = { startsAt: "2027-01-01T03:00:00Z", endsAt: "2027-02-01T03:00:00Z" };

const free: AccessInput = { signedIn: true, hasPremium: false, status: "published", publishAt: past };

describe("storyAccess", () => {
  it("conta grátis lê a amostra, sem áudio", () => {
    expect(storyAccess(free, now)).toEqual({ level: "sample", reason: "free_plan", audio: false });
  });

  it("Premium (ou cancelada no período, que segue ativa) lê tudo com áudio", () => {
    expect(storyAccess({ ...free, hasPremium: true }, now)).toEqual({ level: "full", reason: "premium", audio: true });
  });

  it("assinatura expirada volta à amostra", () => {
    expect(storyAccess({ ...free, hasPremium: false }, now).level).toBe("sample");
  });

  it("grátis do mês: completo só dentro da janela", () => {
    expect(storyAccess({ ...free, freeWindow: currentWindow }, now)).toEqual({ level: "full", reason: "free_month", audio: true });
    expect(storyAccess({ ...free, freeWindow: lastWindow }, now).level).toBe("sample");
    expect(storyAccess({ ...free, freeWindow: nextWindow }, now).level).toBe("sample");
  });

  it("sempre grátis: completo com áudio para conta grátis, sem prazo", () => {
    expect(storyAccess({ ...free, alwaysFree: true }, now)).toEqual({ level: "full", reason: "always_free", audio: true });
    expect(isLocked(storyAccess({ ...free, alwaysFree: true }, now))).toBe(false);
    expect(storyAccess({ ...free, alwaysFree: false }, now)).toEqual({ level: "sample", reason: "free_plan", audio: false });
  });

  it("sempre grátis + grátis do mês: o motivo é always_free; Premium/admin mantêm o deles", () => {
    expect(storyAccess({ ...free, alwaysFree: true, freeWindow: currentWindow }, now).reason).toBe("always_free");
    expect(storyAccess({ ...free, alwaysFree: true, hasPremium: true }, now).reason).toBe("premium");
    expect(storyAccess({ ...free, alwaysFree: true, isAdmin: true }, now).reason).toBe("admin");
  });

  it("sempre grátis respeita lançamento, conta e 18+", () => {
    expect(storyAccess({ ...free, alwaysFree: true, publishAt: future }, now)).toEqual({ level: "none", reason: "not_released", audio: false });
    expect(storyAccess({ ...free, alwaysFree: true, status: "draft" }, now)).toEqual({ level: "none", reason: "not_released", audio: false });
    expect(storyAccess({ ...free, alwaysFree: true, signedIn: false }, now)).toEqual({ level: "none", reason: "signed_out", audio: false });
    expect(storyAccess({ ...free, alwaysFree: true, isAdult: false }, now)).toEqual({ level: "none", reason: "signed_out", audio: false });
  });

  it("janela tem fim exclusivo", () => {
    expect(isFreeWindowActive(currentWindow, new Date(currentWindow.startsAt))).toBe(true);
    expect(isFreeWindowActive(currentWindow, new Date(currentWindow.endsAt))).toBe(false);
    expect(isFreeWindowActive(null, now)).toBe(false);
  });

  it("história agendada ou rascunho: nada, nem para Premium", () => {
    expect(storyAccess({ ...free, publishAt: future, hasPremium: true }, now)).toEqual({ level: "none", reason: "not_released", audio: false });
    expect(storyAccess({ ...free, status: "draft", hasPremium: true }, now).level).toBe("none");
    expect(storyAccess({ ...free, publishAt: null }, now).level).toBe("none");
  });

  it("admin lê tudo, inclusive rascunho", () => {
    expect(storyAccess({ ...free, status: "draft", isAdmin: true }, now)).toEqual({ level: "full", reason: "admin", audio: true });
  });

  it("sem conta ou sem 18+: nada", () => {
    expect(storyAccess({ ...free, signedIn: false }, now).reason).toBe("signed_out");
    expect(storyAccess({ ...free, isAdult: false, hasPremium: true }, now).level).toBe("none");
  });

  it("isReleased e isLocked", () => {
    expect(isReleased({ status: "published", publishAt: past }, now)).toBe(true);
    expect(isReleased({ status: "published", publishAt: future }, now)).toBe(false);
    expect(isLocked(storyAccess(free, now))).toBe(true);
    expect(isLocked(storyAccess({ ...free, hasPremium: true }, now))).toBe(false);
  });
});

describe("posição na amostra × texto completo", () => {
  it("converte ida e volta pela proporção da amostra", () => {
    expect(samplePositionToFull(1, 0.25)).toBe(0.25);
    expect(samplePositionToFull(0.5, 0.25)).toBe(0.125);
    expect(fullPositionToSample(0.125, 0.25)).toBe(0.5);
  });
  it("progresso além da amostra fica no fim dela (preservado no banco)", () => {
    expect(fullPositionToSample(0.8, 0.25)).toBe(1);
    expect(fullPositionToSample(0.5, 0)).toBe(0);
    expect(samplePositionToFull(-1, 0.25)).toBe(0);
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
