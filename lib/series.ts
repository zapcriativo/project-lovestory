/**
 * Regras puras de posição numa série (sem banco). A série guarda as histórias em ordem (`position`, com possíveis
 * lacunas), mas a leitora só vê as LANÇADAS: "Parte X de N" e os vizinhos contam só essas. A história atual sempre conta
 * (a leitora só chega a uma lançada; o admin pode abrir uma ainda em rascunho).
 */
export type SeriesPlace = {
  /** Parte desta história (1-based, entre as visíveis). */
  part: number;
  /** Quantas histórias visíveis a série tem. */
  total: number;
  /** Id da vizinha anterior/próxima visível, ou null. */
  previousId: string | null;
  nextId: string | null;
  /** Número (1-based) da parte da anterior/próxima. */
  previousPart: number | null;
  nextPart: number | null;
};

/**
 * `orderedIds`: ids das histórias da série na ordem de `position`. `visibleIds`: as lançadas (liberadas para a pessoa).
 * `currentId`: a história aberta. Devolve null se ela não está na lista.
 */
export function locateInSeries(orderedIds: readonly string[], visibleIds: ReadonlySet<string>, currentId: string): SeriesPlace | null {
  const ordered = orderedIds.filter((id) => id === currentId || visibleIds.has(id));
  const index = ordered.indexOf(currentId);
  if (index < 0) return null;
  const previousId = index > 0 ? ordered[index - 1] : null;
  const nextId = index < ordered.length - 1 ? ordered[index + 1] : null;
  return {
    part: index + 1,
    total: ordered.length,
    previousId,
    nextId,
    previousPart: previousId ? index : null,
    nextPart: nextId ? index + 2 : null,
  };
}

/** Numera (1-based) só as visíveis, na ordem dada: usado na página da série ("Parte 1, 2, 3..."). */
export function numberVisibleParts<T extends { id: string }>(ordered: readonly T[], visibleIds: ReadonlySet<string>): { part: number; item: T }[] {
  return ordered.filter((s) => visibleIds.has(s.id)).map((item, i) => ({ part: i + 1, item }));
}

/**
 * Ordem final de uma lista que o admin reordenou/editou: tira repetidos mantendo a primeira ocorrência. As posições
 * gravadas são sempre 1..n (consecutivas).
 */
export function positionsFor(storyIds: readonly string[]): { story_id: string; position: number }[] {
  return [...new Set(storyIds)].map((story_id, i) => ({ story_id, position: i + 1 }));
}

/** Máximo de séries no filtro `series` da URL (como `categorias`). */
export const MAX_SERIES_FILTER = 10;

/**
 * Lê o param de URL `series` (slugs separados por vírgula, como `categorias`; aceita também o param repetido).
 * Valores inválidos (vazio, maiúsculas, caracteres fora de a-z, 0-9 e hífen, mais de 80 caracteres) são ignorados, sem
 * erro; repetidos saem uma vez; no máximo MAX_SERIES_FILTER. Serve para `CatalogFilters.series`.
 */
export function parseSeriesParam(value: string | string[] | undefined | null): string[] {
  const raw = Array.isArray(value) ? value.join(",") : (value ?? "");
  const slugs = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && s.length <= 80);
  return [...new Set(slugs)].slice(0, MAX_SERIES_FILTER);
}

/** Sinopse curta para o carrossel: corta em fim de palavra (com reticências) quando passa de `max` caracteres. */
export function shortSynopsis(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}
