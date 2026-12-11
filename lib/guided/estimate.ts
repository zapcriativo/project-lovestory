// Prazer Guiado: estimativas de custo em US$ (referência para o admin ver ANTES de gerar). Puro.
import { imageCostUsd, ttsCostUsd } from "@/lib/ai/estimate";
import { DEFAULT_COVER_IMAGE_MODEL, DEFAULT_SCENE_IMAGE_MODEL } from "@/lib/ai/models";
import { DEFAULT_MUSIC_MODEL } from "@/lib/ai/music";
import { GUIDED_LINE_COUNTS, GUIDED_TOYS, type GuidedPoolKind } from "@/lib/guided/options";
import { guidedTtsCharacters, guidedTtsRequests, type GuidedTtsLine } from "@/lib/guided/speech-text";
import { guidedMusicCostUsd, GUIDED_MUSIC_SECONDS } from "@/lib/guided/music";

const GUIDED_TOYS_COUNT = GUIDED_TOYS.length;

/** Uma chamada de texto (~1,5k tokens de entrada + ~1–2k de saída) para as falas de um ato num nível. */
export const GUIDED_ACT_LINES_USD = 0.004;
/** Banco geral num nível (mais falas: intros, transições, finais, brinquedos, preenchimento e "pular"). */
export const GUIDED_POOL_LINES_USD = 0.012;
/** Uma chamada que gera só UM tipo do banco geral (ex.: só `continuar`). */
export const GUIDED_POOL_KIND_LINES_USD = 0.004;
/** Média de caracteres de uma fala ainda não escrita (para estimar a narração antes de gerar o texto). */
export const GUIDED_AVG_LINE_CHARS = 170;
/** Idem para as falas curtas do banco geral (`continuar` e `pular`). */
export const GUIDED_AVG_SHORT_LINE_CHARS = 45;
/** Variantes de ilustração por "Gerar imagem". */
export const GUIDED_IMAGE_VARIANTS = 2;
/** Variantes do avatar da narradora. */
export const GUIDED_AVATAR_VARIANTS = 2;

export const guidedLinesCostUsd = (scope: "act" | "pool", kind?: GuidedPoolKind) =>
  scope === "pool" ? (kind ? GUIDED_POOL_KIND_LINES_USD : GUIDED_POOL_LINES_USD) : GUIDED_ACT_LINES_USD;

/**
 * Narração de falas já escritas: caracteres que vão ao TTS (as marcas de música saem do texto; cada parte conta pelo que
 * tem de texto, com as marcas de som e o embrulho). Aceita texto puro ou `{ text, kind, delivery }`.
 */
export function guidedNarrationCostUsd(lines: readonly GuidedTtsLine[], model: string): number {
  return ttsCostUsd(guidedTtsCharacters(lines, model), model);
}

/** Pedidos de TTS (um por parte falada) que a narração dessas falas faz. */
export const guidedNarrationRequests = (lines: readonly GuidedTtsLine[], model: string): number => guidedTtsRequests(lines, model);

/** Narração de `count` falas ainda não escritas (estimativa pela média). */
export function guidedNarrationGuessUsd(count: number, model: string, avgChars = GUIDED_AVG_LINE_CHARS): number {
  return ttsCostUsd(Math.max(0, count) * (avgChars + 13), model);
}

/** Falas que a IA cria por chamada (no banco geral, `kind` restringe a um tipo). */
export const guidedLinesPerCall = (scope: "act" | "pool", kind?: GuidedPoolKind) => {
  if (scope === "act") return GUIDED_LINE_COUNTS.act.instrucao + GUIDED_LINE_COUNTS.act.incentivo;
  const c = GUIDED_LINE_COUNTS.pool;
  if (kind) return kind === "brinquedo" ? c.brinquedo * GUIDED_TOYS_COUNT : c[kind];
  return c.intro + c.transicao + c.brinquedo * GUIDED_TOYS_COUNT + c.continuar + c.pular;
};

/** "Gerar imagem" de um ato: 2 variantes no Seedream (o fallback Qwen pode custar mais em caso de bloqueio). */
export function guidedActImageCostUsd(model: string = DEFAULT_SCENE_IMAGE_MODEL, variants = GUIDED_IMAGE_VARIANTS): number {
  return imageCostUsd(model, variants);
}

/** Avatar da narradora: 2 retratos no modelo de capa/avatar. */
export function guidedAvatarCostUsd(model: string = DEFAULT_COVER_IMAGE_MODEL, variants = GUIDED_AVATAR_VARIANTS): number {
  return imageCostUsd(model, variants);
}

export function guidedMusicTrackCostUsd(seconds = GUIDED_MUSIC_SECONDS, model = DEFAULT_MUSIC_MODEL): number {
  return guidedMusicCostUsd(seconds, model);
}
