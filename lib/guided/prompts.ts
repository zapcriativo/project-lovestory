// Prazer Guiado: prompts das falas da narradora (texto) e limpeza do que a IA devolve. Puro e testável
// (tests/guided-prompts.test.ts). As regras de segurança são as MESMAS dos contos (SAFETY_RULES e ACTS_CONSENT de
// lib/ai/prompts.ts), repetidas aqui sem mudança; as regras próprias do guiado só somam restrições.

import { ACTS_CONSENT, SAFETY_RULES } from "@/lib/ai/prompts";
import { GUIDED_LINE_COUNTS, GUIDED_TOYS, toyLabel, type GuidedLevel, type GuidedLineKind } from "@/lib/guided/options";

/** Marcas do xAI aceitas no texto das falas (o resto sai na limpeza). */
export const GUIDED_MARKS = ["[breath]", "[sigh]", "[moan]", "[pause]"] as const;
/** No máximo quantos sons ([breath]/[sigh]/[moan]) por fala, para não virar caricatura. */
export const GUIDED_MAX_SOUNDS = 2;

/** Tamanho máximo (caracteres) de cada tipo de fala depois da limpeza. */
export const GUIDED_MAX_CHARS: Record<GuidedLineKind, number> = {
  intro: 520,
  instrucao: 360,
  incentivo: 200,
  brinquedo: 260,
  transicao: 260,
  final: 420,
};

/** Estilo do texto por nível (a mesma gradação dos contos: 1 = leve/média, 2 = intensa). */
export const GUIDED_LEVEL_STYLE: Record<GuidedLevel, string> = {
  1: `Nível 1 (sensual): sugestivo, elegante e quente. SEM baixo calão e SEM termos anatômicos crus (nada de nomes vulgares de genitais nem de atos). Diga o que fazer com clareza, mas por imagens e verbos delicados ("desça beijando até entre as coxas dela", "deixe que ela sinta você por inteiro", "encaixem os corpos devagar").`,
  2: `Nível 2 (explícito): direto e sem rodeios, em português do Brasil coloquial, com baixo calão MODERADO e atos concretos (quem faz o quê, em quem, onde e como). Ex. do tom: "chupa ela devagar, sem pressa", "mete fundo e devagar, olhando nos olhos dela". O palavrão expressa tesão e entrega, nunca desprezo: sem xingamento humilhante e sem exagero.`,
};

/** Quem fala e como (vale para os dois níveis). */
export const GUIDED_VOICE = `Você escreve as falas de uma narradora que guia um casal adulto (um homem e uma mulher) durante o sexo, em tempo real, em áudio. Ela é uma voyeur elegante: gosta de olhar, sente prazer em ver os dois se entregando e deixa isso transparecer na voz ("adoro ver vocês assim", "que delícia de assistir").
Como escrever:
- Frases curtas, no imperativo, faladas para o casal ("vocês": "deitem", "olhem-se"); quando a ordem é para um só, deixe claro para quem ("ele se ajoelha na frente dela", "ela, segure o cabelo dele").
- Ritmo de fala em voz baixa: pontuação natural, reticências para respirar; nada de listas, títulos, emojis, aspas ou nomes próprios.
- Marcas de voz do sintetizador (use com moderação, no máximo ${GUIDED_MAX_SOUNDS} sons por fala): [breath] (respiração), [sigh] (suspiro), [moan] (gemido baixinho de quem está gostando de assistir) e [pause] (pausa curta entre frases). Nenhuma outra marca, tag ou instrução de cena.
- Nunca diga quanto tempo falta nem conte números; não descreva a música nem o aplicativo.`;

/** Regras próprias do Prazer Guiado: só restringem (as SAFETY_RULES continuam valendo por inteiro). */
export const GUIDED_SAFETY = `Regras do Prazer Guiado (somam às obrigatórias, nunca as substituem):
- O casal que ouve é de dois adultos que escolheram juntos esta experiência. Trate os dois como adultos; nunca mencione idade jovem, escola, uniforme ou qualquer coisa que lembre menores.
- Consentimento e cuidado o tempo todo: convide, não obrigue; lembre de vez em quando que podem ir mais devagar, trocar ou parar quando quiserem. Nada de dor, sufocamento/asfixia, tapas fortes, humilhação, coerção ou álcool/drogas.
- Anal só com muito lubrificante, calma, e quando ela quiser e pedir; ele avança só com o sim dela.
- Segurança física: no chuveiro, pé firme e cuidado com o piso; brinquedos só os que o casal tem, limpos e no uso normal.
- Não cite pessoas reais ou famosas, marcas, nem nomes do casal.`;

const SYSTEM = [GUIDED_VOICE, SAFETY_RULES, ACTS_CONSENT, GUIDED_SAFETY].join("\n\n");

export type GuidedActPromptInput = {
  name: string;
  phase: "aquecimento" | "ato";
  description: string;
  /** Brinquedos que combinam (rótulos entram no prompt só como contexto). */
  toys?: readonly string[];
};

type JsonSchema = { name: string; schema: object };

const stringArray = (count: number) => ({ type: "array", items: { type: "string" }, minItems: count, maxItems: count });

export type GuidedLinesPrompt = {
  messages: { role: "system" | "user"; content: string }[];
  jsonSchema: JsonSchema;
};

/** Falas de UM ato (ou passo de aquecimento) num nível: instruções + incentivos. */
export function buildGuidedActLinesPrompt(input: { act: GuidedActPromptInput; level: GuidedLevel; counts?: { instrucao: number; incentivo: number } }): GuidedLinesPrompt {
  const counts = input.counts ?? GUIDED_LINE_COUNTS.act;
  const { act } = input;
  const warmup = act.phase === "aquecimento";
  const user = `Escreva as falas da narradora do Prazer Guiado para este ${warmup ? "passo do aquecimento" : "ato"}.
${warmup ? "Passo do aquecimento" : "Ato"}: ${act.name}
O que acontece (escrito por nós; siga a posição e o clima): ${act.description || act.name}
${warmup ? "No aquecimento o casal ainda está se despindo: não antecipe o sexo, foque no passo." : ""}

${GUIDED_LEVEL_STYLE[input.level]}

Devolva JSON com:
- "instructions": EXATAMENTE ${counts.instrucao} versões diferentes da instrução de abertura (2 a 4 frases, até ${GUIDED_MAX_CHARS.instrucao} caracteres): explica como se posicionar e o que fazer, com o prazer da narradora ao ver. Só UMA delas toca por sessão.
- "encouragements": EXATAMENTE ${counts.incentivo} incentivos curtos e diferentes entre si (1 ou 2 frases, até ${GUIDED_MAX_CHARS.incentivo} caracteres), ditos no meio do ${warmup ? "passo" : "ato"}: ritmo, respiração, olhar, ajustar o movimento, elogio de quem está assistindo.`;
  return {
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: user },
    ],
    jsonSchema: {
      name: "guided_act_lines",
      schema: {
        type: "object",
        properties: { instructions: stringArray(counts.instrucao), encouragements: stringArray(counts.incentivo) },
        required: ["instructions", "encouragements"],
        additionalProperties: false,
      },
    },
  };
}

/** Falas do banco geral num nível: introduções, transições, finais e falas por brinquedo. */
export function buildGuidedPoolLinesPrompt(input: { level: GuidedLevel; counts?: { intro: number; transicao: number; final: number; brinquedo: number } }): GuidedLinesPrompt {
  const counts = input.counts ?? GUIDED_LINE_COUNTS.pool;
  const toys = GUIDED_TOYS.map((t) => `"${t.id}" (${t.label})`).join(", ");
  const user = `Escreva as falas GERAIS da narradora do Prazer Guiado (valem para qualquer sessão).

${GUIDED_LEVEL_STYLE[input.level]}

Devolva JSON com:
- "intros": EXATAMENTE ${counts.intro} introduções diferentes (3 a 5 frases, até ${GUIDED_MAX_CHARS.intro} caracteres): a narradora se apresenta sem dizer o nome, cria o clima, pede que fiquem bem perto, ainda vestidos, e diz que vai guiar os dois e que podem parar quando quiserem.
- "transitions": EXATAMENTE ${counts.transicao} transições curtas (1 ou 2 frases, até ${GUIDED_MAX_CHARS.transicao} caracteres) para mudar de posição sem perder o ritmo, sem citar qual vem.
- "finals": EXATAMENTE ${counts.final} finais (2 a 4 frases, até ${GUIDED_MAX_CHARS.final} caracteres): leva os dois ao clímax no tempo deles e depois ao carinho, ao abraço e ao descanso.
- "toys": para CADA brinquedo (${toys}), EXATAMENTE ${counts.brinquedo} falas (1 ou 2 frases, até ${GUIDED_MAX_CHARS.brinquedo} caracteres) convidando a usar aquele brinquedo no ato em curso, sem citar posição.`;
  const toyProps = Object.fromEntries(GUIDED_TOYS.map((t) => [t.id, stringArray(counts.brinquedo)]));
  return {
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: user },
    ],
    jsonSchema: {
      name: "guided_pool_lines",
      schema: {
        type: "object",
        properties: {
          intros: stringArray(counts.intro),
          transitions: stringArray(counts.transicao),
          finals: stringArray(counts.final),
          toys: { type: "object", properties: toyProps, required: GUIDED_TOYS.map((t) => t.id), additionalProperties: false },
        },
        required: ["intros", "transitions", "finals", "toys"],
        additionalProperties: false,
      },
    },
  };
}

/**
 * Limpa uma fala vinda da IA (ou editada no admin): tira tags HTML/SSML, marcas desconhecidas, aspas e travessões nas
 * pontas, emojis e espaços repetidos; normaliza as marcas aceitas; deixa no máximo GUIDED_MAX_SOUNDS sons; corta no limite
 * do tipo (em fim de frase quando possível). Vazio = "".
 */
export function normalizeGuidedLine(raw: unknown, kind: GuidedLineKind): string {
  if (typeof raw !== "string") return "";
  let t = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\[(\s*)(breath|sigh|moan|pause)(\s*)\]/gi, (_, _a, m: string) => `[${m.toLowerCase()}]`)
    .replace(/\[(?!(?:breath|sigh|moan|pause)\])[^\]]*\]/g, " ")
    .replace(/[\p{Extended_Pictographic}‍️]/gu, "")
    .replace(/\.{3,}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[—–\-"“”«»'*\s]+/, "")
    .replace(/[—–\-"“”«»'*\s]+$/, "")
    .trim();
  let sounds = 0;
  t = t
    .replace(/\[(breath|sigh|moan)\]/g, (m) => (++sounds > GUIDED_MAX_SOUNDS ? "" : m))
    .replace(/(\[pause\]\s*){2,}/g, "[pause] ")
    .replace(/\s+/g, " ")
    .trim();
  const max = GUIDED_MAX_CHARS[kind];
  if (t.length > max) {
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("… "));
    t = (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "")).trim();
  }
  // Só marcas, sem fala: não serve.
  if (!t.replace(/\[(breath|sigh|moan|pause)\]/g, "").replace(/[\s.,!?…]/g, "")) return "";
  return t;
}

export type GeneratedGuidedLine = { kind: GuidedLineKind; toy: string | null; text: string };

/**
 * Nível 1 (sensual) não pode ter baixo calão nem nome cru/anatômico de genitais e atos. A IA às vezes escorrega; esta
 * lista barata (palavra inteira, sem acento, com as flexões comuns) pega o grosso. Não substitui a revisão humana.
 */
const LEVEL1_FORBIDDEN = new RegExp(
  `\\b(${[
    "buceta\\w*", "boceta\\w*", "xoxota\\w*", "xereca\\w*", "perereca\\w*", "grelo\\w*",
    "pica", "picas", "picao", "piroca\\w*", "caralh\\w*", "rola", "rolas", "pau", "paus", "cacete\\w*", "pinto", "pintos", "bilau\\w*", "jeba\\w*",
    "porra\\w*", "fod\\w*", "foda\\w*", "trepa\\w*", "trepar", "puta\\w*", "putinha\\w*", "vadia\\w*", "cu", "cus", "cuzinho\\w*", "rabo\\w*",
    "chupa\\w*", "chupe\\w*", "chupou", "mete", "metes", "meter", "metendo", "meteu", "socar", "soca", "socando", "punheta\\w*", "siririca\\w*",
    "penis", "vagina\\w*", "vulva\\w*", "clitoris", "clitoriano\\w*", "anus", "anal", "glande\\w*", "testicul\\w*", "escroto\\w*",
  ].join("|")})\\b`,
  "i",
);

const stripAccents = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");

/** A fala tem palavra proibida no nível 1? (sempre false no nível 2). */
export function violatesGuidedLevel(text: string, level: GuidedLevel): boolean {
  if (level !== 1) return false;
  return LEVEL1_FORBIDDEN.test(stripAccents(text.replace(/\[(breath|sigh|moan|pause)\]/g, " ")).toLowerCase());
}

/** Separa as falas aceitas das que violam o nível (descartadas na geração e contadas em `rejected`). */
export function filterGuidedLevel<T extends { text: string }>(lines: readonly T[], level: GuidedLevel): { kept: T[]; rejected: T[] } {
  const kept: T[] = [];
  const rejected: T[] = [];
  for (const l of lines) (violatesGuidedLevel(l.text, level) ? rejected : kept).push(l);
  return { kept, rejected };
}

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Falas de um ato a partir do JSON da IA (já parseado), limpas e sem repetidas. */
export function parseGuidedActLines(raw: unknown): GeneratedGuidedLine[] {
  const r = (raw ?? {}) as { instructions?: unknown; encouragements?: unknown };
  return dedupe([
    ...listOf(r.instructions).map((t) => ({ kind: "instrucao" as const, toy: null, text: normalizeGuidedLine(t, "instrucao") })),
    ...listOf(r.encouragements).map((t) => ({ kind: "incentivo" as const, toy: null, text: normalizeGuidedLine(t, "incentivo") })),
  ]);
}

/** Falas do banco geral a partir do JSON da IA (já parseado). Brinquedo desconhecido é ignorado. */
export function parseGuidedPoolLines(raw: unknown): GeneratedGuidedLine[] {
  const r = (raw ?? {}) as { intros?: unknown; transitions?: unknown; finals?: unknown; toys?: Record<string, unknown> };
  const toys = r.toys && typeof r.toys === "object" ? r.toys : {};
  return dedupe([
    ...listOf(r.intros).map((t) => ({ kind: "intro" as const, toy: null, text: normalizeGuidedLine(t, "intro") })),
    ...listOf(r.transitions).map((t) => ({ kind: "transicao" as const, toy: null, text: normalizeGuidedLine(t, "transicao") })),
    ...listOf(r.finals).map((t) => ({ kind: "final" as const, toy: null, text: normalizeGuidedLine(t, "final") })),
    ...GUIDED_TOYS.flatMap((toy) => listOf(toys[toy.id]).map((t) => ({ kind: "brinquedo" as const, toy: toy.id as string, text: normalizeGuidedLine(t, "brinquedo") }))),
  ]);
}

function dedupe(lines: GeneratedGuidedLine[]): GeneratedGuidedLine[] {
  const seen = new Set<string>();
  return lines.filter((l) => {
    const key = `${l.kind}|${l.toy ?? ""}|${l.text.toLowerCase()}`;
    if (!l.text || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Rótulo humano de um brinquedo (re-exportado para as telas de admin). */
export { toyLabel };
