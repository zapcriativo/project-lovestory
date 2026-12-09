import { describe, expect, it } from "vitest";
import {
  BUILTIN_LOCALES,
  DEFAULT_LOCALE,
  dictionaryLocale,
  isLocaleCode,
  normalizeLocale,
} from "@/lib/i18n/config";
import { matchLocale, parseAcceptLanguage, resolveLocale } from "@/lib/i18n/resolve";
import { createT, flattenKeys, interpolate, pluralCategory, type Messages } from "@/lib/i18n/translate";
import { formatCountry, formatList, formatNumber, formatPrice, upper } from "@/lib/i18n/format";
import ptBR from "@/messages/pt-BR";
import en from "@/messages/en";
import es from "@/messages/es";
import fr from "@/messages/fr";

const dictionaries: Record<string, Messages> = { "pt-BR": ptBR, en, es, fr };

describe("resolução do idioma", () => {
  it("o cookie vence tudo", () => {
    expect(resolveLocale({ cookie: "fr", profile: "es", acceptLanguage: "en-US,en;q=0.9" })).toBe("fr");
  });
  it("sem cookie, vale o perfil; depois o Accept-Language; depois pt-BR", () => {
    expect(resolveLocale({ profile: "es", acceptLanguage: "en" })).toBe("es");
    expect(resolveLocale({ acceptLanguage: "es-MX,es;q=0.9,en;q=0.8" })).toBe("es");
    expect(resolveLocale({ acceptLanguage: "de-DE,de;q=0.9" })).toBe(DEFAULT_LOCALE);
    expect(resolveLocale({})).toBe(DEFAULT_LOCALE);
  });
  it("cookie inválido ou de idioma indisponível é ignorado", () => {
    expect(resolveLocale({ cookie: "xx", acceptLanguage: "en" })).toBe("en");
    expect(resolveLocale({ cookie: "<script>", acceptLanguage: "fr" })).toBe("fr");
    expect(resolveLocale({ cookie: "", acceptLanguage: "" })).toBe(DEFAULT_LOCALE);
  });
  it("variantes regionais caem no idioma base disponível", () => {
    expect(resolveLocale({ acceptLanguage: "pt-PT" })).toBe("pt-BR");
    expect(resolveLocale({ acceptLanguage: "en-GB" })).toBe("en");
    expect(matchLocale("pt-br", BUILTIN_LOCALES)).toBe("pt-BR");
    expect(matchLocale("EN", BUILTIN_LOCALES)).toBe("en");
    expect(matchLocale("it", BUILTIN_LOCALES)).toBeNull();
  });
  it("aceita idiomas extras cadastrados (lista `available`)", () => {
    expect(resolveLocale({ cookie: "it", available: ["pt-BR", "en", "it"] })).toBe("it");
    expect(resolveLocale({ cookie: "it" })).toBe(DEFAULT_LOCALE);
  });
  it("ordena o Accept-Language por qualidade e ignora lixo", () => {
    expect(parseAcceptLanguage("en;q=0.5, fr;q=0.9, *;q=0.1, pt-BR")).toEqual(["pt-BR", "fr", "en"]);
    expect(parseAcceptLanguage("en;q=0, es")).toEqual(["es"]);
    expect(parseAcceptLanguage(null)).toEqual([]);
    expect(parseAcceptLanguage("not a language!!")).toEqual([]);
  });
  it("normaliza códigos", () => {
    expect(normalizeLocale("pt-br")).toBe("pt-BR");
    expect(normalizeLocale("ZH-hant")).toBe("zh-Hant");
    expect(isLocaleCode("pt-BR")).toBe(true);
    expect(isLocaleCode("a")).toBe(false);
    expect(isLocaleCode("pt_BR")).toBe(false);
  });
  it("idioma sem dicionário usa a interface em inglês", () => {
    expect(dictionaryLocale("it")).toBe("en");
    expect(dictionaryLocale("de-DE")).toBe("en");
    expect(dictionaryLocale("pt-PT")).toBe("pt-BR");
    expect(dictionaryLocale("es-MX")).toBe("es");
    expect(dictionaryLocale("fr")).toBe("fr");
    expect(dictionaryLocale("")).toBe("pt-BR");
  });
});

describe("tradução", () => {
  const t = createT(ptBR, "pt-BR");
  it("devolve o texto e interpola parâmetros", () => {
    expect(t("nav.discover")).toBe("Descobrir");
    expect(t("reader.backTo", { title: "Noite em Paris" })).toBe("Voltar para Noite em Paris");
  });
  it("formata números no idioma e mantém parâmetro ausente visível", () => {
    expect(interpolate("{n} itens", { n: 1234 }, "pt-BR")).toBe("1.234 itens");
    expect(interpolate("{n} items", { n: 1234 }, "en")).toBe("1,234 items");
    expect(interpolate("Olá {nome}", {}, "pt-BR")).toBe("Olá {nome}");
    expect(interpolate("Olá", undefined, "pt-BR")).toBe("Olá");
  });
  it("pluraliza por Intl.PluralRules: história/histórias, parte/partes, imagem/imagens", () => {
    expect(t("plurals.stories", { count: 0 })).toBe("0 história");
    expect(t("plurals.stories", { count: 1 })).toBe("1 história");
    expect(t("plurals.stories", { count: 2 })).toBe("2 histórias");
    expect(t("plurals.parts", { count: 3 })).toBe("3 partes");
    expect(t("plurals.images", { count: 1 })).toBe("1 imagem");
    expect(t("plurals.images", { count: 12 })).toBe("12 imagens");
    expect(t("plurals.minutes", { count: 15 })).toBe("15 min");
  });
  it("cada idioma pluraliza do seu jeito", () => {
    const tEn = createT(en, "en");
    const tFr = createT(fr, "fr");
    expect(tEn("plurals.stories", { count: 1 })).toBe("1 story");
    expect(tEn("plurals.stories", { count: 0 })).toBe("0 stories");
    expect(tFr("plurals.stories", { count: 0 })).toBe("0 histoire"); // francês: 0 é singular
    expect(tFr("plurals.stories", { count: 2 })).toBe("2 histoires");
    expect(pluralCategory(1_000_000, "es")).toBe("many");
    expect(createT(es, "es")("plurals.stories", { count: 1_000_000 })).toBe("1.000.000 de historias");
  });
  it("sem a forma exata, cai em `other`", () => {
    const only = { ...ptBR, plurals: { ...ptBR.plurals, stories: { one: "uma", other: "{count} várias" } } };
    expect(createT(only, "ru")("plurals.stories", { count: 5 })).toBe("5 várias");
  });
  it("chave desconhecida volta como a própria chave (fica visível na tela)", () => {
    const missing = t("nao.existe" as never);
    expect(missing).toBe("nao.existe");
  });
  it("usa o dicionário de reserva quando falta a chave", () => {
    const partial = { ...ptBR, nav: undefined } as unknown as Messages;
    const withFallback = createT(partial, "pt-BR", en);
    expect(withFallback("nav.discover")).toBe("Discover");
  });
  it("expõe o idioma", () => {
    expect(createT(en, "en").locale).toBe("en");
  });
});

describe("formatação por idioma", () => {
  it("números e listas seguem o idioma", () => {
    expect(formatNumber(1234.5, "pt-BR")).toBe("1.234,5");
    expect(formatNumber(1234.5, "en")).toBe("1,234.5");
    expect(formatList(["Ana", "Bia", "Clara"], "pt-BR")).toBe("Ana, Bia e Clara");
    expect(formatList(["Ana", "Bia", "Clara"], "en")).toBe("Ana, Bia, and Clara");
    expect(formatList(["Ana", "Bia"], "fr")).toBe("Ana et Bia");
  });
  it("preço continua em reais, no formato do idioma", () => {
    expect(formatPrice(2990, "pt-BR").replace(/\s/g, " ")).toBe("R$ 29,90");
    expect(formatPrice(2990, "en")).toContain("29.90");
  });
  it("nome de país vem do idioma", () => {
    expect(formatCountry("BR", "pt-BR")).toBe("Brasil");
    expect(formatCountry("BR", "en")).toBe("Brazil");
    expect(formatCountry("FR", "es")).toBe("Francia");
    expect(formatCountry("??", "en")).toBe("??");
  });
  it("caixa alta respeita o idioma", () => {
    expect(upper("representação", "pt-BR")).toBe("REPRESENTAÇÃO");
    expect(upper("i", "tr")).toBe("İ");
  });
});

describe("dicionários", () => {
  const ptKeys = flattenKeys(ptBR).sort();

  it("os quatro idiomas têm exatamente as mesmas chaves", () => {
    expect(Object.keys(dictionaries)).toEqual([...BUILTIN_LOCALES]);
    for (const [code, dict] of Object.entries(dictionaries)) {
      const keys = flattenKeys(dict).sort();
      expect(keys.filter((k) => !ptKeys.includes(k)), `${code}: chaves a mais`).toEqual([]);
      expect(ptKeys.filter((k) => !keys.includes(k)), `${code}: chaves faltando`).toEqual([]);
    }
  });

  it("nenhum texto está vazio e os parâmetros {x} batem com o pt-BR", () => {
    const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const tags = (text: string) => [...text.matchAll(/<(\/?\w+)>/g)].map((m) => m[1]).sort();
    const texts = (value: unknown): string[] =>
      typeof value === "string" ? [value] : Object.values(value as Record<string, unknown>).flatMap(texts);
    const get = (dict: unknown, key: string) => key.split(".").reduce((node, part) => (node as Record<string, unknown>)[part], dict);
    for (const key of ptKeys) {
      const base = get(ptBR, key);
      const baseParams = [...new Set(texts(base).flatMap(params))].sort();
      const baseTags = [...new Set(texts(base).flatMap(tags))].sort();
      for (const [code, dict] of Object.entries(dictionaries)) {
        const value = get(dict, key);
        const all = texts(value);
        expect(all.every((s) => s.trim().length > 0), `${code}:${key} vazio`).toBe(true);
        // Plural: cada forma só usa parâmetros que existem no pt-BR (formas extras como `many` repetem {count}).
        for (const text of all) {
          expect(params(text).every((p) => baseParams.includes(p)), `${code}:${key} parâmetro desconhecido em "${text}"`).toBe(true);
          expect(tags(text).every((x) => baseTags.includes(x)), `${code}:${key} marcação desconhecida em "${text}"`).toBe(true);
        }
        if (typeof get(ptBR, key) === "string") {
          expect(params(all[0]), `${code}:${key} parâmetros diferentes`).toEqual(baseParams);
          expect(tags(all[0]), `${code}:${key} marcação diferente`).toEqual(baseTags);
        }
      }
    }
  });

  it("todo plural tem `other` e `one`", () => {
    for (const [code, dict] of Object.entries(dictionaries)) {
      for (const [key, value] of Object.entries(dict.plurals)) {
        expect(typeof value.one, `${code}:plurals.${key}.one`).toBe("string");
        expect(typeof value.other, `${code}:plurals.${key}.other`).toBe("string");
      }
    }
  });
});
