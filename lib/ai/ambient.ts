// Som ambiente da história (elevenlabs-sound-effects-v2 na fila de áudio da Venice). Regras puras, testáveis.
//
// Desde dez/2026 o ambiente acompanha o lugar da história: a IA divide o texto em poucos trechos (até
// AMBIENT_MAX_SEGMENTS, por mudança de lugar/atmosfera), uma faixa de loop para cada, e o player troca de faixa
// conforme a narração (ou a rolagem do texto) avança. O plano fica em story_contents.ambient_plan (só parágrafos e
// âncoras; os SEGUNDOS nunca são gravados: saem na leitura de listen_plan.paragraphSeconds ou da estimativa).
//
// O prompt de cada trecho sai, nesta ordem: do que a IA descreveu para o trecho (em inglês); se a análise falhar,
// de UM trecho só com o prompt antigo: `ambient_prompt` da parte 1 do texto, cenário da bíblia (`setting`, pt-BR),
// sinopse e, por fim, um ambiente genérico de quarto à noite (buildAmbientPrompt).

import { anchorOf, locateParagraph } from "@/lib/ai/intimate";
import { paragraphTiming, parseListenPlan } from "@/lib/ai/listen";
import { sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";

export { AMBIENT_MAX_SEGMENTS } from "@/lib/ai/estimate";
import { AMBIENT_MAX_SEGMENTS } from "@/lib/ai/estimate";

/** Prefixo obrigatório: vem primeiro porque o prompt é cortado em AMBIENT_PROMPT_LIMIT caracteres. */
export const AMBIENT_PREFIX = "Seamless loopable ambience, no voices, no lyrics, no music with singing.";

/** Limite de prompt do elevenlabs-sound-effects-v2 (GET /models). */
export const AMBIENT_PROMPT_LIMIT = 450;

export const AMBIENT_FALLBACK = "soft intimate room ambience at night";

/** Trechos menores que isto (fração do texto, em parágrafos) são fundidos no vizinho. */
export const AMBIENT_MIN_SHARE = 0.1;

/** Cada parágrafo vai cortado na análise do ambiente (limita o custo em histórias longas). */
export const AMBIENT_PARAGRAPH_CLIP = 300;

/** Rótulo do trecho único quando a análise falha. */
export const AMBIENT_FALLBACK_LABEL = "Ambiente da história";

export function buildAmbientPrompt(source: { partPrompt?: string | null; setting?: string | null; synopsis?: string | null }): string {
  const clean = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
  const part = clean(source.partPrompt);
  const setting = clean(source.setting);
  const synopsis = clean(source.synopsis);
  const body = part
    ? part
    : setting
      ? `Natural background sound of this place, no people talking: ${setting}`
      : synopsis
        ? `Natural background sound of the main place of this story, no people talking: ${synopsis}`
        : AMBIENT_FALLBACK;
  return `${AMBIENT_PREFIX} ${body}`.slice(0, AMBIENT_PROMPT_LIMIT).trim();
}

// --- Plano ---------------------------------------------------------------------------------------

/** Um trecho do ambiente. Parágrafos na numeração de storyParagraphs, ambos inclusive. */
export type AmbientSegment = {
  startParagraph: number;
  endParagraph: number;
  /** Começo do parágrafo inicial, para achar o lugar de novo se o texto for editado. */
  startAnchor: string;
  /** Nome curto em pt-BR ("Bar", "Rua à noite", "Quarto"). */
  label: string;
  /** Prompt enviado ao modelo de som (inglês, com AMBIENT_PREFIX, até AMBIENT_PROMPT_LIMIT caracteres). */
  prompt: string;
  /** story_assets.id da faixa (kind ambient_scene); ausente até a faixa ficar pronta. */
  assetId?: string;
};

/** `story_contents.ambient_plan`. */
export type AmbientPlan = { segments: AmbientSegment[] };

/** Plano que a análise devolve (sem faixas ainda). `fallback`: a IA falhou/veio inválida e o plano é de 1 trecho. */
export type AmbientPlanDraft = { segments: AmbientSegment[]; fallback: boolean };

// Sons que não são ambiente: voz humana e tudo que soa sexual (nunca texto explícito em prompt de áudio).
// Só FORMAS EXATAS das palavras, com fronteira de letra Unicode (o \b do JS não enxerga acento): "sight",
// "sextant", "breathable", "gema" (pedra) ou "canto" (de sala) ficam; "sighing", "sexual", "gemendo" saem.
// Inglês, português do Brasil, espanhol e francês. Os termos anatômicos/atos explícitos já saem antes, em sanitizeIntimateScene.
const FORBIDDEN_WORDS = [
  // inglês
  "moan(?:s|ed|ing)?", "groan(?:s|ed|ing)?", "gasp(?:s|ed|ing)?", "pant(?:ed|ing)?", "sigh(?:s|ed|ing)?",
  "breath(?:s|e|es|ed|ing|y|less)?", "whisper(?:s|ed|ing)?", "voices?", "vocals?", "lyrics", "sing(?:s|ing)?", "singing",
  "chant(?:s|ed|ing)?", "laugh(?:s|ed|ing|ter)?", "giggl(?:e|es|ed|ing)", "talk(?:s|ed|ing)?", "speech", "speak(?:s|ing)?",
  "sex(?:es|ual|ually|y)?", "naked", "nude(?:s|ity)?", "erotic(?:a|ally|ism)?", "orgasm(?:s|ic)?",
  "arous(?:al|ed|e|es|ing)", "intercourse", "climax(?:es|ed|ing)?", "kiss(?:es|ed|ing)?", "lovemaking", "making love",
  "breasts?", "nipples?", "lust(?:ful)?",
  // português
  "gem(?:er|e|em|eu|endo|ia|iam|ido|idos)", "suspir(?:o|os|a|am|ar|ou|ando|ava|avam|e|es)",
  "ofeg(?:o|a|am|ar|ou|ando|ante|antes|ava|avam)", "respira(?:[çc](?:[ãa]o|[õo]es))", "respir(?:a|am|ar|ou|ando|ava|avam)",
  "sussurr(?:o|os|a|am|ar|ou|ando|ava|avam)", "vozes?", "voz", "cantando|cant(?:ar|a|am|ou)|cantoria", "letra de m[úu]sica",
  "ri(?:r|ndo|u|ram)", "risos?", "risadas?", "risadinhas?", "gargalh\\p{L}*", "falando|falar|fala|falas|falam|falou",
  "conversa(?:s|ndo)?", "conversando", "sexo", "sexuais", "sexual", "sexualmente", "sensualidade",
  "nu|nua|nuas|nus|nudez", "pelad[oa]s?", "er[óo]tic[oa]s?", "orgasmos?", "excita(?:[çc](?:[ãa]o)|do|da|dos|das|r|ndo)",
  "cl[íi]max", "beij(?:o|os|a|am|ar|ou|ando|ava|avam)", "transa(?:r|ndo|m|ram|u)?", "tes[ãa]o", "seios?", "mamas",
  "lamb(?:er|e|eu|endo|ida|idas)", "fazendo amor|fazer amor|fez amor|fizeram amor",
  // espanhol (histórias originais em es: o texto pode vazar para o prompt do ambiente)
  "gemid(?:o|os)", "gem(?:ir|ia|ido|ir[áa]|iendo)", "suspir(?:o|os|ar|aba|ando|[óo])", "jadeo|jadeos|jadear|jadeando", "susurr(?:o|os|ar|aba|ando|[óo])",
  "voz|voces", "cantando|cantar|canta|cantan|canci[óo]n", "risas?|risitas?|carcajadas?|re[ií]r|riendo", "hablando|hablar|habla|hablan", "sexo|sexual|sexuales|sensualidad",
  "desnud[oa]s?|desnudez", "er[óo]tic[oa]s?", "orgasmos?", "excitaci[óo]n|excitad[oa]s?", "besos?|besando|besar", "hacer el amor|haciendo el amor",
  // francês
  "g[ée]missement(?:s)?", "g[ée]mir|g[ée]missait|g[ée]missant", "soupir(?:s|er|ait|ant)?", "halet(?:er|ant|ait|ements?)", "chuchot(?:er|ait|ant|ements?)",
  "voix", "chant(?:er|ait|ant|e|ent)", "chanson", "rires?|rire|riant|ricanement", "parl(?:er|ant|e|ait|ent)", "sexe|sexuel(?:le|s|les)?|sensualit[ée]",
  "nu|nue|nus|nues|nudit[ée]", "[ée]rotique(?:s)?", "orgasmes?", "excitation|excit[ée](?:e|s|es)?", "baisers?|embrass(?:er|ant|ait)", "faire l'amour|faisant l'amour",
];
const AMBIENT_FORBIDDEN = new RegExp(`(?<![\\p{L}\\p{N}])(?:${FORBIDDEN_WORDS.join("|")})(?![\\p{L}\\p{N}])`, "giu");

// Pontas soltas depois de cortar palavras: "ela e" / "in the" / "and, ..." não são ambiente. Só as pontas de cada
// oração (entre vírgula, ponto-e-vírgula e ponto) mudam; o meio da frase fica como veio.
const DANGLING_TAIL = new Set(
  "and or with while as in of on at to the a an no e ou com de do da dos das em na nas um uma o ela ele eles elas she he they her his their him them it its".split(" "),
);
const DANGLING_HEAD = new Set(["and", "or", "e", "ou"]);

function trimDanglingWords(text: string): string {
  const parts = text.split(/([,;.])/);
  const kept: { words: string; delim: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const words = parts[i].trim().split(/\s+/).filter(Boolean);
    while (words.length && DANGLING_HEAD.has(fold(words[0]))) words.shift();
    while (words.length && DANGLING_TAIL.has(fold(words[words.length - 1]))) words.pop();
    if (words.length) kept.push({ words: words.join(" "), delim: parts[i + 1] ?? "" });
  }
  return kept.map((k, i) => k.words + (k.delim || (i < kept.length - 1 ? "," : ""))).join(" ");
}

/** Texto de prompt/rótulo limpo: o vocabulário explícito de sanitizeIntimateScene e vozes/sons humanos saem. */
export function cleanAmbientText(text: string): string {
  const cleaned = sanitizeIntimateScene(
    String(text ?? "")
      .normalize("NFC")
      .replace(AMBIENT_PREFIX, "")
      // "no voices", "no human speech"… (a IA repete o prefixo): saem inteiras, senão sobra "no ,".
      .replace(/\bno\s+(?:[\w-]+\s+)?(?:voices?|vocals?|lyrics|singing|talking|speech|music with singing)\b[,;]?/gi, ""),
  ).replace(AMBIENT_FORBIDDEN, "");
  return trimDanglingWords(cleaned.replace(/\s+([,.;])/g, "$1"))
    .replace(/(^|[\s,;])-+(?=\p{L})/gu, "$1") // "breath-taking" → sobra o hífen
    .replace(/(?:\s*,){2,}/g, ",")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/^[\s,.;:-]+|[\s,;:-]+$/g, "")
    .trim();
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

type DraftSegment = { start: number; label: string; prompt: string };

function parseAnalysis(raw: unknown, total: number): DraftSegment[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { segments?: unknown }).segments) ? ((raw as { segments: unknown[] }).segments as unknown[]) : [];
  const out: DraftSegment[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.start_paragraph !== "number" || !Number.isFinite(s.start_paragraph) || typeof s.prompt !== "string") continue;
    const prompt = cleanAmbientText(s.prompt);
    if (!prompt) continue; // só vozes/vocabulário explícito: não vira trecho
    const label = cleanAmbientText(typeof s.label === "string" ? s.label : "").slice(0, 40);
    out.push({ start: Math.max(0, Math.min(total - 1, Math.round(s.start_paragraph))), label, prompt });
  }
  // Ordem do texto; dois trechos começando no mesmo parágrafo: fica o primeiro que a IA escreveu.
  const sorted = out.map((d, i) => ({ d, i })).sort((a, b) => a.d.start - b.d.start || a.i - b.i).map((x) => x.d);
  return sorted.filter((d, i) => i === 0 || d.start !== sorted[i - 1].start);
}

/**
 * Plano de ambiente a partir do que a IA respondeu (`raw`: `{ segments: [{ start_paragraph, label, prompt }] }`) e
 * dos parágrafos do texto. A IA só diz onde cada trecho COMEÇA; cada um vai até o começo do próximo, então os trechos
 * são contíguos e cobrem o texto todo. Em código: ordena, o primeiro trecho passa a começar no parágrafo 0, funde
 * vizinhos do mesmo lugar (mesmo rótulo) e trechos menores que AMBIENT_MIN_SHARE do texto no vizinho maior, corta
 * em AMBIENT_MAX_SEGMENTS, limpa o prompt (sem voz nem vocabulário explícito) e põe AMBIENT_PREFIX na frente,
 * respeitando AMBIENT_PROMPT_LIMIT. Resposta vazia/inválida: UM trecho com `fallbackPrompt` (o prompt antigo).
 */
export function normalizeAmbientPlan(raw: unknown, paragraphs: string[], fallbackPrompt: string): AmbientPlanDraft {
  const total = paragraphs.length;
  const fallback = (): AmbientPlanDraft => ({
    fallback: true,
    segments: [{ startParagraph: 0, endParagraph: Math.max(0, total - 1), startAnchor: anchorOf(paragraphs[0] ?? ""), label: AMBIENT_FALLBACK_LABEL, prompt: fallbackPrompt }],
  });
  if (!total) return fallback();
  const segs = parseAnalysis(raw, total);
  if (!segs.length) return fallback();
  segs[0].start = 0;

  const length = (i: number) => (segs[i + 1]?.start ?? total) - segs[i].start;
  /** Funde o trecho `i` no vizinho mais longo (o do começo vai para o próximo; o do fim, para o anterior). */
  const absorb = (i: number) => {
    const intoNext = i === 0 ? true : i === segs.length - 1 ? false : length(i + 1) > length(i - 1);
    if (intoNext) segs[i + 1].start = segs[i].start;
    segs.splice(i, 1);
  };
  const shortest = () => segs.reduce((best, _s, i) => (length(i) < length(best) ? i : best), 0);
  const mergeSameLabel = () => {
    for (let i = segs.length - 1; i > 0; i--) if (segs[i].label && fold(segs[i].label) === fold(segs[i - 1].label)) segs.splice(i, 1);
  };

  mergeSameLabel();
  const minLength = Math.max(1, Math.ceil(total * AMBIENT_MIN_SHARE));
  while (segs.length > 1 && length(shortest()) < minLength) absorb(shortest());
  mergeSameLabel();
  while (segs.length > AMBIENT_MAX_SEGMENTS) absorb(shortest());

  return {
    fallback: false,
    segments: segs.map((s, i) => ({
      startParagraph: s.start,
      endParagraph: (segs[i + 1]?.start ?? total) - 1,
      startAnchor: anchorOf(paragraphs[s.start] ?? ""),
      label: s.label || `Trecho ${i + 1}`,
      prompt: buildAmbientPrompt({ partPrompt: s.prompt }),
    })),
  };
}

/** Lê story_contents.ambient_plan sem confiar na forma (coluna jsonb). Trecho sem faixa (`assetId`) fica de fora. */
export function parseAmbientPlan(raw: unknown): AmbientPlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const list = (raw as { segments?: unknown }).segments;
  if (!Array.isArray(list)) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null);
  const segments = list.flatMap((item): AmbientSegment[] => {
    if (!item || typeof item !== "object") return [];
    const s = item as Record<string, unknown>;
    const start = num(s.startParagraph);
    if (start === null || typeof s.assetId !== "string" || !s.assetId) return [];
    return [
      {
        startParagraph: start,
        endParagraph: num(s.endParagraph) ?? start,
        startAnchor: typeof s.startAnchor === "string" ? s.startAnchor : "",
        label: typeof s.label === "string" ? s.label : "",
        prompt: typeof s.prompt === "string" ? s.prompt : "",
        assetId: s.assetId,
      },
    ];
  });
  return segments.length ? { segments } : null;
}

/** Ids das faixas (story_assets, minúsculos) citadas pelo plano gravado. */
export function ambientPlanAssetIds(raw: unknown): string[] {
  return (parseAmbientPlan(raw)?.segments ?? []).map((s) => (s.assetId ?? "").toLowerCase());
}

// --- Leitura -------------------------------------------------------------------------------------

/** Trecho do ambiente como a leitura (e o admin) recebe: parágrafos já relocalizados e segundos da narração atual. */
export type ResolvedAmbientSegment = {
  assetId: string;
  label: string;
  prompt: string;
  startParagraph: number;
  endParagraph: number;
  /** Segundo da narração atual em que o trecho começa/termina; null sem narração. */
  startSeconds: number | null;
  endSeconds: number | null;
  /** Segundos estimados pela proporção do texto (narração gravada antes da marcação por parágrafo). */
  estimated: boolean;
};

/**
 * Resolve o plano gravado contra o texto atual e a narração atual (molde de resolveMainScene):
 *  - acha o parágrafo inicial de cada trecho de novo pela âncora (o texto pode ter sido editado); trechos que caem
 *    no mesmo parágrafo ficam com o primeiro; o 1º passa a começar em 0 e cada um vai até o começo do próximo;
 *  - `isAvailable(assetId)` deixa de fora os trechos sem faixa utilizável (URL não assinada, arquivo apagado);
 *    os demais se esticam para cobrir o texto todo;
 *  - segundos: de listen_plan.paragraphSeconds se bate com o texto atual (exato), senão estimados pela proporção do
 *    texto sobre `narrationSeconds`; sem narração, null. Nunca vêm do plano.
 * Sem plano ou sem nenhuma faixa: null (a história toca o `ambient` antigo, se houver).
 */
export function resolveAmbientTracks(
  raw: unknown,
  paragraphs: string[],
  o: { listenPlan?: unknown; narrationSeconds?: number | null; isAvailable?: (assetId: string) => boolean } = {},
): ResolvedAmbientSegment[] | null {
  const plan = parseAmbientPlan(raw);
  if (!plan || !paragraphs.length) return null;
  const last = paragraphs.length - 1;
  const usable = plan.segments.filter((s) => (o.isAvailable ? o.isAvailable(s.assetId!.toLowerCase()) : true));
  const located = usable
    .map((s, i) => {
      const found = locateParagraph(paragraphs, s.startAnchor, Math.min(last, s.startParagraph));
      return { s, i, start: found < 0 ? Math.min(last, s.startParagraph) : found };
    })
    .sort((a, b) => a.start - b.start || a.i - b.i)
    .filter((x, i, all) => i === 0 || x.start !== all[i - 1].start);
  if (!located.length) return null;
  located[0].start = 0;

  const narration = o.narrationSeconds && o.narrationSeconds > 0 ? o.narrationSeconds : null;
  const timing = narration ? paragraphTiming(parseListenPlan(o.listenPlan), paragraphs, narration) : null;
  const at = (paragraph: number) => timing?.paragraphSeconds?.[paragraph] ?? null;
  return located.map((x, k) => {
    const next = located[k + 1];
    const startSeconds = at(x.start);
    const endRaw = next ? at(next.start) : narration;
    const endSeconds = startSeconds !== null && endRaw !== null ? Math.max(startSeconds, endRaw) : null;
    return {
      assetId: x.s.assetId!,
      label: x.s.label,
      prompt: x.s.prompt,
      startParagraph: x.start,
      endParagraph: next ? next.start - 1 : last,
      startSeconds: endSeconds === null ? null : startSeconds,
      endSeconds,
      estimated: endSeconds !== null && timing?.estimated === true,
    };
  });
}

/** Faixa do ambiente como o leitor recebe (`getStoryReading(...).ambientTracks`). */
export type ReaderAmbientTrack = {
  /** URL assinada (só depois de can_read_story_media). */
  url: string;
  label: string;
  /** Parágrafos na numeração de storyParagraphs, ambos inclusive; o 1º trecho começa em 0 e o último vai até o fim. */
  startParagraph: number;
  endParagraph: number;
  /** Segundos da narração atual em que o trecho começa/termina; null sem narração. */
  startSeconds: number | null;
  endSeconds: number | null;
  /** Segundos estimados pela proporção do texto (narração antiga): troque com rampa mais longa. */
  estimated: boolean;
};
