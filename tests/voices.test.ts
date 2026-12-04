import { describe, expect, it } from "vitest";
import {
  ALL_VOICE_IDS,
  assignCastVoices,
  autoCastVoicesFor,
  DEFAULT_TTS_MODEL,
  defaultNarratorVoice,
  inferGender,
  isMultiVoiceModel,
  isVoiceFor,
  MINIMAX_VOICES,
  suggestVoice,
  ttsFamily,
  voiceIdSchemaFor,
  voiceLabel,
  ttsLanguageFor,
  voicesFor,
  XAI_TTS_LANGUAGE,
  XAI_VOICES,
} from "@/lib/ai/voices";
import { estimateCostUsd, ttsCostUsd, ttsRequestsCostUsd } from "@/lib/ai/estimate";

const XAI = "tts-xai-v1";
const MINIMAX = "tts-minimax-speech-02-hd";

// Mesma lista de public.is_known_voice (migration 20261208000000_voices_by_model.sql).
const DB_KNOWN_VOICES = [
  "CalmWoman", "CasualGuy", "DeepVoiceMan", "DeterminedMan", "ElegantMan", "ExuberantGirl", "FriendlyPerson",
  "ImposingManner", "InspirationalGirl", "LivelyGirl", "LovelyGirl", "PatientMan", "SweetGirl", "WiseWoman", "YoungKnight",
  "ara", "eve", "leo", "rex", "sal", "luna", "celeste", "ursa", "iris", "carina", "helios", "orion", "zenith",
  "perseus", "altair", "cosmo", "lux", "kepler", "rigel", "castor", "zagan", "sirius", "naksh", "atlas", "helix", "lumen",
];

describe("catálogo de vozes por modelo", () => {
  it("padrão é o xAI", () => {
    expect(DEFAULT_TTS_MODEL).toBe(XAI);
    expect(defaultNarratorVoice(XAI)).toBe("ara");
    expect(defaultNarratorVoice(MINIMAX)).toBe("CalmWoman");
    expect(defaultNarratorVoice("tts-kokoro")).toBe("");
  });

  it("xAI tem 26 vozes únicas, com rótulo pt-BR e gênero", () => {
    expect(XAI_VOICES).toHaveLength(26);
    expect(new Set(XAI_VOICES.map((v) => v.id)).size).toBe(26);
    for (const v of XAI_VOICES) {
      expect(v.label).toMatch(/— (feminina|masculina|neutra)/);
      expect(v.label.includes("feminina")).toBe(v.gender === "f");
      expect(v.label.includes("masculina")).toBe(v.gender === "m");
    }
    expect(XAI_VOICES.filter((v) => v.gender === "f").length).toBeGreaterThanOrEqual(5);
    expect(XAI_VOICES.filter((v) => v.gender === "m").length).toBeGreaterThanOrEqual(5);
  });

  it("MiniMax continua com as 15 vozes", () => {
    expect(MINIMAX_VOICES).toHaveLength(15);
  });

  it("união das vozes = lista do banco, sem colisão de ids entre modelos", () => {
    expect([...ALL_VOICE_IDS].sort()).toEqual([...DB_KNOWN_VOICES].sort());
    expect(new Set(ALL_VOICE_IDS).size).toBe(ALL_VOICE_IDS.length);
  });

  it("valida a voz pelo modelo em uso", () => {
    expect(ttsFamily(XAI)).toBe("xai");
    expect(ttsFamily(MINIMAX)).toBe("minimax");
    expect(isMultiVoiceModel("tts-kokoro")).toBe(false);
    expect(voicesFor("tts-kokoro")).toEqual([]);
    expect(isVoiceFor(XAI, "ara")).toBe(true);
    expect(isVoiceFor(XAI, "SweetGirl")).toBe(false);
    expect(isVoiceFor(MINIMAX, "SweetGirl")).toBe(true);
    expect(voiceIdSchemaFor(XAI).safeParse("luna").success).toBe(true);
    expect(voiceIdSchemaFor(XAI).safeParse("pf_dora").success).toBe(false);
    expect(voiceLabel("ara")).toBe("Ara — feminina, tom médio");
    expect(voiceLabel("SweetGirl")).toBe("Moça doce");
    expect(voiceLabel("nope")).toBeNull();
  });
});

describe("sugestão de voz", () => {
  it("infere o gênero pela aparência em inglês, pelo texto em português ou pelo nome", () => {
    expect(inferGender("woman, early 30s, dark wavy hair")).toBe("f");
    expect(inferGender("man, 40, grey beard")).toBe("m");
    expect(inferGender("", "Marina")).toBe("f");
    expect(inferGender("", "Paulo")).toBeNull();
  });

  it("pistas dos dois gêneros: vale a primeira (aparência vem antes da personalidade)", () => {
    // Caso real: Rafael recebeu voz neutra porque a personalidade cita "ela".
    const rafael = "Brazilian man, 37, broad shoulders Chef e dono do bistrô, sobe para checar se ela está bem";
    expect(inferGender(rafael, "Rafael Bittencourt")).toBe("m");
    expect(inferGender("Brazilian woman, 34, tall. Deseja Rafael desde o primeiro dia, ele sabe", "Helena")).toBe("f");
  });

  it("elenco automático só usa vozes boas em pt-BR; o admin ainda pode escolher as outras", () => {
    const auto = autoCastVoicesFor(XAI).map((v) => v.id);
    for (const weak of ["eve", "altair", "lumen", "sirius"]) {
      expect(auto).not.toContain(weak);
      expect(isVoiceFor(XAI, weak)).toBe(true);
    }
    expect(autoCastVoicesFor(XAI).filter((v) => v.gender === "f").length).toBeGreaterThanOrEqual(5);
    const picked = ["Ana", "Bia", "Cris", "Dani", "Eva"].map((name) => suggestVoice({ name, age: 30, visual: "woman" }, new Set(["ara"]), XAI));
    expect(picked.every((v) => auto.includes(v))).toBe(true);
    // Acabaram as boas do gênero e as neutras boas: só então usa as demais.
    const allGood = new Set(auto);
    expect(suggestVoice({ name: "Ana", age: 30, visual: "woman" }, allGood, XAI)).toBe("eve");
  });

  it("idioma do TTS: xAI sempre pt-BR, MiniMax sem idioma, Kokoro com o do .env", () => {
    expect(XAI_TTS_LANGUAGE).toBe("pt-BR");
    expect(ttsLanguageFor(XAI, "pt")).toBe("pt-BR");
    expect(ttsLanguageFor(MINIMAX, "pt")).toBeNull();
    expect(ttsLanguageFor("tts-kokoro", "pt")).toBe("pt");
    expect(ttsLanguageFor("tts-kokoro", "")).toBeNull();
  });

  it("xAI: mesmo gênero e estável", () => {
    const p = { name: "Clara", age: 32, personality: "Arquiteta contida, reservada", visual: "woman, early 30s" };
    const a = suggestVoice(p, new Set(), XAI);
    expect(XAI_VOICES.find((v) => v.id === a)?.gender).toBe("f");
    expect(suggestVoice(p, new Set(), XAI)).toBe(a);
    const m = suggestVoice({ name: "Rafael", age: 45, personality: "Executivo firme e determinado", visual: "man, 45" }, new Set(), XAI);
    expect(XAI_VOICES.find((v) => v.id === m)?.gender).toBe("m");
    expect(suggestVoice(p)).toBe(a); // modelo padrão = xAI
  });

  it("MiniMax: personalidade e idade influenciam", () => {
    expect(suggestVoice({ name: "Helena", age: 58, personality: "experiente e sábia", visual: "woman" }, new Set(), MINIMAX)).toBe("WiseWoman");
    const young = suggestVoice({ name: "Bia", age: 20, personality: "animada, brincalhona", visual: "woman" }, new Set(), MINIMAX);
    expect(["LivelyGirl", "ExuberantGirl"]).toContain(young);
  });

  it("acabaram as vozes do gênero: usa neutra", () => {
    const females = new Set(XAI_VOICES.filter((v) => v.gender === "f").map((v) => v.id));
    const v = suggestVoice({ name: "Ana", age: 30, visual: "woman" }, females, XAI);
    expect(XAI_VOICES.find((x) => x.id === v)?.gender).toBe("neutral");
  });

  it("modelo de uma voz só não sugere", () => {
    expect(() => suggestVoice({ name: "Ana", age: 30 }, new Set(), "tts-kokoro")).toThrow();
  });
});

describe("assignCastVoices", () => {
  const cast = ["Ana", "Bia", "Cris", "Dani", "Eva", "Fabi"].map((name, i) => ({ id: `c${i}`, name, age: 25 + i, personality: "", visual: "woman" }));

  it("vozes distintas e reserva a do narrador (xAI)", () => {
    const { narrator, voices } = assignCastVoices(cast, null, XAI);
    expect(narrator).toBe("ara");
    const used = [...voices.values()];
    expect(new Set(used).size).toBe(used.length);
    expect(used).not.toContain(narrator);
    expect(used.every((v) => isVoiceFor(XAI, v))).toBe(true);
  });

  it("preserva voz gravada do mesmo modelo e troca (em memória) a de outro modelo", () => {
    const { narrator, voices } = assignCastVoices(
      [
        { id: "a", name: "Ana", age: 30, voice: "luna", visual: "woman" },
        { id: "b", name: "Bia", age: 30, voice: "SweetGirl", visual: "woman" },
        { id: "c", name: "Cris", age: 30, voice: null, visual: "woman" },
      ],
      "CalmWoman",
      XAI,
    );
    expect(narrator).toBe("ara");
    expect(voices.get("a")).toBe("luna");
    expect(isVoiceFor(XAI, voices.get("b"))).toBe(true);
    expect(voices.get("c")).not.toBe("luna");
  });

  it("narrador gravado do modelo é mantido", () => {
    expect(assignCastVoices([], "luna", XAI).narrator).toBe("luna");
    expect(assignCastVoices([], "WiseWoman", MINIMAX).narrator).toBe("WiseWoman");
  });
});

describe("custo da narração", () => {
  it("xAI custa US$ 18,75 por 1M de caracteres; MiniMax US$ 125", () => {
    expect(ttsCostUsd(1_000_000, XAI)).toBe(18.75);
    expect(ttsCostUsd(1_000_000, MINIMAX)).toBe(125);
  });

  it("história de 10 min (1.500 palavras): xAI ≈ US$ 0,17, MiniMax ≈ US$ 1,16", () => {
    const without = estimateCostUsd({ minutes: 10, images: false, narration: false, ambient: false });
    const xai = estimateCostUsd({ minutes: 10, images: false, narration: true, ambient: false }, { tts: XAI });
    const minimax = estimateCostUsd({ minutes: 10, images: false, narration: true, ambient: false }, { tts: MINIMAX });
    expect(xai - without).toBeCloseTo(0.174, 2);
    expect(minimax - without).toBeCloseTo(1.16, 1);
  });

  // O job soma o TTS lote a lote (pipeline: runNarrationStep). A soma dos lotes tem de bater com a narração
  // inteira: caracteres enviados × preço do modelo, além do LLM de identificação de falantes.
  it("custo do TTS por lotes soma o custo da narração inteira", () => {
    const plan = Array.from({ length: 30 }, (_, i) => ({ voice: i % 2 ? "eve" : "leo", text: "Fala ".repeat(20 + i) }));
    const chars = plan.reduce((n, r) => n + r.text.length, 0);
    const batches = [plan.slice(0, 12), plan.slice(12, 24), plan.slice(24)];
    const perBatch = batches.reduce((sum, b) => sum + ttsRequestsCostUsd(b, XAI), 0);
    expect(perBatch).toBeCloseTo(ttsCostUsd(chars, XAI), 10);
    expect(ttsRequestsCostUsd(plan, XAI)).toBeCloseTo((chars / 1_000_000) * 18.75, 10);
    expect(ttsRequestsCostUsd([], XAI)).toBe(0);
  });
});
