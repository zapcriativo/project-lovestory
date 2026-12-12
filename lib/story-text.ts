// Markdown mínimo e seguro para o texto das histórias (sem HTML cru):
// parágrafos, "## título", *itálico*, **negrito**, "---" como separador de cena
// e {{asset:<uuid>}} para imagem/áudio de cena.

import { builtinProfileCode, dialogueStyleFor, languageProfile, wordsPerMinuteFor, type DialogueStyle } from "@/lib/ai/languages";

export type Inline = { text: string; em?: boolean; strong?: boolean };
export type Block =
  | { type: "p"; parts: Inline[] }
  | { type: "h2"; text: string }
  | { type: "hr" }
  | { type: "asset"; id: string };

const ASSET_RE = /^\{\{asset:([0-9a-f-]{36})\}\}$/i;

export function parseInline(text: string): Inline[] {
  const parts: Inline[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) parts.push({ text: text.slice(last, m.index) });
    const token = m[0];
    if (token.startsWith("**")) parts.push({ text: token.slice(2, -2), strong: true });
    else parts.push({ text: token.slice(1, -1), em: true });
    last = m.index! + token.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function parseStoryText(body: string): Block[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map<Block>((chunk) => {
      if (/^-{3,}$/.test(chunk) || chunk === "***") return { type: "hr" };
      const asset = chunk.match(ASSET_RE);
      if (asset) return { type: "asset", id: asset[1].toLowerCase() };
      if (chunk.startsWith("## ")) return { type: "h2", text: chunk.slice(3).trim() };
      return { type: "p", parts: parseInline(chunk.replace(/\n/g, " ")) };
    });
}

/** Espelho de public.count_words (o banco grava stories.word_count com a versão SQL). */
export function countWords(body: string): number {
  const cleaned = body.replace(/\{\{asset:[^}]+\}\}/g, " ").replace(/[#*_-]/g, " ").trim();
  return cleaned ? cleaned.split(/\s+/).length : 0;
}

// --- Duração ------------------------------------------------------------------------------

/** Ritmo médio de narração em pt-BR (padrão) usado para converter duração alvo em palavras (e vice-versa). Outros idiomas: wordsPerMinuteFor (lib/ai/languages.ts). */
export const WORDS_PER_MINUTE = 150;

/** Durações oferecidas no gerador (minutos de narração). */
export const DURATION_OPTIONS = [5, 10, 15, 20, 30] as const;

/** Palavras para `minutes` minutos de narração no idioma (padrão pt-BR: 150 por minuto). */
export function wordsForMinutes(minutes: number, language?: string | null): number {
  return Math.round(Math.max(0, minutes) * (language ? wordsPerMinuteFor(language) : WORDS_PER_MINUTE));
}

/** Minutos de narração estimados para um texto (mínimo 1 quando há texto). */
export function minutesForWords(words: number, language?: string | null): number {
  return words > 0 ? Math.max(1, Math.round(words / (language ? wordsPerMinuteFor(language) : WORDS_PER_MINUTE))) : 0;
}

// --- Amostra (plano grátis) ---------------------------------------------------------------
// Espelho de public.story_sample_cut / story_text_weight (migration 20261207000000). Quem decide
// é o banco (coluna gerada story_contents.sample); isto serve para o admin pré-visualizar o corte
// e para os testes. Mudou aqui? Mude lá (migration nova) e nos testes de banco.

/** Fração do texto que o plano grátis lê. */
export const SAMPLE_FRACTION = 0.25;

const SCENE_BREAK = /^(-{3,}|\*\*\*)$/;

/** Blocos do texto (separados por linha em branco), sem vazios e sem marcadores {{asset:...}}. */
export function textChunks(body: string): string[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((c) => c.trim())
    .filter((c) => c && !ASSET_RE.test(c));
}

/** "Peso" do texto: soma dos caracteres dos blocos. */
export function textWeight(body: string): number {
  return textChunks(body).reduce((sum, c) => sum + c.length, 0);
}

/**
 * Amostra do texto: do início até o fim de parágrafo mais próximo de `fraction` (mínimo 1 parágrafo),
 * sem imagens/áudios e sem separador de cena no fim. Texto de um parágrafo só: corta no último fim de
 * frase antes do alvo (ou no último espaço). `ratio` = parte do texto completo que a amostra cobre.
 */
export function sampleCut(body: string, fraction = SAMPLE_FRACTION): { sample: string; ratio: number } {
  const chunks = textChunks(body);
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  if (!total) return { sample: "", ratio: 0 };
  const target = total * fraction;

  let sample: string;
  if (chunks.length === 1) {
    const limit = Math.floor(target);
    const text = chunks[0];
    sample =
      text.slice(0, limit + 1).match(/^([\s\S]*[.!?…]["”»]?)\s/)?.[1] ||
      text.slice(0, limit).match(/^([\s\S]*\S)\s/)?.[1] ||
      text.slice(0, limit);
  } else {
    let cum = 0;
    let prev = 0;
    let k = chunks.length;
    for (let i = 0; i < chunks.length; i++) {
      cum += chunks[i].length;
      if (cum >= target) {
        k = i > 0 && target - prev < cum - target ? i : i + 1;
        break;
      }
      prev = cum;
    }
    while (k > 1 && SCENE_BREAK.test(chunks[k - 1])) k--;
    sample = chunks.slice(0, k).join("\n\n");
  }
  return { sample, ratio: Math.min(1, textWeight(sample) / total) };
}

/** Texto corrido para narração: sem marcações, assets nem separadores. */
export function plainTextForNarration(body: string): string {
  return parseStoryText(body)
    .flatMap((b) => (b.type === "p" ? [b.parts.map((p) => p.text).join("")] : b.type === "h2" ? [b.text] : []))
    .join("\n\n");
}

/** Quebra o texto em pedaços de até `max` caracteres, respeitando parágrafos e frases. */
export function splitForTts(text: string, max: number): string[] {
  const chunks: string[] = [];
  let current = "";
  const add = (piece: string, joiner: string) => {
    if (!current) current = piece;
    else if ((current + joiner + piece).length <= max) current += joiner + piece;
    else {
      chunks.push(current);
      current = piece;
    }
  };

  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  for (const paragraph of paragraphs) {
    // Parágrafo maior que o limite: quebra por frases.
    const sentences =
      paragraph.length > max
        ? (paragraph.match(/[^.!?…]+[.!?…]+["”»]?|[^.!?…]+$/g) ?? [paragraph]).map((s) => s.trim()).filter(Boolean)
        : [paragraph];
    sentences.forEach((sentence, i) => {
      if (sentence.length > max) {
        if (current) chunks.push(current);
        current = "";
        for (let j = 0; j < sentence.length; j += max) chunks.push(sentence.slice(j, j + max).trim());
        return;
      }
      add(sentence, i === 0 ? "\n\n" : " ");
    });
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Insere {{asset:id}} depois do parágrafo em `fraction` do texto (ex.: 1/3). */
export function insertAssetMarker(body: string, assetId: string, fraction = 1 / 3): string {
  const chunks = body.replace(/\r\n/g, "\n").split(/\n\s*\n/);
  const paragraphs = chunks.map((c, i) => ({ c, i })).filter(({ c }) => !/^\{\{asset:|^-{3,}$/.test(c.trim()));
  const target = paragraphs[Math.max(0, Math.min(paragraphs.length - 1, Math.round(paragraphs.length * fraction) - 1))];
  const at = target ? target.i + 1 : chunks.length;
  chunks.splice(at, 0, `{{asset:${assetId}}}`);
  return chunks.join("\n\n");
}

export function assetIds(body: string): string[] {
  return parseStoryText(body).flatMap((b) => (b.type === "asset" ? [b.id] : []));
}

// --- Segmentação por falante (narração com várias vozes) -----------------------------------
// Função pura: não altera o texto salvo da história; só decide quem "fala" cada trecho.

export type NarrationCast = { name: string; gender?: "f" | "m" | null };

export type NarrationSegment = {
  id: number;
  /** Nome da personagem que fala; null = narrador. */
  speaker: string | null;
  kind: "speech" | "narration";
  /** Texto a ser lido (sem travessão inicial nem marcações). */
  text: string;
  /** Pausa depois do trecho: fim de parágrafo ou de cena (troca de cena `---`). */
  breakAfter: "none" | "paragraph" | "scene";
  /** Fala sem falante identificado pelas heurísticas (candidata à resolução por IA). */
  ambiguous?: boolean;
  /** Índice do parágrafo de origem (mesma numeração de storyParagraphs). */
  paragraph?: number;
};

const ELOCUTION_VERBS = [
  "disse", "falou", "perguntou", "respondeu", "sussurrou", "murmurou", "gemeu", "gritou", "exclamou", "completou",
  "continuou", "acrescentou", "retrucou", "insistiu", "pediu", "suspirou", "provocou", "riu", "sorriu", "confessou",
  "admitiu", "explicou", "comentou", "ordenou", "implorou", "balbuciou", "rebateu", "emendou", "cochichou", "declarou",
  "ofegou", "interrompeu", "brincou", "avisou", "alertou", "chamou", "indagou", "questionou", "soltou", "devolveu",
];
const VERB_RE = new RegExp(`\\b(${ELOCUTION_VERBS.join("|")})\\b`);

/** Verbos de elocução do idioma (pt-BR: a lista acima; es/fr: lib/ai/languages.ts; en usa aspas e não precisa). */
function verbRegex(lang: string): RegExp | null {
  const builtin = builtinProfileCode(lang);
  if (!builtin || builtin === "pt-BR") return VERB_RE;
  const verbs = languageProfile(lang).speechVerbs;
  return verbs.length ? new RegExp(`(?<![a-z])(${verbs.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z])`) : null;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const DASH_START = /^[—–]\s*/;
const DASH_SPLIT = /\s[—–]\s|\s[—–]$/;
// Raya do espanhol: abre uma marcação do narrador logo depois da fala (" —dijo Marina—") e a fecha colada na pontuação
// ("—, quiero") ou no fim do parágrafo.
const ES_DASH_SPLIT = /\s+[—–]\s*|[—–]\s*(?=[,.;:!?…])|[—–]\s*$/;

type Named = { key: string; name: string; gender: "f" | "m" | null };

function castIndex(cast: NarrationCast[]): Named[] {
  const firstCount = new Map<string, number>();
  for (const c of cast) {
    const k = fold(c.name.trim().split(/\s+/)[0] ?? "");
    firstCount.set(k, (firstCount.get(k) ?? 0) + 1);
  }
  return cast.map((c) => {
    const first = fold(c.name.trim().split(/\s+/)[0] ?? "");
    // Primeiro nome repetido no elenco: só o nome completo identifica.
    return { key: (firstCount.get(first) ?? 0) > 1 ? fold(c.name.trim()) : first, name: c.name, gender: c.gender ?? null };
  });
}

/** Pronomes de 3ª pessoa do idioma como regex Unicode (sobre o texto em minúsculas, sem tirar acento). */
function pronounRegex(lang: string): { f: RegExp; m: RegExp } {
  const { f, m } = languageProfile(lang).pronouns;
  const re = (word: string) => new RegExp(`(^|[^\\p{L}])(${word})(?![\\p{L}])`, "u");
  return { f: re(f), m: re(m) };
}

/** Pronome e verbos de elocução da 1ª pessoa do idioma (o "eu" do texto narrado por uma personagem). */
function firstPersonRegex(lang: string): { pronoun: RegExp; verbs: RegExp | null } {
  const { pronoun, verbs } = languageProfile(lang).firstPerson;
  return {
    pronoun: new RegExp(`(^|[^\\p{L}])(${pronoun.toLowerCase()})(?![\\p{L}])`, "u"),
    verbs: verbs.length ? new RegExp(`(?<![a-z])(${verbs.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z])`) : null,
  };
}

/** Posição do "eu" (pronome ou verbo de elocução na 1ª pessoa) na marcação, ou -1. */
function firstPersonAt(tag: string, lang: string): number {
  const re = firstPersonRegex(lang);
  const pronoun = re.pronoun.exec(tag.toLowerCase());
  const verb = re.verbs?.exec(fold(tag));
  const at = [pronoun ? pronoun.index + (pronoun[1]?.length ?? 0) : -1, verb ? verb.index : -1].filter((n) => n >= 0);
  return at.length ? Math.min(...at) : -1;
}

/**
 * Quem é o sujeito da fala numa "marcação" (trecho de narração entre travessões). `narrator`: texto em 1ª pessoa, o
 * "eu" ("— Vem — eu disse") resolve para a narradora (sem a opção, nada muda).
 */
function findSpeaker(tag: string, people: Named[], recent: string[], lang = "pt-BR", narrator?: string): string | null {
  const text = fold(tag);
  let best: { at: number; name: string | null; pronoun?: "f" | "m" } | null = null;
  for (const p of people) {
    const m = new RegExp(`(^|[^a-z])${p.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).exec(text);
    if (m && (!best || m.index < best.at)) best = { at: m.index, name: p.name };
  }
  const re = pronounRegex(lang);
  const lower = tag.toLowerCase();
  const fm = re.f.exec(lower);
  const mm = re.m.exec(lower);
  const pronoun = fm && mm ? (fm.index <= mm.index ? { index: fm.index, g: "f" as const } : { index: mm.index, g: "m" as const }) : fm ? { index: fm.index, g: "f" as const } : mm ? { index: mm.index, g: "m" as const } : null;
  if (pronoun && (!best || pronoun.index < best.at)) best = { at: pronoun.index, name: null, pronoun: pronoun.g };
  if (narrator) {
    const me = firstPersonAt(tag, lang);
    if (me >= 0 && (!best || me < best.at)) return narrator;
  }
  if (!best) return null;
  if (best.name) return best.name;
  const matches = people.filter((p) => p.gender === best!.pronoun);
  if (matches.length === 1) return matches[0].name;
  // Mais de uma do mesmo gênero: a que falou há menos tempo, se for uma só entre as recentes.
  const recentMatch = recent.map((r) => matches.find((m) => m.name === r)).find(Boolean);
  return matches.length > 1 && recentMatch ? recentMatch.name : null;
}

function looksLikeTag(piece: string, people: Named[], lang = "pt-BR", firstPerson = false): boolean {
  const text = fold(piece).trim();
  const head = text.split(/\s+/).slice(0, 4).join(" ");
  const verbs = verbRegex(lang);
  if (verbs?.test(head)) return true;
  if (firstPerson && firstPersonAt(head, lang) >= 0) return true;
  if (/^[a-z]/.test(piece.trim())) return true; // continuação em minúscula depois da fala: é marcação
  const first = text.match(/^([a-z]+)(,?)\s+([a-z]+)/);
  if (first && !first[2]) {
    const re = pronounRegex(lang);
    const subject = re.f.test(first[1]) || re.m.test(first[1]) || people.some((p) => p.key.split(" ")[0] === first[1]) || (firstPerson && firstPersonAt(first[1], lang) >= 0);
    return subject && !/[?!]/.test(text.slice(0, 40));
  }
  return false;
}

export type DialoguePiece = { kind: "speech" | "narration"; text: string };

// Falas entre aspas: “…” e "…" (inglês), « … » (francês; com espaço comum, fino ou inseparável dentro).
const QUOTE_RE: Record<"quotes-en" | "quotes-fr", RegExp> = {
  "quotes-en": /“([^”]*)”|"([^"]*)"/g,
  "quotes-fr": /«[\s\u00A0\u202F]*([^»]*?)[\s\u00A0\u202F]*»/g,
};
const QUOTE_START: Record<"quotes-en" | "quotes-fr", RegExp> = { "quotes-en": /^["“]/, "quotes-fr": /^«/ };

/** Narração que sobra entre as aspas: sem espaços e pontuação soltos nas pontas. */
const cleanNarrationPiece = (s: string) => s.replace(/^[\s,;:.\-—–]+/, "").replace(/[\s\-—–]+$/, "").trim();

/**
 * Divide um parágrafo escrito com aspas em falas e narração: o que está entre aspas é fala; o resto é narração
 * ("Come here," Marina said, "now."). `strict`: só trata como diálogo o parágrafo que COMEÇA com aspas (texto novo,
 * onde cada fala abre um parágrafo); sem `strict` (parágrafo traduzido de um que tinha fala), qualquer parágrafo com
 * trecho entre aspas. Devolve null se não houver fala.
 */
function quotedPieces(paragraph: string, style: "quotes-en" | "quotes-fr", strict: boolean): DialoguePiece[] | null {
  const text = paragraph.trim();
  if (strict && !QUOTE_START[style].test(text)) return null;
  const re = new RegExp(QUOTE_RE[style].source, "g");
  const pieces: DialoguePiece[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const before = cleanNarrationPiece(text.slice(last, m.index));
    if (before) pieces.push({ kind: "narration", text: before });
    const inner = (m[1] ?? m[2] ?? "").trim();
    if (inner) pieces.push({ kind: "speech", text: inner });
    last = m.index! + m[0].length;
  }
  const after = cleanNarrationPiece(text.slice(last));
  if (after) pieces.push({ kind: "narration", text: after });
  return pieces.some((p) => p.kind === "speech") ? pieces : null;
}

/**
 * Pedaços de fala/narração de um parágrafo de diálogo no estilo do idioma, ou null se o parágrafo não é diálogo.
 * Estilos com travessão/raya: parágrafo iniciado por ele; a marcação do narrador (verbo de elocução ou continuação em
 * minúscula) vem entre travessões. Estilos com aspas: ver quotedPieces.
 */
export function splitDialogueParagraph(paragraph: string, lang = "pt-BR", opts: { strict?: boolean; people?: Named[]; firstPerson?: boolean } = {}): DialoguePiece[] | null {
  const style: DialogueStyle = dialogueStyleFor(lang);
  const strict = opts.strict ?? true;
  if (style === "quotes-en" || style === "quotes-fr") return quotedPieces(paragraph, style, strict);
  const dash = DASH_START.test(paragraph);
  // Tradução (não estrito): o parágrafo pode ter fala sem abrir com travessão ("Disse Marina: —Ven.") → só o começo vale aqui.
  if (!dash) return null;
  const splitter = style === "dash-es" ? ES_DASH_SPLIT : DASH_SPLIT;
  const pieces = paragraph
    .replace(DASH_START, "")
    .split(splitter)
    .map((s) => (style === "dash-es" ? s.replace(/^[,.;:!?…]+\s*/, "") : s).trim())
    .filter(Boolean);
  const people = opts.people ?? [];
  const parts: DialoguePiece[] = [];
  let previousWasSpeech = false;
  for (const piece of pieces) {
    const isTag: boolean = previousWasSpeech && looksLikeTag(piece, people, lang, opts.firstPerson);
    parts.push({ kind: isTag ? "narration" : "speech", text: piece });
    previousWasSpeech = !isTag;
  }
  return parts;
}

/**
 * Quebra o texto em trechos de narrador e de fala, cada um com seu falante.
 * Fala = parágrafo de diálogo no estilo do idioma (travessão no pt-BR; raya no es; aspas no en e no fr). Falante: pelo
 * nome/pronome na marcação ("— Vem — disse Marina"); sem marcação, alterna entre os dois últimos falantes; sem pista,
 * fica `ambiguous` (narrador por padrão). `lang` = idioma do TEXTO (padrão pt-BR).
 */
export function segmentForNarration(body: string, cast: NarrationCast[], lang = "pt-BR", opts: { narratorName?: string } = {}): NarrationSegment[] {
  // 1ª pessoa: o "eu" da marcação resolve para a narradora (só se ela está no elenco falante).
  const narrator = opts.narratorName && cast.some((c) => fold(c.name) === fold(opts.narratorName!)) ? cast.find((c) => fold(c.name) === fold(opts.narratorName!))!.name : undefined;
  const people = castIndex(cast);
  const segments: NarrationSegment[] = [];
  const history: string[] = []; // falantes distintos, o mais recente primeiro
  let lastWasDialogue = false;

  const push = (s: Omit<NarrationSegment, "id" | "breakAfter">) => segments.push({ ...s, id: segments.length, breakAfter: "none" });
  const touch = (name: string) => {
    const at = history.indexOf(name);
    if (at !== -1) history.splice(at, 1);
    history.unshift(name);
  };

  let paragraphIndex = -1;
  for (const block of parseStoryText(body)) {
    if (block.type === "hr") {
      if (segments.length) segments[segments.length - 1].breakAfter = "scene";
      lastWasDialogue = false;
      continue;
    }
    if (block.type === "asset") continue;
    const paragraph = (block.type === "h2" ? block.text : block.parts.map((p) => p.text).join("")).trim();
    if (!paragraph) continue;
    paragraphIndex++;
    const start = segments.length;

    const parts = block.type === "p" ? splitDialogueParagraph(paragraph, lang, { strict: true, people, firstPerson: Boolean(narrator) }) : null;
    if (parts) {
      let speaker: string | null = null;
      for (const part of parts) {
        if (part.kind === "narration") speaker = findSpeaker(part.text, people, history, lang, narrator) ?? speaker;
      }
      let ambiguous = false;
      if (!speaker) {
        if (lastWasDialogue && history.length >= 2) speaker = history[1];
        else if (lastWasDialogue && history.length === 1 && people.length === 2) speaker = people.find((p) => p.name !== history[0])?.name ?? null;
        else if (people.length === 1) speaker = people[0].name;
        ambiguous = !speaker;
      }
      if (speaker) touch(speaker);
      for (const part of parts) {
        if (part.kind === "narration") push({ speaker: null, kind: "narration", text: part.text });
        else push({ speaker, kind: "speech", text: part.text, ...(ambiguous ? { ambiguous: true } : {}) });
      }
      lastWasDialogue = true;
    } else {
      push({ speaker: null, kind: "narration", text: paragraph });
      lastWasDialogue = false;
    }
    if (segments.length > start) segments[segments.length - 1].breakAfter = "paragraph";
    for (let i = start; i < segments.length; i++) segments[i].paragraph = paragraphIndex;
  }
  return segments;
}

/**
 * Narração com UMA voz só (a narradora; decisão do beta, dez/2026): um segmento de narração por parágrafo, sem falantes,
 * na mesma numeração de storyParagraphs. Serve ao original e à tradução (mesmos parágrafos); a pausa depois do
 * parágrafo é a do texto (`---` vira troca de cena).
 */
export function segmentNarratorOnly(body: string): NarrationSegment[] {
  const segments: NarrationSegment[] = [];
  let paragraphIndex = -1;
  for (const block of parseStoryText(body)) {
    if (block.type === "hr") {
      if (segments.length) segments[segments.length - 1].breakAfter = "scene";
      continue;
    }
    if (block.type === "asset") continue;
    const text = (block.type === "h2" ? block.text : block.parts.map((p) => p.text).join("")).trim();
    if (!text) continue;
    paragraphIndex++;
    segments.push({ id: segments.length, speaker: null, kind: "narration", text, breakAfter: "paragraph", paragraph: paragraphIndex });
  }
  return segments;
}

/**
 * Divisão falante/narrador de uma TRADUÇÃO: reusa a segmentação do ORIGINAL por índice de parágrafo (a tradução tem os
 * mesmos parágrafos, na mesma ordem), em vez de depender da pontuação e dos verbos de elocução do idioma novo.
 *  - parágrafo só de narração no original → o parágrafo traduzido inteiro é narração;
 *  - parágrafo com fala → a tradução é dividida pela convenção de diálogo do idioma dela; os falantes vêm do original
 *    (par a par quando o número de falas bate; senão, o falante da primeira fala do original em todas);
 *  - fala que o idioma novo não deixa separar: se o original era só fala, o parágrafo todo é fala do mesmo falante;
 *    se era misto, vai tudo para o narrador (nunca atribui a voz errada);
 *  - a pausa depois do parágrafo (`breakAfter`, inclusive troca de cena) é a do original.
 * `originalSegments` = segmentForNarration do texto original (já com falantes ambíguos resolvidos, se foi o caso).
 */
export function segmentTranslationByParagraph(
  translatedBody: string,
  originalSegments: readonly NarrationSegment[],
  cast: NarrationCast[],
  lang: string,
): NarrationSegment[] {
  const people = castIndex(cast);
  const paragraphs = parseStoryText(translatedBody)
    .map((b) => (b.type === "p" ? { kind: "p" as const, text: b.parts.map((p) => p.text).join("").trim() } : b.type === "h2" ? { kind: "h2" as const, text: b.text.trim() } : null))
    .filter((b): b is { kind: "p" | "h2"; text: string } => Boolean(b && b.text));
  const out: NarrationSegment[] = [];
  paragraphs.forEach((para, index) => {
    const origin = originalSegments.filter((s) => s.paragraph === index);
    const breakAfter = origin.length ? origin[origin.length - 1].breakAfter : "paragraph";
    const originSpeech = origin.filter((s) => s.kind === "speech");
    const start = out.length;
    const push = (s: Omit<NarrationSegment, "id" | "breakAfter" | "paragraph">) => out.push({ ...s, id: 0, breakAfter: "none", paragraph: index });

    const pieces = originSpeech.length && para.kind === "p" ? splitDialogueParagraph(para.text, lang, { strict: false, people }) : null;
    if (pieces) {
      const speechPieces = pieces.filter((p) => p.kind === "speech");
      let k = 0;
      for (const piece of pieces) {
        if (piece.kind === "narration") {
          push({ speaker: null, kind: "narration", text: piece.text });
          continue;
        }
        const source = speechPieces.length === originSpeech.length ? originSpeech[k] : originSpeech[0];
        k++;
        push({ speaker: source.speaker, kind: "speech", text: piece.text, ...(source.ambiguous ? { ambiguous: true } : {}) });
      }
    } else if (originSpeech.length && origin.every((s) => s.kind === "speech")) {
      // O original era só fala (um falante): a tradução inteira é a fala, sem as aspas/travessão das pontas.
      push({ speaker: originSpeech[0].speaker, kind: "speech", text: para.text.replace(/^[—–"“«\s]+/, "").replace(/[”»"\s]+$/, ""), ...(originSpeech[0].ambiguous ? { ambiguous: true } : {}) });
    } else {
      push({ speaker: null, kind: "narration", text: para.text });
    }
    if (out.length > start) out[out.length - 1].breakAfter = breakAfter;
  });
  return out.map((s, id) => ({ ...s, id }));
}

/**
 * Parágrafos de texto da história, em ordem (títulos "##" contam; separadores e {{asset:...}} não), sem
 * marcações. É a numeração usada na análise da cena íntima e em NarrationSegment.paragraph.
 */
export function storyParagraphs(body: string): string[] {
  return parseStoryText(body)
    .map((b) => (b.type === "p" ? b.parts.map((p) => p.text).join("") : b.type === "h2" ? b.text : ""))
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Insere {{asset:id}} logo depois do parágrafo de texto de índice `paragraph` (numeração de storyParagraphs).
 * Índice fora do texto: vai para o fim.
 */
export function insertAssetAfterParagraph(body: string, assetId: string, paragraph: number): string {
  const chunks = body.replace(/\r\n/g, "\n").split(/\n\s*\n/);
  let seen = -1;
  let at = chunks.length;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i].trim();
    if (!c || ASSET_RE.test(c) || /^(-{3,}|\*\*\*)$/.test(c)) continue;
    const blocks = parseStoryText(c);
    const text = blocks[0]?.type === "p" ? blocks[0].parts.map((p) => p.text).join("").trim() : blocks[0]?.type === "h2" ? blocks[0].text : "";
    if (!text) continue;
    seen++;
    if (seen === paragraph) {
      at = i + 1;
      break;
    }
  }
  chunks.splice(at, 0, `{{asset:${assetId}}}`);
  return chunks.join("\n\n");
}

/** Quantos parágrafos de texto (numeração de storyParagraphs) a amostra grátis cobre. */
export function sampleParagraphCount(body: string, fraction = SAMPLE_FRACTION): number {
  return storyParagraphs(sampleCut(body, fraction).sample).length;
}

/**
 * Marcadores {{asset:id}} do texto em ordem de aparição, cada um com o índice (numeração de storyParagraphs)
 * do parágrafo logo antes dele (-1 = antes do 1º parágrafo). Ids em minúsculas.
 */
export function assetPositions(body: string): { id: string; afterParagraph: number }[] {
  const chunks = body.replace(/\r\n/g, "\n").split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean);
  const out: { id: string; afterParagraph: number }[] = [];
  let seen = -1;
  for (const c of chunks) {
    const asset = c.match(ASSET_RE);
    if (asset) {
      out.push({ id: asset[1].toLowerCase(), afterParagraph: seen });
      continue;
    }
    if (/^(-{3,}|\*\*\*)$/.test(c)) continue;
    if (storyParagraphs(c).length) seen++;
  }
  return out;
}

/**
 * Imagem íntima do casal, na ordem do texto (leve/média e histórias antigas: 1; intensa: até 2). A posição é
 * a do marcador {{asset:id}} no texto: `afterParagraph` = índice do parágrafo de texto (numeração de
 * storyParagraphs, sem contar separadores e marcadores) logo antes da imagem. `order` começa em 1.
 */
export type ReaderIntimateImage = { assetId: string; url: string; caption: string | null; afterParagraph: number; order: number };

/**
 * Imagens íntimas (assets com `intimate: true`) que têm marcador no texto, em ordem de aparição. Asset sem
 * marcador fica de fora (o leitor não teria onde mostrar).
 */
export function orderIntimateImages(
  body: string,
  assets: Record<string, { url: string; caption: string | null; intimate?: boolean }>,
): ReaderIntimateImage[] {
  const byId = new Map(Object.entries(assets).map(([id, a]) => [id.toLowerCase(), { id, a }]));
  return assetPositions(body)
    .flatMap(({ id, afterParagraph }) => {
      const found = byId.get(id);
      return found?.a.intimate ? [{ assetId: found.id, url: found.a.url, caption: found.a.caption, afterParagraph }] : [];
    })
    .map((img, i) => ({ ...img, order: i + 1 }));
}

/** Índice (numeração de storyParagraphs) do parágrafo logo antes de um {{asset:id}}; -1 se não achar. */
export function paragraphBeforeAsset(body: string, assetId: string): number {
  const chunks = body.replace(/\r\n/g, "\n").split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean);
  let seen = -1;
  for (const c of chunks) {
    const asset = c.match(ASSET_RE);
    if (asset) {
      if (asset[1].toLowerCase() === assetId.toLowerCase()) return seen;
      continue;
    }
    if (/^(-{3,}|\*\*\*)$/.test(c)) continue;
    if (storyParagraphs(c).length) seen++;
  }
  return -1;
}

// --- Tradução com blocos alinhados -------------------------------------------------------------
// Contrato (idiomas): a tradução tem EXATAMENTE os mesmos blocos do original, na mesma ordem (`##`, `---`, `{{asset:...}}`
// e parágrafos), para que imagens, plano do modo ouvir, plano do ambiente e cena principal (tudo por índice de parágrafo)
// valham em todos os idiomas. A IA só traduz o TEXTO dos parágrafos; a estrutura é remontada daqui, nunca confiada a ela.

export type TextBlock =
  | { kind: "p"; raw: string; text: string }
  | { kind: "h2"; raw: string; text: string }
  | { kind: "hr"; raw: string }
  | { kind: "asset"; raw: string; id: string };

/** Blocos do texto na ordem, com o texto original de cada um (mesmo critério de parseStoryText; vazios ficam de fora). */
export function storyBlocks(body: string): TextBlock[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map<TextBlock>((chunk) => {
      if (/^-{3,}$/.test(chunk) || chunk === "***") return { kind: "hr", raw: chunk };
      const asset = chunk.match(ASSET_RE);
      if (asset) return { kind: "asset", raw: chunk, id: asset[1].toLowerCase() };
      if (chunk.startsWith("## ")) return { kind: "h2", raw: chunk, text: chunk.slice(3).trim() };
      return { kind: "p", raw: chunk, text: chunk.replace(/\n/g, " ") };
    });
}

/** Assinatura da estrutura: ["p", "h2", "hr", "asset:<id>", ...]. Duas versões do texto são alinhadas se as assinaturas são iguais. */
export function blockSignature(body: string): string[] {
  return storyBlocks(body).map((b) => (b.kind === "asset" ? `asset:${b.id}` : b.kind));
}

/** Parágrafos a traduzir (blocos `p` e `h2`, com o markdown de itálico e negrito inteiro), na ordem. */
export function translatableParagraphs(body: string): string[] {
  return storyBlocks(body).flatMap((b) => (b.kind === "p" || b.kind === "h2" ? [b.text] : []));
}

/**
 * Remonta o texto traduzido sobre a estrutura do original: cada `p`/`h2` recebe o parágrafo traduzido correspondente (na
 * ordem de `translatableParagraphs`); `---` e `{{asset:...}}` ficam como estão. Quebras de linha dentro do parágrafo viram
 * espaço (um parágrafo traduzido nunca vira dois). `null` se `translated` não tem exatamente um item por parágrafo.
 */
export function rebuildTranslatedBody(original: string, translated: readonly string[]): string | null {
  const blocks = storyBlocks(original);
  if (blocks.filter((b) => b.kind === "p" || b.kind === "h2").length !== translated.length) return null;
  let k = 0;
  const chunks = blocks.map((b) => {
    if (b.kind === "hr" || b.kind === "asset") return b.raw;
    const text = String(translated[k++] ?? "").replace(/\s*\n\s*/g, " ").trim();
    return b.kind === "h2" ? `## ${text.replace(/^#+\s*/, "")}` : text;
  });
  return chunks.join("\n\n");
}

export type AlignmentCheck = { ok: true } | { ok: false; reason: "empty" | "blocks" | "paragraphs"; expected: number; got: number; message: string };

/**
 * A tradução tem os mesmos blocos do original (mesma ordem, mesmos `##`, `---` e `{{asset:id}}`) e o mesmo número de
 * parágrafos? Usada ao salvar a tradução (IA ou edição manual).
 */
export function checkTranslationAlignment(original: string, translation: string): AlignmentCheck {
  const a = blockSignature(original);
  const b = blockSignature(translation);
  if (!b.length) return { ok: false, reason: "empty", expected: a.length, got: 0, message: "O texto traduzido está vazio." };
  if (a.length !== b.length) {
    return { ok: false, reason: "blocks", expected: a.length, got: b.length, message: `A tradução precisa ter os mesmos blocos do original (${a.length}), mas tem ${b.length}. Cada parágrafo, ##, --- e {{asset:...}} do original deve aparecer uma vez, na mesma ordem.` };
  }
  const at = a.findIndex((x, i) => x !== b[i]);
  if (at !== -1) {
    return { ok: false, reason: "blocks", expected: a.length, got: b.length, message: `O bloco ${at + 1} da tradução não bate com o original (esperado ${a[at].startsWith("asset:") ? "{{asset:...}}" : a[at] === "hr" ? "---" : a[at] === "h2" ? "## título" : "parágrafo"}). Mantenha a mesma estrutura, na mesma ordem.` };
  }
  const pa = storyParagraphs(original).length;
  const pb = storyParagraphs(translation).length;
  if (pa !== pb) return { ok: false, reason: "paragraphs", expected: pa, got: pb, message: `A tradução precisa ter ${pa} parágrafos de texto, mas tem ${pb}.` };
  return { ok: true };
}

/**
 * Agrupa os parágrafos em trechos de até `maxChars` caracteres (no mínimo 1 parágrafo por trecho) para traduzir em
 * várias chamadas sem perder o alinhamento. Devolve intervalos [início, fim) de índices.
 */
export function chunkParagraphRanges(paragraphs: readonly string[], maxChars: number): [number, number][] {
  const ranges: [number, number][] = [];
  let start = 0;
  let size = 0;
  paragraphs.forEach((p, i) => {
    if (i > start && size + p.length > maxChars) {
      ranges.push([start, i]);
      start = i;
      size = 0;
    }
    size += p.length;
  });
  if (paragraphs.length > start) ranges.push([start, paragraphs.length]);
  return ranges;
}
