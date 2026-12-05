// Imagens de referência de pose por ato (admin sobe desenhos/manequins em /admin; ver supabase/migrations/20261219000000).
// Módulo PURO (testado em tests/act-reference.test.ts): limite, sorteio e montagem da lista de imagens do pedido.
// A referência serve SÓ para copiar a posição dos corpos; a identidade vem dos avatares (ver poseReferenceSentence).

/** Máximo de referências por ato (também imposto no banco por trigger). */
export const MAX_ACT_REFERENCES = 5;

/**
 * Máximo de imagens base do /image/multi-edit para o `qwen-edit-uncensored`, confirmado em GET /models (dez/2026):
 * o modelo NÃO traz `maxInputImages` (ausente = padrão 3 da Venice; outros modelos de edição vão de 5 a 16).
 * Geração: até 2 avatares + 1 referência = 3. Edição: a imagem atual não cabe junto de 2 avatares + referência,
 * então com referência ela SAI (vira "recriar na pose certa"); o prompt avisa.
 */
export const EDIT_MODEL_MAX_INPUT_IMAGES = 3;

/** Sorteia uma das referências do ato (`rand` injetável nos testes); lista vazia = null. */
export function pickActReference<T>(items: readonly T[] | null | undefined, rand: () => number = Math.random): T | null {
  if (!items?.length) return null;
  const i = Math.min(items.length - 1, Math.max(0, Math.floor(rand() * items.length)));
  return items[i];
}

/**
 * Lista final de imagens base de uma edição: avatares na ordem + a referência de pose por ÚLTIMO (índice 1-based em
 * `referenceIndex`, usado pelo texto "Image N is a pose reference"). Nunca passa de `max`: se não couber, a referência
 * fica de fora (os avatares têm prioridade, são a identidade). Sem avatar nenhum a referência também não vai:
 * sozinha ela viraria a "imagem base" da edição.
 */
export function withPoseReference(avatars: readonly string[], reference: string | null | undefined, max: number = EDIT_MODEL_MAX_INPUT_IMAGES): { images: string[]; referenceIndex: number | null } {
  const base = avatars.slice(0, max);
  if (!reference || !base.length || base.length + 1 > max) return { images: base, referenceIndex: null };
  return { images: [...base, reference], referenceIndex: base.length + 1 };
}
