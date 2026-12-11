import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  autoCoverStyle,
  fallbackCoverConcept,
  normalizeCoverStyle,
  resolveCoverStyle,
  SENSUAL_COVER_SHARE,
} from "@/lib/ai/cover-style";
import { buildCoverPrompt, COVER_NEGATIVE_PROMPT, COVER_SENSUAL_NEGATIVE_PROMPT, coverNegativePrompt } from "@/lib/venice/cover-prompt";
import { coverConceptRule } from "@/lib/ai/prompts";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { PLEASURE_EXPRESSION } from "@/lib/ai/style-terms";

const ids = Array.from({ length: 2000 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
const EXPLICIT = /nipple|genital|nude|naked|nudity|sex\b|sexual|intercourse|penetrat|fluid|cum\b|erect|breast|orgasm/i;

describe("estilo da capa em auto", () => {
  it("é determinístico por história", () => {
    for (const id of ids.slice(0, 50)) expect(autoCoverStyle(id, "media")).toBe(autoCoverStyle(id, "media"));
  });
  it("~35% das médias e intensas são sensuais; as demais seguem o tipo de sempre", () => {
    for (const intensity of ["media", "intensa"]) {
      const share = ids.filter((id) => autoCoverStyle(id, intensity) === "sensual").length / ids.length;
      expect(SENSUAL_COVER_SHARE).toBe(0.35);
      expect(share).toBeGreaterThan(0.3);
      expect(share).toBeLessThan(0.4);
    }
  });
  it("nunca sensual em leve", () => {
    expect(ids.every((id) => autoCoverStyle(id, "leve") === "romantic")).toBe(true);
    expect(ids.every((id) => resolveCoverStyle("auto", id, "leve") === "romantic")).toBe(true);
  });
});

describe("escolha explícita", () => {
  it("prevalece sobre o auto (inclusive sensual numa leve)", () => {
    for (const id of ids.slice(0, 200)) {
      expect(resolveCoverStyle("sensual", id, "leve")).toBe("sensual");
      expect(resolveCoverStyle("sensual", id, "intensa")).toBe("sensual");
      expect(resolveCoverStyle("romantic", id, "intensa")).toBe("romantic");
    }
  });
  it("valor desconhecido/ausente vira auto; o banco antigo (nulo) é romantic", () => {
    expect(resolveCoverStyle(undefined, ids[0], "media")).toBe(autoCoverStyle(ids[0], "media"));
    expect(resolveCoverStyle("xyz", ids[0], "media")).toBe(autoCoverStyle(ids[0], "media"));
    expect(normalizeCoverStyle(null)).toBe("romantic");
    expect(normalizeCoverStyle("sensual")).toBe("sensual");
  });
  it("o formulário aceita auto|sensual|romantic (vazio = auto) e recusa o resto", () => {
    const base = { theme: "Um tema com mais de dez caracteres", minutes: "10", intensity: "media" };
    expect(startGenerationSchema.safeParse(base).data?.cover_style).toBe("auto");
    expect(startGenerationSchema.safeParse({ ...base, cover_style: "" }).data?.cover_style).toBe("auto");
    expect(startGenerationSchema.safeParse({ ...base, cover_style: "sensual" }).data?.cover_style).toBe("sensual");
    expect(startGenerationSchema.safeParse({ ...base, cover_style: "nu" }).success).toBe(false);
  });
});

describe("prompt da capa sensual", () => {
  const base = { title: "Noites em Lisboa", brief: "The couple by a window at sunset, linen curtains, the sea behind", tags: ["romance"], palette: "terracotta, sea blue, gold" };
  const sensual = buildCoverPrompt({ ...base, style: "sensual", intensity: "media" });

  it("mantém gouache, paleta, 3:4, espaço de título, adultos 21+ e a expressão de desejo/prazer sutil", () => {
    expect(sensual).toMatch(/Gouache illustration/);
    expect(sensual).toMatch(/terracotta/);
    expect(sensual).toMatch(/3:4/);
    expect(sensual).toMatch(/title can later be placed/);
    expect(sensual).toMatch(/over 21/);
    expect(sensual).toContain(PLEASURE_EXPRESSION);
    expect(sensual).toMatch(/No text anywhere in the image/);
    expect(sensual).toMatch(/open over a bare male chest/);
    expect(sensual).toMatch(/correct hands/);
  });
  it("não leva nenhum termo explícito (só roupa, pose e luz)", () => {
    expect(sensual).not.toMatch(EXPLICIT);
  });
  it("o briefing e o título crus são sanitizados", () => {
    const p = buildCoverPrompt({ ...base, title: "Girl fuck story", brief: "a girl, a cock, anal, porn, close-up of the window", style: "sensual" });
    expect(p).not.toMatch(/\b(fuck|cock|anal|porn|close-up)\b/i);
    expect(p).not.toMatch(/\bgirl\b/i);
    const r = buildCoverPrompt({ ...base, brief: "she fucks him", style: "romantic" });
    expect(r).not.toMatch(/fuck/i);
  });
  it("negativo: sem nudez explícita, mamilos, genitais, ato, fluidos, menores, membros extras e texto", () => {
    const n = coverNegativePrompt("sensual");
    expect(n).toBe(COVER_SENSUAL_NEGATIVE_PROMPT);
    for (const term of ["frontal nudity", "nipples", "genitals", "explicit sex act", "fluids", "children", "minors", "extra limbs", "text", "watermark"]) expect(n).toContain(term);
    expect(n).toContain(COVER_NEGATIVE_PROMPT);
    expect(coverNegativePrompt("romantic")).toBe(COVER_NEGATIVE_PROMPT);
    expect(coverNegativePrompt(null)).toBe(COVER_NEGATIVE_PROMPT);
  });
  it("época: figurino de época coerente, nada moderno", () => {
    const p = buildCoverPrompt({ ...base, style: "sensual", era: "eighteenth" });
    expect(p).toMatch(/18th century/);
    expect(p).toMatch(/no modern objects/);
    expect(p).toMatch(/Period-true semi-undress: a loose linen shirt open at the chest/);
    expect(buildCoverPrompt({ ...base, style: "sensual", era: "contemporary" })).not.toMatch(/Period-true/);
  });
  it("leve (escolhida de propósito): mais contida; ménage: duas ou três pessoas", () => {
    const leve = buildCoverPrompt({ ...base, style: "sensual", intensity: "leve" });
    expect(leve).toMatch(/Restrained and elegant/);
    expect(leve).not.toMatch(/bare male chest/);
    expect(sensual).not.toMatch(/Restrained and elegant/);
    expect(buildCoverPrompt({ ...base, style: "sensual", menage: true })).toMatch(/Two or three adults/);
    expect(sensual).toMatch(/A couple of adults/);
  });
  it("romantic continua a capa de sempre (sem o bloco sensual)", () => {
    const p = buildCoverPrompt({ ...base });
    expect(p).toMatch(/Do NOT default to a couple embracing/);
    expect(p).not.toMatch(/Sensual romance cover/);
    expect(buildCoverPrompt({ ...base, style: "romantic" })).toBe(p);
  });
  it("a bíblia recebe a regra sensual (adultos, sem nudez frontal) ou a de sempre", () => {
    expect(coverConceptRule("x", "sensual")).toMatch(/SENSUAL SUGESTIVA[\s\S]*nunca nudez frontal/);
    expect(coverConceptRule("x")).toMatch(/Tipo de composição da capa \(sorteado/);
  });
  it("conceito de reserva (sem briefing ou ao trocar o estilo)", () => {
    expect(fallbackCoverConcept("sensual", { setting: "Rome", romanticHint: "a key" })).toMatch(/two lead characters.*Rome/);
    expect(fallbackCoverConcept("sensual", { setting: "Rome", romanticHint: "a key", menage: true })).toMatch(/three lead characters/);
    expect(fallbackCoverConcept("romantic", { setting: "Rome", romanticHint: "a key" })).toBe("a key, in Rome");
  });
});

describe("reserva Qwen usa o MESMO prompt e negativo", () => {
  const once = vi.fn();
  beforeEach(() => {
    once.mockReset();
    vi.resetModules();
    vi.doMock("@/lib/venice/client", () => ({
      generateImageOnce: once,
      veniceModels: { sceneImage: () => "seedream-v5-5", imageFallback: () => "qwen-image-3-pro" },
    }));
  });
  afterEach(() => vi.doUnmock("@/lib/venice/client"));

  it("Seedream borrado: o Qwen recebe o mesmo prompt e o mesmo negativo sensual", async () => {
    const { VeniceBlurredError } = await import("@/lib/venice/errors");
    once.mockRejectedValueOnce(new VeniceBlurredError(undefined, 1)).mockResolvedValueOnce({ images: [{ base64: "AAAA", mime: "image/webp" }], billed: 1, model: "qwen-image-3-pro" });
    const { generateSceneImage } = await import("@/lib/ai/scene-image");
    const prompt = buildCoverPrompt({ title: "T", brief: "b", tags: [], style: "sensual" });
    const out = await generateSceneImage(prompt, { aspect: "3:4", model: "seedream-v5-5", negative: COVER_SENSUAL_NEGATIVE_PROMPT });
    expect(out).toMatchObject({ model: "qwen-image-3-pro", fallback: true });
    expect(once).toHaveBeenCalledTimes(2);
    expect(once.mock.calls[0][0]).toBe(prompt);
    expect(once.mock.calls[1][0]).toBe(prompt);
    expect(once.mock.calls[1][1]).toMatchObject({ aspect: "3:4", negative: COVER_SENSUAL_NEGATIVE_PROMPT, safeMode: false });
    expect(once.mock.calls[0][1].negative).toBe(once.mock.calls[1][1].negative);
  });
});
