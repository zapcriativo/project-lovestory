import { imageCostUsd } from "@/lib/ai/estimate";
import { DEFAULT_COVER_IMAGE_MODEL } from "@/lib/ai/models";

// Avatares das personagens em lote (admin): regras puras de custo e lote. A geração mora em
// lib/actions/admin-characters-bulk.ts e reaproveita o prompt e o caminho do avatar individual.

/** Máximo de personagens por chamada (a função serverless tem tempo curto; o front chama uma por vez ou lotes pequenos). */
export const CHARACTER_AVATARS_PER_CALL = 6;

/** US$ de um avatar: 1 imagem 1:1 1K no modelo de avatar (a reserva Qwen só custa quando o Seedream falha). */
export function characterAvatarCostUsd(model: string = DEFAULT_COVER_IMAGE_MODEL): number {
  return imageCostUsd(model, 1);
}
