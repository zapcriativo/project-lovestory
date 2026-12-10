// Editor de falas do Prazer Guiado: inserir uma marca ([breath], [pause]…) na posição do cursor (lógica pura, testada).

/** Limite do texto de uma fala (o mesmo do `maxLength` do campo). */
export const GUIDED_LINE_MAX_CHARS = 2000;

/**
 * Coloca `tag` na posição do cursor, com um espaço de cada lado quando precisa. Com texto selecionado (`start` < `end`)
 * a marca entra DEPOIS da seleção (no `end`): o texto selecionado nunca é apagado. Devolve o texto novo e onde o cursor
 * fica (logo depois da marca e do espaço). Se estourar o limite, devolve o texto como estava.
 */
export function insertTag(value: string, start: number, end: number, tag: string, max = GUIDED_LINE_MAX_CHARS): { value: string; caret: number } {
  const s = Math.max(0, Math.min(Math.max(start, end), value.length));
  const before = value.slice(0, s);
  const after = value.slice(s);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = /^\s/.test(after) ? "" : " ";
  const next = `${before}${lead}${tag}${trail}${after}`;
  if (next.length > max) return { value, caret: s };
  const caret = before.length + lead.length + tag.length + trail.length;
  // Se o espaço depois da marca já existia, o cursor pula por cima dele.
  return { value: next, caret: trail ? caret : caret + 1 };
}
