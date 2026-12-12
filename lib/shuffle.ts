// Embaralhamento puro (sem dependências) para as áreas "recentes" do Descobrir. `rand` é injetável para teste.

export type Rand = () => number;

/** Fisher–Yates: devolve uma cópia embaralhada (nunca muta a entrada). */
export function shuffle<T>(items: readonly T[], rand: Rand = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rand() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Quebra sequências com mais de `maxRun` itens seguidos de mesma chave (ex.: época), puxando para a frente o próximo item
 * de outra chave. Mesmos elementos, mesmo tamanho; se não houver outra chave disponível, deixa como está.
 */
export function breakRuns<T>(items: readonly T[], key: (item: T) => string, maxRun = 3): T[] {
  const out = items.slice();
  for (let i = maxRun; i < out.length; i++) {
    const k = key(out[i]);
    if (!out.slice(i - maxRun, i).every((x) => key(x) === k)) continue;
    const j = out.findIndex((x, idx) => idx > i && key(x) !== k);
    if (j === -1) break;
    const [moved] = out.splice(j, 1);
    out.splice(i, 0, moved);
  }
  return out;
}

/**
 * Embaralha só a JANELA das `windowSize` primeiras (as mais recentes) e mantém o resto na ordem original.
 * Com `key`, evita sequências de 4+ da mesma chave dentro da janela.
 */
export function shuffleRecent<T>(items: readonly T[], windowSize: number, rand: Rand = Math.random, key?: (item: T) => string): T[] {
  const size = Math.max(0, Math.min(windowSize, items.length));
  let head = shuffle(items.slice(0, size), rand);
  if (key) head = breakRuns(head, key);
  return head.concat(items.slice(size));
}

/** Amostra embaralhada de `count` itens da janela das `windowSize` primeiras. */
export function sampleRecent<T>(items: readonly T[], windowSize: number, count: number, rand: Rand = Math.random, key?: (item: T) => string): T[] {
  return shuffleRecent(items, windowSize, rand, key).slice(0, count);
}
