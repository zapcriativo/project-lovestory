// Perfil de escrita, diálogo, ritmo e narração por idioma (pt-BR, en, es, fr + qualquer idioma cadastrado em
// `languages`). Módulo PURO e sem dependências (folha): os prompts, a estimativa de custo, a divisão
// falante/narrador (lib/story-text.ts) e as ações importam daqui.
//
// O que é por idioma:
//  - nome para os prompts ("português do Brasil", "inglês"...) e a REGRA DE DIÁLOGO que a IA segue ao escrever/traduzir
//    (a divisão narrador/personagem na narração depende da convenção: travessão no pt-BR, raya no es, aspas no en,
//    aspas francesas no fr);
//  - exemplos de vocabulário da cena de sexo por intensidade (mesma gradação nos 4: intensa explícita e direta, média
//    polida, leve só insinuada; idioma desconhecido pede o equivalente natural, sem lista);
//  - caracteres por palavra e palavras por minuto (estimativas de custo e de duração);
//  - pronomes e verbos de elocução (identificar quem fala numa marcação do narrador).
//
// Idioma desconhecido (cadastrado pelo admin, ex.: "it"): cai no perfil do inglês (aspas, ritmo) e usa o nome que o
// admin cadastrou nos prompts. O que muda para ele é só a falta de lista de vocabulário e de verbos de elocução.

export type Intensity = "leve" | "media" | "intensa";

/** Como o diálogo é escrito (e portanto como se separa a fala do narrador). */
export type DialogueStyle = "dash-pt" | "dash-es" | "quotes-en" | "quotes-fr";

export type LanguageProfile = {
  /** Código canônico do perfil embutido ("pt-BR", "en", "es", "fr") ou o do idioma desconhecido. */
  code: string;
  /** Nome do idioma de escrita nos prompts (em português). */
  writing: string;
  /** Instrução de diálogo para a IA (em português), usada ao escrever e ao traduzir. */
  dialogueRule: string;
  dialogueStyle: DialogueStyle;
  /** Média de caracteres por palavra, com espaços. */
  charsPerWord: number;
  /** Palavras por minuto de narração (converte duração alvo em palavras e vice-versa). */
  wordsPerMinute: number;
  /** Regex (fonte) dos pronomes de 3ª pessoa feminino e masculino, em minúsculas e com letras Unicode. */
  pronouns: { f: string; m: string };
  /** Verbos de elocução (formas em minúsculas, sem acento) que marcam "quem disse" fora do pt-BR. */
  speechVerbs: readonly string[];
  /**
   * 1ª pessoa (texto contado por uma personagem): o pronome do "eu" e verbos de elocução conjugados na 1ª pessoa
   * (minúsculas, sem acento; em "— Vem — eu disse" o "eu" resolve para a narradora). Idioma sem lista: só o pronome.
   */
  firstPerson: { pronoun: string; verbs: readonly string[] };
  /** Exemplos de vocabulário da cena de sexo por intensidade; null = pedir o equivalente natural no idioma. */
  vocabulary: { media: string | null; intensa: string | null };
};

const PT_BR: LanguageProfile = {
  code: "pt-BR",
  writing: "português do Brasil",
  dialogueRule: `diálogos com travessão (—)`,
  dialogueStyle: "dash-pt",
  charsPerWord: 6.2,
  wordsPerMinute: 150,
  pronouns: { f: "ela", m: "ele" },
  // pt-BR usa a lista própria de lib/story-text.ts (ELOCUTION_VERBS); aqui fica vazia de propósito.
  speechVerbs: [],
  firstPerson: {
    pronoun: "eu",
    verbs: [
      "falei", "perguntei", "respondi", "sussurrei", "murmurei", "gemi", "gritei", "exclamei", "completei", "continuei",
      "acrescentei", "retruquei", "insisti", "pedi", "suspirei", "provoquei", "ri", "sorri", "confessei", "admiti",
      "expliquei", "comentei", "ordenei", "implorei", "balbuciei", "rebati", "emendei", "cochichei", "declarei", "ofeguei",
      "interrompi", "brinquei", "avisei", "alertei", "chamei", "indaguei", "questionei", "soltei", "devolvi",
    ],
  },
  vocabulary: {
    media: "sexo, seios, coxas, língua, tesão, excitação, gozar, molhada, duro",
    intensa: "chupar, foder, gozar, pau, buceta, bunda, peitos, tesão, gostosa",
  },
};

const EN: LanguageProfile = {
  code: "en",
  writing: "inglês",
  dialogueRule: `diálogos entre aspas duplas (“…”), cada troca de falante num parágrafo novo, com a marcação do narrador depois da fala (“Come here,” Marina said.); nunca use travessão para falas`,
  dialogueStyle: "quotes-en",
  charsPerWord: 5.6,
  wordsPerMinute: 155,
  pronouns: { f: "she", m: "he" },
  speechVerbs: [],
  firstPerson: { pronoun: "I", verbs: [] },
  vocabulary: {
    media: "sex, breasts, thighs, tongue, arousal, desire, come, wet, hard",
    intensa: "suck, fuck, come, cock, pussy, ass, tits, horny, hot",
  },
};

const ES: LanguageProfile = {
  code: "es",
  writing: "espanhol neutro (compreensível na América Latina e na Espanha; prefira palavras de uso amplo)",
  dialogueRule: `diálogos com raya (—) como no espanhol padrão: a raya cola na primeira palavra da fala e a marcação do narrador fica entre rayas (—Ven —dijo Marina—.); cada troca de falante num parágrafo novo`,
  dialogueStyle: "dash-es",
  charsPerWord: 6.0,
  wordsPerMinute: 165,
  pronouns: { f: "ella", m: "él" },
  speechVerbs: [
    "dijo", "hablo", "pregunto", "respondio", "susurro", "murmuro", "gimio", "grito", "exclamo", "completo", "continuo",
    "anadio", "replico", "insistio", "pidio", "suspiro", "provoco", "rio", "sonrio", "confeso", "admitio", "explico",
    "comento", "ordeno", "imploro", "balbuceo", "contesto", "declaro", "jadeo", "interrumpio", "bromeo", "aviso",
    "advirtio", "llamo", "solto", "devolvio", "respondieron", "dijeron", "preguntaron",
  ],
  firstPerson: {
    pronoun: "yo",
    verbs: ["dije", "hable", "pregunte", "respondi", "susurre", "murmure", "gemi", "grite", "exclame", "anadi", "pedi", "suspire", "confese", "explique", "comente", "ordene", "implore", "conteste", "declare", "jadee", "interrumpi", "bromee", "avise", "llame", "solte"],
  },
  vocabulary: {
    media: "sexo, senos, muslos, lengua, excitación, deseo, correrse, mojada, duro",
    intensa: "chupar, follar, correrse, polla, coño, culo, tetas, cachonda, buena",
  },
};

const FR: LanguageProfile = {
  code: "fr",
  writing: "francês",
  dialogueRule: `diálogos entre aspas francesas (« … »), cada troca de falante num parágrafo novo, com a marcação do narrador depois da fala (« Viens », dit Marina.); nunca use travessão para falas`,
  dialogueStyle: "quotes-fr",
  charsPerWord: 5.9,
  wordsPerMinute: 160,
  pronouns: { f: "elle", m: "il" },
  speechVerbs: [
    "dit", "parla", "demanda", "repondit", "murmura", "chuchota", "gemit", "cria", "s'exclama", "ajouta", "continua",
    "repliqua", "insista", "supplia", "soupira", "provoqua", "rit", "sourit", "avoua", "admit", "expliqua", "commenta",
    "ordonna", "balbutia", "declara", "haleta", "interrompit", "plaisanta", "prevint", "appela", "lacha",
  ],
  firstPerson: { pronoun: "je", verbs: ["dis", "parlai", "demandai", "repondis", "murmurai", "chuchotai", "gemis", "criai", "ajoutai", "continuai", "suppliai", "soupirai", "avouai", "expliquai", "commentai", "ordonnai", "declarai", "haletai", "plaisantai", "appelai", "lachai"] },
  vocabulary: {
    media: "sexe, seins, cuisses, langue, excitation, désir, jouir, mouillée, dur",
    intensa: "sucer, baiser, jouir, bite, chatte, cul, seins, bandante, chaude",
  },
};

/** Perfis embutidos. O idioma padrão do catálogo é o pt-BR. */
export const LANGUAGE_PROFILES: Readonly<Record<string, LanguageProfile>> = { "pt-BR": PT_BR, en: EN, es: ES, fr: FR };

export const DEFAULT_LANGUAGE = "pt-BR";

/** Código do perfil embutido que vale para `code` ("pt" e "pt-PT" → pt-BR; "en-US" → en...), ou null se não houver. */
export function builtinProfileCode(code: string | null | undefined): string | null {
  const raw = String(code ?? "").trim();
  if (!raw) return null;
  const exact = Object.keys(LANGUAGE_PROFILES).find((c) => c.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const primary = raw.split("-")[0].toLowerCase();
  if (primary === "pt") return "pt-BR";
  return Object.keys(LANGUAGE_PROFILES).find((c) => c.toLowerCase() === primary) ?? null;
}

/**
 * Perfil do idioma. Código desconhecido: perfil do inglês com o código dele e, em `writing`, o nome cadastrado
 * (`names.name`, em português; ou `names.nativeName`) para os prompts ("escreva em italiano").
 */
export function languageProfile(code: string | null | undefined, names?: { name?: string | null; nativeName?: string | null }): LanguageProfile {
  // Sem código (jobs e histórias de antes dos idiomas): o padrão do produto, pt-BR.
  const builtin = builtinProfileCode(String(code ?? "").trim() ? code : DEFAULT_LANGUAGE);
  if (builtin) return LANGUAGE_PROFILES[builtin];
  const label = String(names?.name || names?.nativeName || code || EN.writing).trim();
  return { ...EN, code: String(code ?? "").trim() || EN.code, writing: label, vocabulary: { media: null, intensa: null }, speechVerbs: [], firstPerson: { pronoun: "I", verbs: [] } };
}

/** Caracteres por palavra do idioma (desconhecido: o do inglês). */
export function charsPerWordFor(code?: string | null): number {
  return languageProfile(code).charsPerWord;
}

/** Palavras por minuto de narração do idioma (desconhecido: o do inglês). */
export function wordsPerMinuteFor(code?: string | null): number {
  return languageProfile(code).wordsPerMinute;
}

/** Estilo de diálogo do idioma. */
export function dialogueStyleFor(code?: string | null): DialogueStyle {
  return languageProfile(code).dialogueStyle;
}
