import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALL_VOICE_IDS,
  autoCastVoicesFor,
  defaultNarratorVoice,
  ELEVENLABS_TTS_MODEL,
  ELEVENLABS_VOICES,
  GEMINI_TTS_MODEL,
  GEMINI_VOICES,
  isMultiVoiceModel,
  isSelectableTtsModel,
  isVoiceFor,
  modelRefusesExplicit,
  SELECTABLE_TTS_MODELS,
  suggestVoice,
  ttsFamily,
  ttsLanguageFor,
  ttsModelLabel,
  voiceIdSchemaFor,
  voiceLabel,
  voicesFor,
  VOICE_SAMPLE_MAX_CHARS,
} from "@/lib/ai/voices";
import { ttsCostUsd, ttsPricePerMillionUsd, ttsRequestsCostUsd, TTS_PRICES } from "@/lib/ai/estimate";
import { voiceModelGroups } from "@/lib/ai/voice-catalog";
import { buildNarrationPlan, pauseMarker, pauseStyleFor, ttsInputFor } from "@/lib/ai/narration";
import { ttsRefusalMessage, narrationErrorMessage } from "@/lib/ai/tts-batch";
import { VeniceError } from "@/lib/venice/errors";
import type { EffectSegment } from "@/lib/ai/intimate";

const XAI = "tts-xai-v1";
const MINIMAX = "tts-minimax-speech-02-hd";
const EL = ELEVENLABS_TTS_MODEL;
const GE = GEMINI_TTS_MODEL;

describe("modelos novos: ElevenLabs e Gemini", () => {
  it("reconhece os modelos e as vozes de cada um (21 e 30, ids únicos)", () => {
    expect(ttsFamily(EL)).toBe("elevenlabs");
    expect(ttsFamily(GE)).toBe("gemini");
    expect(isMultiVoiceModel(EL)).toBe(true);
    expect(isMultiVoiceModel(GE)).toBe(true);
    expect(ELEVENLABS_VOICES).toHaveLength(21);
    expect(GEMINI_VOICES).toHaveLength(30);
    expect(new Set(ALL_VOICE_IDS).size).toBe(ALL_VOICE_IDS.length);
    expect(voicesFor(EL)).toBe(ELEVENLABS_VOICES);
  });

  it("a voz vale só no modelo dela (par modelo + voz), com a caixa exata", () => {
    expect(isVoiceFor(EL, "Alice")).toBe(true);
    expect(isVoiceFor(EL, "alice")).toBe(false);
    expect(isVoiceFor(EL, "Kore")).toBe(false);
    expect(isVoiceFor(GE, "Kore")).toBe(true);
    expect(isVoiceFor(GE, "Alice")).toBe(false);
    expect(isVoiceFor(XAI, "Alice")).toBe(false);
    expect(isVoiceFor(MINIMAX, "Kore")).toBe(false);
    expect(voiceIdSchemaFor(GE).safeParse("Zubenelgenubi").success).toBe(true);
    expect(voiceIdSchemaFor(GE).safeParse("ara").success).toBe(false);
  });

  it("rótulos pt-BR honestos: gênero do fornecedor, neutra só onde ele diz", () => {
    for (const v of [...ELEVENLABS_VOICES, ...GEMINI_VOICES]) {
      expect(v.label).toMatch(/^[A-Za-z]+ — (feminina|masculina|neutra)$/);
      expect(v.label.includes("feminina")).toBe(v.gender === "f");
      expect(v.label.includes("masculina")).toBe(v.gender === "m");
    }
    expect(ELEVENLABS_VOICES.filter((v) => v.gender === "neutral").map((v) => v.id)).toEqual(["River"]);
    expect(GEMINI_VOICES.filter((v) => v.gender === "f")).toHaveLength(14);
    expect(GEMINI_VOICES.filter((v) => v.gender === "m")).toHaveLength(16);
    expect(voiceLabel("Kore")).toBe("Kore — feminina");
    expect(voiceLabel("Alice")).toBe("Alice — feminina");
  });

  it("padrões de narrador e fora da escolha automática de elenco", () => {
    expect(defaultNarratorVoice(EL)).toBe("Alice");
    expect(defaultNarratorVoice(GE)).toBe("Kore");
    expect(autoCastVoicesFor(EL)).toEqual([]);
    expect(autoCastVoicesFor(GE)).toEqual([]);
    // Sem vozes "boas", a sugestão ainda devolve uma voz válida do modelo.
    const pick = suggestVoice({ name: "Camila", age: 30, gender: "f" }, new Set(), GE);
    expect(isVoiceFor(GE, pick)).toBe(true);
    expect(GEMINI_VOICES.find((v) => v.id === pick)?.gender).toBe("f");
  });

  it("modelos selecionáveis: xAI, ElevenLabs, Gemini e MiniMax", () => {
    expect(SELECTABLE_TTS_MODELS.map((m) => m.label)).toEqual(["xAI", "ElevenLabs", "Gemini", "MiniMax"]);
    expect(isSelectableTtsModel(GE)).toBe(true);
    expect(isSelectableTtsModel("tts-kokoro")).toBe(false);
    expect(isSelectableTtsModel(null)).toBe(false);
    expect(ttsModelLabel(EL)).toBe("ElevenLabs");
    expect(ttsModelLabel("tts-kokoro")).toBe("tts-kokoro");
    expect(modelRefusesExplicit(EL)).toBe(true);
    expect(modelRefusesExplicit(GE)).toBe(true);
    expect(modelRefusesExplicit(XAI)).toBe(false);
    expect(modelRefusesExplicit(MINIMAX)).toBe(false);
  });

  it("idioma do pedido: ElevenLabs só código curto, Gemini BCP-47", () => {
    expect(ttsLanguageFor(EL, "pt", "pt-BR")).toBe("pt");
    expect(ttsLanguageFor(EL, "pt", "en")).toBe("en");
    expect(ttsLanguageFor(EL, "pt", undefined)).toBe("pt");
    expect(ttsLanguageFor(GE, "pt", "pt-BR")).toBe("pt-BR");
    expect(ttsLanguageFor(GE, "pt", undefined)).toBe("pt-BR");
    expect(ttsLanguageFor(XAI, "pt", "pt-BR")).toBe("pt-BR");
  });

  it("preço lido da mesma tabela e custo da narração inteira por modelo", () => {
    expect(TTS_PRICES[GE]).toBe(187.5);
    expect(ttsPricePerMillionUsd(EL)).toBe(62.5);
    expect(ttsCostUsd(1_000_000, GE)).toBe(187.5);
    expect(ttsCostUsd(100_000, EL)).toBeCloseTo(6.25, 10);
    expect(ttsRequestsCostUsd([{ text: "a".repeat(400) }], GE)).toBeCloseTo(0.075, 10);
  });

  it("lista unificada: 4 grupos com preço, custo estimado igual para todas as vozes e aviso de recusa", () => {
    const groups = voiceModelGroups(() => 50_000);
    expect(groups.map((g) => g.label)).toEqual(["xAI", "ElevenLabs", "Gemini", "MiniMax"]);
    const by = Object.fromEntries(groups.map((g) => [g.family, g]));
    expect(by.xai.estimatedCostUsd).toBeCloseTo(0.9375, 10);
    expect(by.elevenlabs.estimatedCostUsd).toBeCloseTo(3.125, 10);
    expect(by.gemini.estimatedCostUsd).toBeCloseTo(9.375, 10);
    expect(by.gemini.pricePerMillionUsd).toBe(187.5);
    expect(by.xai.voices).toHaveLength(26);
    expect(by.elevenlabs.voices).toHaveLength(21);
    expect(by.gemini.voices).toHaveLength(30);
    expect(by.xai.refusesExplicit).toBe(false);
    expect(by.gemini.refusesExplicit).toBe(true);
  });

  it("o teto do trecho de teste é 400 caracteres", () => {
    expect(VOICE_SAMPLE_MAX_CHARS).toBe(400);
  });

  it("banco: is_known_voice e o check de narrator_tts_model espelham o catálogo", () => {
    const sql = readFileSync("supabase/migrations/20270109000000_tts_models_per_story.sql", "utf8");
    const check = sql.slice(sql.indexOf("narrator_tts_model in ("), sql.indexOf(")\n  );"));
    const models = [...check.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(models.sort()).toEqual(SELECTABLE_TTS_MODELS.map((m) => m.model).sort());
  });
});

describe("marcadores de efeito nunca chegam crus a ElevenLabs/Gemini", () => {
  const dirty = "Ela subiu. [pause] Ele sorriu [long-pause] e <whisper>chegou perto</whisper>. <soft>Vem.</soft> [moan] [breath] <#0.4#> Fim.";

  it("ElevenLabs: tudo sai, sem rastro", () => {
    const out = ttsInputFor(dirty, EL);
    expect(out).not.toMatch(/[\[\]<>#]/);
    expect(out).toBe("Ela subiu. Ele sorriu e chegou perto. Vem. Fim.");
  });

  it("Gemini: só [long pause] fica (convertido de [long-pause]); nunca no começo/fim nem repetido", () => {
    const out = ttsInputFor(dirty, GE);
    expect(out).toBe("Ela subiu. Ele sorriu [long pause] e chegou perto. Vem. Fim.");
    expect(ttsInputFor("[long-pause] Oi. [long-pause] [long-pause] Tchau. [long pause]", GE)).toBe("Oi. [long pause] Tchau.");
  });

  it("xAI e MiniMax não mudam", () => {
    expect(ttsInputFor(dirty, XAI)).toBe(dirty);
    expect(ttsInputFor(dirty, MINIMAX)).toBe(dirty);
  });

  const segs: EffectSegment[] = [
    { id: 0, speaker: null, kind: "narration", text: "Primeiro parágrafo.", breakAfter: "paragraph", paragraph: 0 },
    { id: 1, speaker: null, kind: "narration", text: "Segundo parágrafo.", breakAfter: "scene", paragraph: 1 },
    { id: 2, speaker: null, kind: "narration", text: "Terceiro parágrafo.", breakAfter: "paragraph", paragraph: 2 },
  ];
  const plan = (model: string) =>
    buildNarrationPlan(segs, { maxChars: 4000, narratorVoice: "x", voices: new Map(), pauses: pauseStyleFor(model), gaps: "markers" }).map((r) => ttsInputFor(r.text, model));

  it("plano do Gemini marca só a troca de cena com [long pause]; o do ElevenLabs não leva marcador", () => {
    expect(pauseMarker(1.2, "gemini")).toBe("[long pause]");
    expect(pauseMarker(0.5, "gemini")).toBe("");
    expect(pauseMarker(1.2, "elevenlabs")).toBe("");
    expect(plan(GE).join(" ")).toBe("Primeiro parágrafo. Segundo parágrafo. [long pause] Terceiro parágrafo.");
    const el = plan(EL).join(" ");
    expect(el).toBe("Primeiro parágrafo. Segundo parágrafo. Terceiro parágrafo.");
  });
});

describe("recusa de conteúdo explícito (ElevenLabs HTTP 500, Gemini HTTP 400)", () => {
  it("explica a recusa só nesses modelos e nesses erros", () => {
    expect(ttsRefusalMessage(new VeniceError("x", 500), EL)).toMatch(/ElevenLabs recusou.*xAI/);
    expect(ttsRefusalMessage(new VeniceError("O modelo de voz recusou o texto pela política de conteúdo do fornecedor.", 400, undefined, '{"error":"rejected due to content policy violations"}'), GE)).toMatch(/Gemini recusou/);
    expect(ttsRefusalMessage(new VeniceError("x", 500), XAI)).toBeNull();
    expect(ttsRefusalMessage(new VeniceError("voz inválida", 400, undefined, "voice"), GE)).toBeNull();
    expect(ttsRefusalMessage(new Error("x"), GE)).toBeNull();
    expect(narrationErrorMessage(new VeniceError("x", 500), EL)).toMatch(/recusou este trecho/);
    expect(narrationErrorMessage(new VeniceError("Falha na rede.", 500), XAI)).not.toMatch(/recusou/);
  });
});
