// Época do cenário e público-alvo das histórias. Módulo PURO (sem server-only): o formulário, os filtros (cliente) e o
// servidor (prompts, banco) usam a mesma lista. Os RÓTULOS em cada idioma ficam no catálogo de mensagens do front-end,
// com a chave `ERA_MESSAGE_KEYS[era]` (ex.: "eras.eighteenth"); aqui só códigos e regras.
//
// Banco: `stories.era` (check constraint com esta lista, padrão "contemporary") e `stories.audience_min_age`
// (nulo | 30 | 40 | 50). Se mudar a lista, mude também a migration (nova) e o check.

export const ERAS = ["contemporary", "twentieth", "nineteenth", "eighteenth", "renaissance", "medieval", "ancient"] as const;

export type Era = (typeof ERAS)[number];

export const DEFAULT_ERA: Era = "contemporary";

/** Ordem de exibição dos filtros/seletores: do mais recente ao mais antigo. Igual a ERAS. */
export const ERA_ORDER: readonly Era[] = ERAS;

/** Chave de mensagem (rótulo curto) de cada época, para o catálogo de mensagens de pt-BR/en/es/fr. */
export const ERA_MESSAGE_KEYS: Record<Era, string> = {
  contemporary: "eras.contemporary",
  twentieth: "eras.twentieth",
  nineteenth: "eras.nineteenth",
  eighteenth: "eras.eighteenth",
  renaissance: "eras.renaissance",
  medieval: "eras.medieval",
  ancient: "eras.ancient",
};

/** Dica para o admin/Front (pt-BR) do que cada época cobre; os rótulos de cada idioma são do catálogo de mensagens. */
export const ERA_HINT_PT: Record<Era, string> = {
  contemporary: "Hoje",
  twentieth: "Séc. XX (1900–1970)",
  nineteenth: "Séc. XIX (vitoriana, regência)",
  eighteenth: "Séc. XVIII (~300 anos atrás: rococó, cortes, revolução)",
  renaissance: "Séc. XV–XVII (Renascimento)",
  medieval: "Idade Média",
  ancient: "Antiguidade",
};

export function isEra(value: unknown): value is Era {
  return typeof value === "string" && (ERAS as readonly string[]).includes(value);
}

/** Época válida ou o padrão (valor desconhecido/ausente vira "contemporary"). */
export function normalizeEra(value: unknown): Era {
  return isEra(value) ? value : DEFAULT_ERA;
}

export const isPeriodEra = (era: unknown): era is Exclude<Era, "contemporary"> => isEra(era) && era !== DEFAULT_ERA;

// --- Público-alvo ------------------------------------------------------------------------

export const AUDIENCE_MIN_AGES = [30, 40, 50] as const;

export type AudienceMinAge = (typeof AUDIENCE_MIN_AGES)[number];

/** 30 | 40 | 50, ou null (todos os adultos). Aceita número ou texto ("40"); qualquer outra coisa vira null. */
export function parseAudienceMinAge(value: unknown): AudienceMinAge | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && (AUDIENCE_MIN_AGES as readonly number[]).includes(n) ? (n as AudienceMinAge) : null;
}

// --- Idade média das personagens (filtro "entre X e Y anos") ----------------------------------

export const AGE_FILTER_MIN = 18;
export const AGE_FILTER_MAX = 99;

/** Inteiro de 18 a 99 ou undefined (texto vazio, decimal, fora do intervalo ou lixo é ignorado). */
export function parseAgeBound(value: unknown): number | undefined {
  const n = typeof value === "string" && /^\s*\d{1,3}\s*$/.test(value) ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isInteger(n) && n >= AGE_FILTER_MIN && n <= AGE_FILTER_MAX ? n : undefined;
}

/** Faixa de idade válida: se vier invertida (min > max), troca os dois. */
export function normalizeAgeRange(min: unknown, max: unknown): { ageMin?: number; ageMax?: number } {
  let lo = parseAgeBound(min);
  let hi = parseAgeBound(max);
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  return { ...(lo !== undefined ? { ageMin: lo } : {}), ...(hi !== undefined ? { ageMax: hi } : {}) };
}

/** Lista de épocas válidas, sem repetir, na ordem de ERAS (aceita array ou texto separado por vírgula; o resto é ignorado). */
export function parseEras(value: unknown): Era[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const wanted = new Set(raw.map((v) => (typeof v === "string" ? v.trim() : "")).filter(isEra));
  return ERAS.filter((e) => wanted.has(e));
}

// --- Filtros do catálogo a partir da URL ---------------------------------------------------

/** Parâmetros de URL dos filtros novos de /buscar (e de quem usar CatalogFilters). */
export const CATALOG_FILTER_PARAMS = { ageMin: "idade_min", ageMax: "idade_max", audience: "publico", eras: "epocas" } as const;

export type PeriodFilters = { ageMin?: number; ageMax?: number; audience?: AudienceMinAge; eras?: Era[] };

type SearchParamValue = string | string[] | undefined;

const first = (v: SearchParamValue) => (Array.isArray(v) ? v[0] : v);

/**
 * Lê `idade_min`, `idade_max`, `publico` e `epocas` (separadas por vírgula) de `searchParams` e devolve só o que é válido
 * (nada de chaves com valor inválido). Pronto para espalhar em CatalogFilters.
 */
export function parsePeriodFilters(sp: Record<string, SearchParamValue>): PeriodFilters {
  const age = normalizeAgeRange(first(sp[CATALOG_FILTER_PARAMS.ageMin]), first(sp[CATALOG_FILTER_PARAMS.ageMax]));
  const audience = parseAudienceMinAge(first(sp[CATALOG_FILTER_PARAMS.audience]));
  const rawEras = sp[CATALOG_FILTER_PARAMS.eras];
  const eras = parseEras(Array.isArray(rawEras) ? rawEras.join(",") : rawEras);
  return { ...age, ...(audience ? { audience } : {}), ...(eras.length ? { eras } : {}) };
}

/** Coloca os filtros novos em URLSearchParams (só o que está ativo), com os mesmos nomes de parsePeriodFilters. */
export function setPeriodFilterParams(params: URLSearchParams, f: PeriodFilters): void {
  const p = CATALOG_FILTER_PARAMS;
  if (f.ageMin !== undefined) params.set(p.ageMin, String(f.ageMin));
  if (f.ageMax !== undefined) params.set(p.ageMax, String(f.ageMax));
  if (f.audience) params.set(p.audience, String(f.audience));
  if (f.eras?.length) params.set(p.eras, f.eras.join(","));
}

// --- Prompts (texto) ---------------------------------------------------------------------

/** Nome da época em português, para os prompts de texto (que vão para a IA, não para a leitora). */
const ERA_PROMPT_NAME: Record<Era, string> = {
  contemporary: "contemporânea (hoje)",
  twentieth: "século XX (1900–1970)",
  nineteenth: "século XIX (era vitoriana / regência)",
  eighteenth: "século XVIII (cerca de 300 anos atrás: rococó, cortes, salões, a era das revoluções)",
  renaissance: "séculos XV a XVII (Renascimento e começo da Era Moderna)",
  medieval: "Idade Média",
  ancient: "Antiguidade",
};

const ERA_PROMPT_DETAIL: Record<Exclude<Era, "contemporary">, string> = {
  twentieth:
    "Cenário entre 1900 e 1970: bondes, trens, automóveis e telefone de parede ou de disco conforme a década; cartas e telegramas, rádio, cinema, cabarés e salões de baile; sem internet, celular nem objetos posteriores à década escolhida.",
  nineteenth:
    "Cenário do século XIX (vitoriana, regência, belle époque): carruagens, trens a vapor, iluminação a lampião a gás e velas, cartas e bilhetes entregues por criados, bailes, saraus, espartilhos, casacas e vestidos de várias camadas; tratamento formal entre os personagens.",
  eighteenth:
    "Cenário do século XVIII, cerca de 300 anos atrás (rococó, iluminismo, cortes e salões, a era das revoluções): carruagens e cavalos, luz de velas e candelabros, cartas seladas com lacre e mensageiros, vestidos de corte e anquinhas, casacas, culotes e perucas, leques, salões, jardins e palácios; sem eletricidade, telefone nem objetos modernos.",
  renaissance:
    "Cenário dos séculos XV a XVII (Renascimento e começo da Era Moderna): cortes, palácios, ateliês, mercados e portos; velas, tochas e lareiras, cartas com lacre e mensageiros a cavalo, gibões, corpetes, vestidos de brocado, golas rendadas; sem eletricidade nem objetos modernos.",
  medieval:
    "Cenário da Idade Média: castelos, feudos, mosteiros, mercados e estradas; tochas, velas e lareiras, cavalos, pergaminhos, túnicas, mantos e vestidos de lã e linho; sem eletricidade nem objetos modernos.",
  ancient:
    "Cenário da Antiguidade (por exemplo Roma, Grécia, Egito ou Mesopotâmia): templos, vilas, banhos, mercados e palácios; lamparinas a óleo e tochas, papiros e tabuletas, túnicas, togas e linho; sem eletricidade nem objetos modernos.",
};

/**
 * Bloco da época para os prompts de texto (bíblia e TODA parte), no mesmo molde de `povBlock`: vazio na época
 * contemporânea (os prompts de sempre não mudam). Em época: vocabulário, costumes, vestuário, transporte e luz sem
 * anacronismo, tratamento formal da época, cenário em cidade/corte/região real e reconhecível DA ÉPOCA, e as regras de
 * segurança REFORÇADAS (adultos, consentimento, sem figuras históricas reais, sem coerção erotizada, sem escravidão
 * romantizada). Isto muda o cenário e a voz; a intensidade, os atos e as SAFETY_RULES continuam valendo.
 */
export function eraBlock(era: unknown, audienceMinAge?: unknown): string {
  const e = normalizeEra(era);
  const audience = parseAudienceMinAge(audienceMinAge);
  const lines: string[] = [];
  if (isPeriodEra(e)) {
    lines.push(
      `Época: ${ERA_PROMPT_NAME[e]}. ${ERA_PROMPT_DETAIL[e]}`,
      `Regras da época: vocabulário, costumes, vestuário, transporte, iluminação, comida, objetos e comunicação coerentes com a época, SEM anacronismo (nada de celular, internet, eletricidade, carro ou expressão moderna que não existiria). Nos diálogos, use o tratamento formal da época (títulos, "vossa mercê"/"senhora"/"milorde" ou equivalentes naturais no idioma), com elegância, sem caricatura e sem arcaísmo ilegível. O cenário é uma cidade, corte ou região REAL e reconhecível DA ÉPOCA (a regra do cenário continua valendo: lugar real e famoso, nomeado, mas como era naquele tempo). Reinos e cortes são FICTÍCIOS ou genéricos, situados numa cidade real da época: NUNCA use reis, rainhas, nobres ou figuras históricas reais como protagonistas ou personagens (nada de "a rainha Vitória", "Luís XV" e semelhantes).`,
      `Segurança em época (reforça as regras acima, não as substitui): TODAS as personagens são adultas (21 anos ou mais); o consentimento é explícito, claro e entusiasmado dos dois lados, também em cenas de poder, hierarquia ou título (nobre e criada, patrão e empregada, senhor e vassalo); NUNCA erotize casamento forçado, arranjo sem consentimento, coerção, chantagem, abuso de poder ou desigualdade como atrativo; NUNCA romantize escravidão, servidão forçada ou posse de pessoas; a desigualdade social existe no cenário, mas o desejo é livre e mútuo.`,
    );
  }
  if (audience) {
    lines.push(
      `Público-alvo: leitoras e leitores de ${audience} anos ou mais. Personagens e conflitos coerentes com essa faixa (maturidade, experiência, recomeços, memória, desejo sem pressa, cumplicidade, cuidado com o ritmo), as idades das personagens principais próximas da faixa (sempre adultas) e referências de vida que essa faixa reconhece. Isto muda só os personagens, o ritmo e os conflitos: a intensidade, os atos e as regras de segurança continuam iguais.`,
    );
  }
  return lines.join("\n");
}

// --- Prompts de imagem (inglês, sem texto explícito) -----------------------------------------

const ERA_IMAGE: Record<Exclude<Era, "contemporary">, { short: string; look: string }> = {
  twentieth: {
    short: "early-to-mid 20th century setting (1900-1970)",
    look: "period clothing of the 1900-1970 decades, vintage interiors, lamp or window light, period cars and trams, no smartphones or modern objects",
  },
  nineteenth: {
    short: "19th century setting (Victorian / Regency era)",
    look: "period clothing of the 1800s (tailcoats, waistcoats, long layered dresses, corsets), gas lamp or candlelight, carriages, period interiors, no modern objects",
  },
  eighteenth: {
    short: "18th century setting (rococo era, about 300 years ago)",
    look: "period clothing of the 1700s (court gowns, coats, breeches, lace cuffs, powdered or pinned hair), candlelight and candelabras, carriages, ornate rococo interiors, no modern objects",
  },
  renaissance: {
    short: "15th-17th century setting (Renaissance)",
    look: "period clothing of the 1400s-1600s (doublets, brocade gowns, laced bodices, ruffs), candlelight and fireplace glow, stone halls and tapestries, no modern objects",
  },
  medieval: {
    short: "medieval setting",
    look: "medieval clothing (wool and linen tunics, cloaks, long gowns), torchlight, candles and fireplace, stone castle or timber interiors, no modern objects",
  },
  ancient: {
    short: "ancient-world setting",
    look: "ancient clothing (linen tunics, draped togas and stolas), oil lamps and torchlight, columns, marble and mudbrick interiors, no modern objects",
  },
};

/** Frase curta da época para o prompt de imagem (vazia em "contemporary"). Inglês, sem nada explícito. */
export function eraImageShort(era: unknown): string {
  const e = normalizeEra(era);
  return isPeriodEra(e) ? ERA_IMAGE[e].short : "";
}

/**
 * Linha da época para os prompts de imagem (capa, avatares, cena, modo ouvir, íntimas): vestuário, ambiente e luz de
 * época, SEM objetos modernos. Vazia em "contemporary". Não mexe no GOUACHE_STYLE nem nas regras de segurança.
 */
export function eraImageClause(era: unknown): string {
  const e = normalizeEra(era);
  return isPeriodEra(e) ? `Period: ${ERA_IMAGE[e].short}; ${ERA_IMAGE[e].look}.` : "";
}

/** Cenário (`setting`) com a época na frente: o que entra nos prompts que recebem só o lugar (íntimas e cena). Contemporânea: igual. */
export function settingWithEra(setting: string | null | undefined, era: unknown): string {
  const place = (setting ?? "").trim();
  const short = eraImageShort(era);
  if (!short) return place;
  return place ? `${short}, ${place}` : short;
}
