import { describe, expect, it } from "vitest";
import { buildMusicPrompt, DEFAULT_MUSIC_MODEL, MUSIC_PREFIX, musicCostUsd, musicSeconds, musicSpec } from "@/lib/ai/music";
import { estimateCostUsd, sceneMusicCostUsd } from "@/lib/ai/estimate";

describe("música da cena", () => {
  it("prompt instrumental (sem voz, sem letra) primeiro, com o clima da intensidade e o lugar", () => {
    const p = buildMusicPrompt({ intensity: "intensa", place: "Paraty, RJ, verão de 2026" });
    expect(p.startsWith(MUSIC_PREFIX)).toBe(true);
    expect(p).toMatch(/no vocals/);
    expect(p).toMatch(/no lyrics/);
    expect(p).toMatch(/never aggressive/);
    expect(p).toContain("Paraty");
    expect(buildMusicPrompt({ intensity: "leve" })).toMatch(/tender/);
  });

  it("respeita o limite de prompt do modelo, sem perder a regra de instrumental", () => {
    const p = buildMusicPrompt({ intensity: "media", place: "x ".repeat(2000), limit: 450 });
    expect(p.length).toBeLessThanOrEqual(450);
    expect(p.startsWith(MUSIC_PREFIX)).toBe(true);
  });

  it("duração: a cena + 10 s, no máximo a pedida, mínimo 30 s, dentro do modelo", () => {
    expect(musicSeconds(DEFAULT_MUSIC_MODEL, 90)).toBe(90);
    expect(musicSeconds(DEFAULT_MUSIC_MODEL, 90, 40)).toBe(50);
    expect(musicSeconds(DEFAULT_MUSIC_MODEL, 90, 300)).toBe(90);
    expect(musicSeconds(DEFAULT_MUSIC_MODEL, 90, 5)).toBe(30);
    expect(musicSeconds("elevenlabs-sound-effects-v2", 90)).toBe(22);
  });

  it("custo por modelo", () => {
    expect(musicCostUsd(90, "sonilo-v1-1-music")).toBeCloseTo(0.25875, 5);
    expect(musicCostUsd(90, "elevenlabs-music")).toBeCloseTo(1.38, 5);
    expect(musicCostUsd(22, "elevenlabs-sound-effects-v2")).toBeCloseTo(0.0506, 4);
    expect(musicCostUsd(60, "stable-audio-25")).toBe(0.19);
    expect(musicSpec("desconhecido")).toBe(musicSpec(DEFAULT_MUSIC_MODEL));
  });

  it("entra na estimativa só com ambiente e intensidade com cena íntima", () => {
    expect(sceneMusicCostUsd({ intensity: "media", ambient: true })).toBeCloseTo(0.25875, 5);
    expect(sceneMusicCostUsd({ intensity: "media", ambient: false })).toBe(0);
    expect(sceneMusicCostUsd({ intensity: "outra", ambient: true })).toBe(0);
    const base = { minutes: 10, images: false, narration: false, intensity: "intensa" };
    const withAmbient = estimateCostUsd({ ...base, ambient: true, ambientSeconds: 20 });
    const without = estimateCostUsd({ ...base, ambient: false });
    // ambiente por trecho no pior caso (análise 0,008 + 5 × 0,046) + música (0,259) + análise da cena (0,008, também quando só há ambiente)
    expect(withAmbient - without).toBeCloseTo(0.008 + 5 * 0.046 + 0.25875 + 0.008, 4);
  });
});
