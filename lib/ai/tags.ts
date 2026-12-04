// Tags escolhidas pelo editor no "Gerar com IA" e a união com as da IA. Módulo puro, testável.
export const MAX_CHOSEN_TAGS = 6;
/** Só representação e estilo vêm do formulário; a intensidade tem campo próprio. */
export const CHOOSABLE_TAG_KINDS = ["representation", "style"] as const;

type TagRow = { id: string; slug: string; kind: string };

/**
 * Ids das tags da história: a intensidade do formulário, todas as escolhidas pelo editor
 * e as que a IA devolveu (a IA complementa, nunca remove as escolhidas). Slugs desconhecidos
 * e tags de intensidade vindas da IA ou do campo do editor são ignorados.
 */
export function mergeStoryTagIds(tags: TagRow[], opts: { intensity: string; chosen?: string[]; fromAi?: string[] }): string[] {
  const chosen = new Set(opts.chosen ?? []);
  const ai = new Set(opts.fromAi ?? []);
  return tags
    .filter((t) => (t.kind === "intensity" ? t.slug === opts.intensity : chosen.has(t.slug) || ai.has(t.slug)))
    .map((t) => t.id);
}
