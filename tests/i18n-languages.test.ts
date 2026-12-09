import { describe, expect, it } from "vitest";
import { DEFAULT_LANGUAGE, LANG_COOKIE } from "@/lib/constants";
import { DEFAULT_LOCALE, LANG_COOKIE as I18N_LANG_COOKIE, dictionaryLocale } from "@/lib/i18n/config";
import { LANG_STORAGE_KEY, pickOfflineLocale, sameLanguage, shortLanguageCode } from "@/lib/i18n/languages";
import { resolveLocale } from "@/lib/i18n/resolve";
import { audioResumeSeconds, needsAudioNotice } from "@/components/story-meta";

describe("constantes de idioma", () => {
  it("o front usa as constantes do back-end (cookie e idioma padrão)", () => {
    expect(I18N_LANG_COOKIE).toBe(LANG_COOKIE);
    expect(DEFAULT_LOCALE).toBe(DEFAULT_LANGUAGE);
    expect(LANG_STORAGE_KEY).toBe(LANG_COOKIE);
  });
});

describe("idioma da requisição com perfil e idiomas ativos", () => {
  const enabled = ["pt-BR", "en", "es"];
  it("ordem: cookie → perfil → Accept-Language → pt-BR", () => {
    expect(resolveLocale({ cookie: "es", profile: "en", acceptLanguage: "fr", available: enabled })).toBe("es");
    expect(resolveLocale({ profile: "en", acceptLanguage: "es", available: enabled })).toBe("en");
    expect(resolveLocale({ acceptLanguage: "es-AR,es;q=0.9", available: enabled })).toBe("es");
    expect(resolveLocale({ available: enabled })).toBe("pt-BR");
  });
  it("idioma desativado no admin não vale: cai para o próximo da ordem", () => {
    // fr existe nos dicionários, mas o admin o desativou (não está em `available`).
    expect(resolveLocale({ cookie: "fr", profile: "en", available: enabled })).toBe("en");
    expect(resolveLocale({ cookie: "fr", profile: "fr", acceptLanguage: "es", available: enabled })).toBe("es");
    expect(resolveLocale({ cookie: "fr", available: enabled })).toBe("pt-BR");
  });
  it("idioma novo cadastrado no admin vale e usa a interface em inglês", () => {
    const locale = resolveLocale({ cookie: "it", available: [...enabled, "it"] });
    expect(locale).toBe("it");
    expect(dictionaryLocale(locale)).toBe("en");
  });
});

describe("seletor", () => {
  it("sigla curta do botão", () => {
    expect(shortLanguageCode("pt-BR")).toBe("PT");
    expect(shortLanguageCode("en")).toBe("EN");
    expect(shortLanguageCode("zh-Hans")).toBe("ZH");
  });
  it("compara códigos sem diferenciar a caixa", () => {
    expect(sameLanguage("pt-br", "pt-BR")).toBe(true);
    expect(sameLanguage("en", "es")).toBe(false);
    expect(sameLanguage(null, "en")).toBe(false);
    expect(sameLanguage(undefined, undefined)).toBe(false);
  });
});

describe("idioma da tela /offline (sem cookie)", () => {
  it("a última escolha salva no aparelho vence", () => {
    expect(pickOfflineLocale({ stored: "es", navigatorLanguages: ["en-US"], serverLocale: "fr" })).toBe("es");
  });
  it("sem escolha, vale o idioma do navegador (variantes regionais incluídas)", () => {
    expect(pickOfflineLocale({ stored: null, navigatorLanguages: ["fr-CA", "en"], serverLocale: "pt-BR" })).toBe("fr");
    expect(pickOfflineLocale({ navigatorLanguages: ["pt-PT"] })).toBe("pt-BR");
  });
  it("idioma sem dicionário (ex.: cadastrado depois) ou sem nada cai no do servidor e, por fim, em pt-BR", () => {
    expect(pickOfflineLocale({ stored: "it", navigatorLanguages: ["de-DE"], serverLocale: "en" })).toBe("en");
    expect(pickOfflineLocale({ stored: "it", navigatorLanguages: [], serverLocale: "it" })).toBe("pt-BR");
    expect(pickOfflineLocale({})).toBe("pt-BR");
  });
});

describe("áudio por idioma na história", () => {
  const progress = { position: 0.5, audioSeconds: 300, audioLanguage: "pt-BR" };
  it("mesmo idioma de áudio: retoma dos segundos salvos", () => {
    expect(audioResumeSeconds(progress, { language: "pt-BR", seconds: 600 })).toBe(300);
  });
  it("outro idioma: reconverte pela fração do texto", () => {
    expect(audioResumeSeconds(progress, { language: "en", seconds: 700 })).toBe(350);
  });
  it("outro idioma sem ter ouvido, no começo/fim ou sem duração: do início", () => {
    expect(audioResumeSeconds({ ...progress, audioSeconds: 0 }, { language: "en", seconds: 700 })).toBe(0);
    expect(audioResumeSeconds({ ...progress, position: 0.01 }, { language: "en", seconds: 700 })).toBe(0);
    expect(audioResumeSeconds({ ...progress, position: 0.99 }, { language: "en", seconds: 700 })).toBe(0);
    expect(audioResumeSeconds(progress, { language: "en", seconds: null })).toBe(0);
    expect(audioResumeSeconds(null, { language: "en", seconds: 700 })).toBe(0);
    expect(audioResumeSeconds(progress, null)).toBe(0);
  });
  it("avisa 'Áudio não disponível' só quando há texto sem narração naquele idioma", () => {
    // tradução sem narração
    expect(needsAudioNotice({ hasNarration: false, language: "en", originalLanguage: "pt-BR", narrationLanguages: ["pt-BR"] })).toBe(true);
    expect(needsAudioNotice({ hasNarration: false, language: "en", originalLanguage: "pt-BR", narrationLanguages: [] })).toBe(true);
    // original narrado em outro idioma e não neste
    expect(needsAudioNotice({ hasNarration: false, language: "pt-BR", originalLanguage: "pt-BR", narrationLanguages: ["en"] })).toBe(true);
    // com narração no idioma: sem aviso
    expect(needsAudioNotice({ hasNarration: true, language: "en", originalLanguage: "pt-BR", narrationLanguages: ["en"] })).toBe(false);
    // nunca narrada em idioma nenhum, no original: como antes, sem aviso
    expect(needsAudioNotice({ hasNarration: false, language: "pt-BR", originalLanguage: "pt-BR", narrationLanguages: [] })).toBe(false);
  });
});
