// Ponto de vista e assinatura da bíblia (1ª pessoa / conto anônimo). Regras puras, testáveis.

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export const SIGNATURE_MAX = 60;

/**
 * Quem narra em 1ª pessoa, como nome EXATO de uma personagem da bíblia. `forced` = a personagem escolhida no formulário
 * (vale sempre; precisa estar na bíblia). Sem `forced`, vale o que a IA devolveu em `narrator` (nome completo, ou primeiro
 * nome único). Não achou: erro claro (o passo falha e o admin tenta de novo).
 */
export function resolveNarrator(characters: readonly { name: string }[], raw: unknown, forced?: string | null): string {
  const target = forced ?? (typeof raw === "string" ? raw : "");
  const key = fold(target);
  const exact = key ? characters.find((c) => fold(c.name) === key) : undefined;
  if (exact) return exact.name;
  if (key && !forced) {
    const first = key.split(/\s+/)[0];
    const sameFirst = characters.filter((c) => fold(c.name).split(/\s+/)[0] === first);
    if (sameFirst.length === 1) return sameFirst[0].name;
  }
  throw new Error(
    forced
      ? `A IA não incluiu ${forced} (quem narra) entre as personagens; gere novamente.`
      : "A IA não indicou quem narra a história em 1ª pessoa entre as personagens. Tente de novo.",
  );
}

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().replace(/^["“”'«»]+|["“”'«»]+$/g, "").trim() : "");

/** Primeiro trecho do cenário ("Nova York, apartamento…" → "Nova York"): cidade quando a IA deixou a assinatura sem ela. */
export function cityFromSetting(setting: string): string {
  return clean(String(setting ?? "").split(/[,;:(—–]|\s-\s|\./)[0]);
}

/** Assinatura do conto anônimo (nome fictício + cidade), limpa e com limite. Sem nome: erro (a IA precisa refazer a bíblia). */
export function resolveSignature(raw: unknown, setting: string): { name: string; city: string } {
  const sig = (raw && typeof raw === "object" ? raw : {}) as { name?: unknown; city?: unknown };
  const name = clean(sig.name).slice(0, SIGNATURE_MAX).trim();
  if (!name) throw new Error("A IA não criou a assinatura do conto anônimo (nome). Tente de novo.");
  const city = (clean(sig.city) || cityFromSetting(setting)).slice(0, SIGNATURE_MAX).trim();
  return { name, city };
}

/** Texto da assinatura como aparece: "Sidney - Nova York". */
export function signatureText(sig: { name: string; city: string } | null | undefined): string {
  if (!sig?.name) return "";
  return sig.city ? `${sig.name} - ${sig.city}` : sig.name;
}
