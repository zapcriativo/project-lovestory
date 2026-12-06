import { describe, expect, it } from "vitest";
import { AMBIENT_FALLBACK, AMBIENT_PREFIX, AMBIENT_PROMPT_LIMIT, buildAmbientPrompt } from "@/lib/ai/ambient";
import { AMBIENT_MAX_SEGMENTS, ambientCostUsd, ambientPlanMaxCostUsd, estimateCostUsd } from "@/lib/ai/estimate";

describe("prompt do som ambiente", () => {
  it("usa o ambient_prompt da parte 1 quando existe", () => {
    const p = buildAmbientPrompt({ partPrompt: "cozy used bookstore, heavy rain on old windows", setting: "Paraty", synopsis: "x" });
    expect(p.startsWith(AMBIENT_PREFIX)).toBe(true);
    expect(p).toContain("heavy rain on old windows");
    expect(p).not.toContain("Paraty");
  });

  it("sem prompt da parte 1: cenário da bíblia; sem cenário: sinopse; sem nada: genérico", () => {
    expect(buildAmbientPrompt({ partPrompt: " ", setting: "Trancoso, Bahia, casa de praia" })).toContain("Trancoso, Bahia, casa de praia");
    expect(buildAmbientPrompt({ synopsis: "Dois antigos colegas presos num sebo durante a chuva." })).toContain("presos num sebo");
    expect(buildAmbientPrompt({})).toBe(`${AMBIENT_PREFIX} ${AMBIENT_FALLBACK}`);
  });

  it("a instrução (sem vozes) vem primeiro e o prompt respeita o limite do modelo", () => {
    const p = buildAmbientPrompt({ partPrompt: "waves ".repeat(200) });
    expect(p.length).toBeLessThanOrEqual(AMBIENT_PROMPT_LIMIT);
    expect(p).toMatch(/^Seamless loopable ambience, no voices/);
  });
});

describe("custo do som ambiente", () => {
  it("20 s ≈ US$ 0,046 por faixa", () => {
    expect(ambientCostUsd(20)).toBeCloseTo(0.046, 4);
    expect(ambientCostUsd(-1)).toBe(0);
  });

  it("ambiente por trecho: análise (US$ 0,008) + até 5 faixas, e entra na estimativa da geração (limite superior)", () => {
    expect(AMBIENT_MAX_SEGMENTS).toBe(5);
    expect(ambientPlanMaxCostUsd(20)).toBeCloseTo(0.008 + 5 * 0.046, 4);
    expect(ambientPlanMaxCostUsd(20, 1)).toBeCloseTo(0.008 + 0.046, 4);
    expect(ambientPlanMaxCostUsd(20, 99)).toBeCloseTo(0.238, 4); // nunca passa de 5
    // Sem cena íntima (intensidade desconhecida): só o ambiente.
    const base = { minutes: 5, images: false, narration: false, intensity: "outra" };
    expect(estimateCostUsd({ ...base, ambient: true }) - estimateCostUsd({ ...base, ambient: false })).toBeCloseTo(ambientPlanMaxCostUsd(20), 4);
  });
});
