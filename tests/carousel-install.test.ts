import { describe, expect, it } from "vitest";
import { isDrag, stepIndex, swipeDirection } from "@/components/carousel-logic";
import { detectPlatform, isInstallRoute, isSnoozed, shouldShowInstall, snoozeUntil } from "@/components/install-logic";

describe("swipeDirection", () => {
  it("esquerda avança, direita volta", () => {
    expect(swipeDirection(-80, 5, 375)).toBe("next");
    expect(swipeDirection(80, -5, 375)).toBe("prev");
  });
  it("movimento curto não troca", () => {
    expect(swipeDirection(-20, 0, 375)).toBe("none");
  });
  it("gesto mais vertical que horizontal é scroll", () => {
    expect(swipeDirection(-60, 90, 375)).toBe("none");
  });
  it("limiar proporcional em telas estreitas", () => {
    expect(swipeDirection(-35, 0, 200)).toBe("next");
  });
});

describe("isDrag / stepIndex", () => {
  it("clique parado não é arrasto", () => {
    expect(isDrag(2, 3)).toBe(false);
    expect(isDrag(15, 0)).toBe(true);
  });
  it("laço nas pontas", () => {
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const IOS_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1";

describe("detectPlatform", () => {
  it("evento tem prioridade", () => {
    expect(detectPlatform({ userAgent: "Chrome", hasPromptEvent: true })).toBe("prompt");
  });
  it("Safari no iPhone e iPadOS", () => {
    expect(detectPlatform({ userAgent: IOS, hasPromptEvent: false })).toBe("ios");
    expect(detectPlatform({ userAgent: "Macintosh Safari", platform: "MacIntel", maxTouchPoints: 5, hasPromptEvent: false })).toBe("ios");
  });
  it("Chrome no iOS, desktop e Firefox não mostram", () => {
    expect(detectPlatform({ userAgent: IOS_CHROME, hasPromptEvent: false })).toBe("none");
    expect(detectPlatform({ userAgent: "Macintosh Safari", platform: "MacIntel", maxTouchPoints: 0, hasPromptEvent: false })).toBe("none");
    expect(detectPlatform({ userAgent: "Firefox/120", hasPromptEvent: false })).toBe("none");
  });
});

describe("shouldShowInstall", () => {
  const now = Date.UTC(2026, 11, 4);
  const base = { pathname: "/descobrir", platform: "prompt" as const, standalone: false, installed: false, snoozedRaw: null, now };
  it("mostra no caso feliz", () => expect(shouldShowInstall(base)).toBe(true));
  it("não mostra instalado, standalone ou sem suporte", () => {
    expect(shouldShowInstall({ ...base, standalone: true })).toBe(false);
    expect(shouldShowInstall({ ...base, installed: true })).toBe(false);
    expect(shouldShowInstall({ ...base, platform: "none" })).toBe(false);
  });
  it("não mostra em admin, leitura e história", () => {
    for (const p of ["/admin", "/admin/historias", "/ler/x", "/historia/x"]) expect(isInstallRoute(p)).toBe(false);
    expect(isInstallRoute("/biblioteca")).toBe(true);
    expect(isInstallRoute("/administracao")).toBe(true);
  });
  it("adia por 14 dias", () => {
    const until = snoozeUntil(now);
    expect(until - now).toBe(14 * 86400000);
    expect(isSnoozed(String(until), now + 13 * 86400000)).toBe(true);
    expect(isSnoozed(String(until), now + 15 * 86400000)).toBe(false);
    expect(isSnoozed("lixo", now)).toBe(false);
    expect(shouldShowInstall({ ...base, snoozedRaw: String(until) })).toBe(false);
  });
});
