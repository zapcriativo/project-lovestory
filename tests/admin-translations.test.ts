import { describe, expect, it } from "vitest";
import {
  buildLanguageRows,
  costLineText,
  formatUsd,
  hasTaxonomyTranslation,
  languageBadgeCodes,
  parseSortOrder,
  pickableLanguages,
  redoHint,
  savedTranslationMessage,
  shortCode,
  TAXONOMY_FIELDS,
  taxonomyValues,
  toggleCode,
} from "@/components/admin-translations";
import { ERROR_CODES, SUCCESS_CODES } from "@/lib/error-codes";
import { errorText, successText } from "@/lib/i18n/account-messages";
import { createT, type Messages } from "@/lib/i18n/translate";
import ptBR from "@/messages/pt-BR";
import en from "@/messages/en";
import es from "@/messages/es";
import fr from "@/messages/fr";

const langs = [
  { code: "pt-BR", name: "Português", native_name: "Português", enabled: true },
  { code: "en", name: "Inglês", native_name: "English", enabled: true },
  { code: "es", name: "Espanhol", native_name: "Español", enabled: true },
  { code: "fr", name: "Francês", native_name: "Français", enabled: false },
];

describe("linhas do painel Idiomas", () => {
  const rows = buildLanguageRows(
    langs,
    "pt-BR",
    [
      { language: "en", text_ready: true, narration_path: "x/en/n.mp3", outdated: true },
      { language: "es", text_ready: false, narration_path: null, outdated: true },
    ],
    { hasText: true, hasNarration: true },
  );
  it("só idiomas ativos, original marcado", () => {
    expect(rows.map((r) => r.code)).toEqual(["pt-BR", "en", "es"]);
    expect(rows[0]).toMatchObject({ original: true, hasText: true, hasNarration: true, outdated: false });
  });
  it("texto e narração por idioma; desatualizada só com texto pronto", () => {
    expect(rows[1]).toMatchObject({ hasText: true, hasNarration: true, outdated: true });
    expect(rows[2]).toMatchObject({ hasText: false, hasNarration: false, outdated: false });
  });
  it("original sempre aparece, mesmo fora da lista", () => {
    expect(buildLanguageRows([], "pt-BR", [], { hasText: false, hasNarration: false })[0]).toMatchObject({ code: "pt-BR", original: true });
  });
  it("botões: texto oferece todos menos o original; narração só quem tem texto", () => {
    expect(pickableLanguages("text", rows).map((r) => r.code)).toEqual(["en", "es"]);
    expect(pickableLanguages("narration", rows).map((r) => r.code)).toEqual(["en"]);
  });
  it("avisa quando vai refazer", () => {
    expect(redoHint("text", rows[1])).toMatch(/refeito/);
    expect(redoHint("text", rows[2])).toBeNull();
    expect(redoHint("narration", rows[1])).toMatch(/refeita/);
  });
});

describe("helpers de seleção e rótulos", () => {
  it("toggleCode não repete e mantém a ordem", () => {
    expect(toggleCode(["en"], "es", true)).toEqual(["en", "es"]);
    expect(toggleCode(["en", "es"], "en", true)).toEqual(["es", "en"]);
    expect(toggleCode(["en", "es"], "en", false)).toEqual(["es"]);
  });
  it("custo em dólar no formato pt-BR", () => {
    expect(formatUsd(0.5)).toBe("US$ 0,50");
    expect(formatUsd(0.05)).toBe("US$ 0,05");
    expect(formatUsd(0.0123)).toBe("US$ 0,012");
  });
  it("linha de custo por idioma", () => {
    expect(costLineText({ name: "English", textUsd: 0.05, narrationUsd: 0.2, totalUsd: 0.25 })).toBe("English: ~US$ 0,25 (texto ~US$ 0,05 + narração ~US$ 0,20)");
    expect(costLineText({ name: "Español", textUsd: 0.05, narrationUsd: 0, totalUsd: 0.05 })).toBe("Español: ~US$ 0,05");
  });
  it("selos da lista: original primeiro, sem repetir", () => {
    expect(languageBadgeCodes("pt-BR", ["en", "pt-BR", "es"])).toEqual(["pt-BR", "en", "es"]);
    expect(shortCode("pt-BR")).toBe("PT");
  });
  it("mensagem depois de salvar a tradução", () => {
    expect(savedTranslationMessage({ words: 1200, paragraphs: 1, sample: "um dois três" })).toContain("3 palavras");
    expect(savedTranslationMessage({ words: 1200, paragraphs: 1, sample: "" })).toContain("0 palavras");
  });
  it("ordem digitada em Configurações", () => {
    expect(parseSortOrder("")).toBeNull();
    expect(parseSortOrder(" 40 ")).toBe(40);
    expect(parseSortOrder("abc")).toBeNull();
  });
});

describe("taxonomia", () => {
  it("campos por tipo seguem o contrato do back-end", () => {
    expect(TAXONOMY_FIELDS.category.map((f) => f.key)).toEqual(["name", "description", "cover_alt"]);
    expect(TAXONOMY_FIELDS.series.map((f) => f.key)).toEqual(["title", "synopsis", "cover_alt"]);
    expect(TAXONOMY_FIELDS.character.map((f) => f.key)).toEqual(["name", "bio", "avatar_alt"]);
    expect(TAXONOMY_FIELDS.tag.map((f) => f.key)).toEqual(["name"]);
  });
  it("valores e existência da tradução", () => {
    expect(taxonomyValues("tag", { name: "Romance", updated_at: "x" })).toEqual({ name: "Romance" });
    expect(taxonomyValues("category", null)).toEqual({ name: "", description: "", cover_alt: "" });
    expect(hasTaxonomyTranslation("category", { name: "Romance", description: "", cover_alt: "" })).toBe(true);
    expect(hasTaxonomyTranslation("category", { name: " ", description: "x", cover_alt: "" })).toBe(false);
    expect(hasTaxonomyTranslation("character", { name: "", bio: "Bio", avatar_alt: "" })).toBe(true);
    expect(hasTaxonomyTranslation("tag", undefined)).toBe(false);
  });
});

describe("mensagens de conta por código", () => {
  const dictionaries: Record<string, Messages> = { "pt-BR": ptBR, en, es, fr };
  it("todo código de erro e de sucesso tem texto nos 4 dicionários", () => {
    for (const [code, dict] of Object.entries(dictionaries)) {
      const t = createT(dict, code);
      for (const c of ERROR_CODES) expect(errorText(t, c), `${code}: errors.${c}`).not.toBe(`errors.${c}`);
      for (const c of SUCCESS_CODES) expect(successText(t, c), `${code}: success.${c}`).not.toBe(`success.${c}`);
    }
  });
  it("código desconhecido cai na mensagem genérica; vazio não mostra nada", () => {
    const t = createT(en, "en");
    expect(errorText(t, "algo_novo")).toBe(en.errors.generic);
    expect(errorText(t, undefined)).toBeUndefined();
    expect(successText(t, "outro")).toBe(en.errors.generic);
  });
  it("pt-BR bate com o texto original do back-end", async () => {
    const { ERROR_MESSAGES_PT } = await import("@/lib/error-codes");
    const t = createT(ptBR, "pt-BR");
    for (const c of ERROR_CODES) expect(errorText(t, c)).toBe(ERROR_MESSAGES_PT[c]);
  });
});
