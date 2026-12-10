// Prazer Guiado: filtro barato de VARIEDADE das falas geradas (puro e testável: tests/guided-variety.test.ts).
// Roda depois de filterGuidedLevel, sobre o lote de uma geração. Descarta, em cada grupo (tipo + brinquedo):
//   - duplicata exata (ignorando marcas, pontuação, maiúsculas e acento);
//   - fala que começa com as mesmas 3 primeiras palavras de outras além de um limite (no máximo 1 fala por começo nas
//     longas e 2 nas curtas: incentivo, preenchimento e "pular"; a primeira do lote sempre fica);
//   - fala que abusa do molde robótico "ele faça… ela faça…" (2+ vezes pronome + verbo no imperativo/subjuntivo).
// Não substitui a revisão humana; só tira o óbvio antes de o admin gastar com narração.

import type { GuidedLineKind } from "@/lib/guided/options";

export type VarietyReason = "duplicate" | "same_start" | "robotic";

/** Quantas falas do mesmo grupo podem começar com as mesmas 3 palavras (as seguintes são descartadas). */
export const GUIDED_START_LIMIT: Partial<Record<GuidedLineKind, number>> & { default: number } = { default: 1, incentivo: 2, continuar: 2, pular: 2 };

const stripAccents = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");

export function guidedWords(text: string): string[] {
  return stripAccents(text.replace(/\[[^\]]*\]/g, " ").toLowerCase())
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

const ROBOTIC_VERBS =
  "faca|fique|deite|coloque|segure|va|venha|use|mova|abra|feche|passe|beije|toque|puxe|empurre|olhe|diga|peca|continue|comece|pare|aproxime|encoste|apoie|levante|baixe|desca|suba|deixe|abrace|acaricie|guie";
const PRONOUN_IMPERATIVE = new RegExp(`\\b(ele|ela)\\s+(?:${ROBOTIC_VERBS})\\b`, "g");

/**
 * O texto soa a "ele faça… ela faça…"? Só conta 2+ pronomes ele/ela seguidos de verbo no imperativo/subjuntivo. A lista
 * deixa de fora formas que também são indicativo comum ("sente" = sentar ou sentir): "Ela sente cada toque, e ele sente a
 * respiração dela" é fala natural e passa. Quantidade de "ele/ela" sozinha NÃO conta.
 */
export function isRoboticPronounPattern(text: string): boolean {
  const flat = guidedWords(text).join(" ");
  return (flat.match(PRONOUN_IMPERATIVE) ?? []).length >= 2;
}

export function filterGuidedVariety<T extends { kind: GuidedLineKind; toy?: string | null; text: string }>(
  lines: readonly T[],
): { kept: T[]; rejected: { line: T; reason: VarietyReason }[] } {
  const kept: T[] = [];
  const rejected: { line: T; reason: VarietyReason }[] = [];
  const exact = new Set<string>();
  const starts = new Map<string, number>();
  for (const line of lines) {
    const group = `${line.kind}|${line.toy ?? ""}`;
    const words = guidedWords(line.text);
    const exactKey = `${group}|${words.join(" ")}`;
    const startKey = `${group}|${words.slice(0, 3).join(" ")}`;
    const limit = GUIDED_START_LIMIT[line.kind] ?? GUIDED_START_LIMIT.default;
    let reason: VarietyReason | null = null;
    if (exact.has(exactKey)) reason = "duplicate";
    else if (isRoboticPronounPattern(line.text)) reason = "robotic";
    else if ((starts.get(startKey) ?? 0) >= limit) reason = "same_start";
    if (reason) {
      rejected.push({ line, reason });
      continue;
    }
    exact.add(exactKey);
    starts.set(startKey, (starts.get(startKey) ?? 0) + 1);
    kept.push(line);
  }
  return { kept, rejected };
}
