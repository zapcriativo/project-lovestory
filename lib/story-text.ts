// Markdown mínimo e seguro para o texto das histórias (sem HTML cru):
// parágrafos, "## título", *itálico*, **negrito**, "---" como separador de cena
// e {{asset:<uuid>}} para imagem/áudio de cena.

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

/** Ritmo médio de narração em pt-BR usado para converter duração alvo em palavras (e vice-versa). */
export const WORDS_PER_MINUTE = 150;

/** Durações oferecidas no gerador (minutos de narração). */
export const DURATION_OPTIONS = [5, 10, 15, 20, 30] as const;

export function wordsForMinutes(minutes: number): number {
  return Math.round(Math.max(0, minutes) * WORDS_PER_MINUTE);
}

/** Minutos de narração estimados para um texto (mínimo 1 quando há texto). */
export function minutesForWords(words: number): number {
  return words > 0 ? Math.max(1, Math.round(words / WORDS_PER_MINUTE)) : 0;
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

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const DASH_START = /^[—–]\s*/;
const DASH_SPLIT = /\s[—–]\s|\s[—–]$/;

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

/** Quem é o sujeito da fala numa "marcação" (trecho de narração entre travessões). */
function findSpeaker(tag: string, people: Named[], recent: string[]): string | null {
  const text = fold(tag);
  let best: { at: number; name: string | null; pronoun?: "f" | "m" } | null = null;
  for (const p of people) {
    const m = new RegExp(`(^|[^a-z])${p.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).exec(text);
    if (m && (!best || m.index < best.at)) best = { at: m.index, name: p.name };
  }
  const pronoun = /(^|[^a-z])(ela|ele)(?![a-z])/.exec(text);
  if (pronoun && (!best || pronoun.index < best.at)) best = { at: pronoun.index, name: null, pronoun: pronoun[2] === "ela" ? "f" : "m" };
  if (!best) return null;
  if (best.name) return best.name;
  const matches = people.filter((p) => p.gender === best!.pronoun);
  if (matches.length === 1) return matches[0].name;
  // Mais de uma do mesmo gênero: a que falou há menos tempo, se for uma só entre as recentes.
  const recentMatch = recent.map((r) => matches.find((m) => m.name === r)).find(Boolean);
  return matches.length > 1 && recentMatch ? recentMatch.name : null;
}

function looksLikeTag(piece: string, people: Named[]): boolean {
  const text = fold(piece).trim();
  const head = text.split(/\s+/).slice(0, 4).join(" ");
  if (VERB_RE.test(head)) return true;
  if (/^[a-z]/.test(piece.trim())) return true; // continuação em minúscula depois da fala: é marcação
  const first = text.match(/^([a-z]+)(,?)\s+([a-z]+)/);
  if (first && !first[2]) {
    const subject = first[1] === "ele" || first[1] === "ela" || people.some((p) => p.key.split(" ")[0] === first[1]);
    return subject && !/[?!]/.test(text.slice(0, 40));
  }
  return false;
}

/**
 * Quebra o texto em trechos de narrador e de fala, cada um com seu falante.
 * Fala = parágrafo iniciado por travessão. Falante: pelo nome/pronome na marcação ("— Vem — disse Marina");
 * sem marcação, alterna entre os dois últimos falantes; sem pista, fica `ambiguous` (narrador por padrão).
 */
export function segmentForNarration(body: string, cast: NarrationCast[]): NarrationSegment[] {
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

    if (block.type === "p" && DASH_START.test(paragraph)) {
      const pieces = paragraph.replace(DASH_START, "").split(DASH_SPLIT).map((s) => s.trim()).filter(Boolean);
      const parts: { kind: "speech" | "narration"; text: string }[] = [];
      let previousWasSpeech = false;
      for (const piece of pieces) {
        const isTag: boolean = previousWasSpeech && looksLikeTag(piece, people);
        parts.push({ kind: isTag ? "narration" : "speech", text: piece });
        previousWasSpeech = !isTag;
      }

      let speaker: string | null = null;
      for (const part of parts) {
        if (part.kind === "narration") speaker = findSpeaker(part.text, people, history) ?? speaker;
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
