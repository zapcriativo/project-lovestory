// Prazer Guiado: estimativas de custo em US$ (referência para o admin ver ANTES de gerar). Puro.
import { imageCostUsd, ttsCostUsd } from "@/lib/ai/estimate";
import { DEFAULT_SCENE_IMAGE_MODEL } from "@/lib/ai/models";
import { DEFAULT_MUSIC_MODEL } from "@/lib/ai/music";
import { GUIDED_LINE_COUNTS } from "@/lib/guided/options";
import { guidedTtsCharacters } from "@/lib/guided/speech-text";
import { guidedMusicCostUsd, GUIDED_MUSIC_SECONDS } from "@/lib/guided/music";

/** Uma chamada de texto (~1,5k tokens de entrada + ~1–2k de saída) para as falas de um ato num nível. */
export const GUIDED_ACT_LINES_USD = 0.004;
/** Banco geral num nível (mais falas: intros, transições, finais e brinquedos). */
export const GUIDED_POOL_LINES_USD = 0.008;
/** Média de caracteres de uma fala ainda não escrita (para estimar a narração antes de gerar o texto). */
export const GUIDED_AVG_LINE_CHARS = 170;
/** Variantes de ilustração por "Gerar imagem". */
export const GUIDED_IMAGE_VARIANTS = 2;
/** Variantes do avatar da narradora. */
export const GUIDED_AVATAR_VARIANTS = 2;

export const guidedLinesCostUsd = (scope: "act" | "pool") => (scope === "pool" ? GUIDED_POOL_LINES_USD : GUIDED_ACT_LINES_USD);

/** Narração de falas já escritas. */
export function guidedNarrationCostUsd(texts: readonly string[], model: string): number {
  return ttsCostUsd(guidedTtsCharacters(texts, model), model);
}

/** Narração de `count` falas ainda não escritas (estimativa pela média). */
export function guidedNarrationGuessUsd(count: number, model: string): number {
  return ttsCostUsd(Math.max(0, count) * (GUIDED_AVG_LINE_CHARS + 13), model);
}

/** Falas que a IA cria por chamada. */
export const guidedLinesPerCall = (scope: "act" | "pool") =>
  scope === "act"
    ? GUIDED_LINE_COUNTS.act.instrucao + GUIDED_LINE_COUNTS.act.incentivo
    : GUIDED_LINE_COUNTS.pool.intro + GUIDED_LINE_COUNTS.pool.transicao + GUIDED_LINE_COUNTS.pool.final + GUIDED_LINE_COUNTS.pool.brinquedo * 4;

/** "Gerar imagem" de um ato: 2 variantes no Seedream (o fallback Qwen pode custar mais em caso de bloqueio). */
export function guidedActImageCostUsd(model: string = DEFAULT_SCENE_IMAGE_MODEL, variants = GUIDED_IMAGE_VARIANTS): number {
  return imageCostUsd(model, variants);
}

/** Avatar da narradora: 2 retratos no modelo de capa/avatar. */
export function guidedAvatarCostUsd(model = "flux-2-pro", variants = GUIDED_AVATAR_VARIANTS): number {
  return imageCostUsd(model, variants);
}

export function guidedMusicTrackCostUsd(seconds = GUIDED_MUSIC_SECONDS, model = DEFAULT_MUSIC_MODEL): number {
  return guidedMusicCostUsd(seconds, model);
}
