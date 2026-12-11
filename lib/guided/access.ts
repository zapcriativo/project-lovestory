// Acesso ao Prazer Guiado (regra no banco: public.guided_access(); aqui só tipos e tradução do valor).
//
//  - "signed_out": visitante. Nunca usa nem vê conteúdo guiado, só o convite de login (o proxy já protege /prazer-guiado).
//  - "premium": assinatura, concessão do admin ou admin. Ilimitado.
//  - "free_available": conta grátis que ainda não usou a sua sessão completa (uma por conta, para sempre).
//  - "free_used": conta grátis que já usou. Convite para /assinatura. Não existe retomada: a sessão grátis é única.

export type GuidedAccess = "premium" | "free_available" | "free_used" | "signed_out";

/** Valor de `public.guided_access()` → estado da tela. 'none' (sem idade confirmada) e qualquer valor desconhecido: nada liberado. */
export function guidedAccessFromDb(value: string | null | undefined): Exclude<GuidedAccess, "signed_out"> | "none" {
  return value === "premium" || value === "free_available" || value === "free_used" ? value : "none";
}

/**
 * Códigos de falha das actions do Prazer Guiado (`code` de `GuidedSessionResult`). `error` vem em pt-BR; o front pode trocar pelo
 * texto do catálogo de mensagens (ainda sem chaves próprias: `not_signed_in` e `guided_free_used` precisam de texto novo).
 */
export const GUIDED_ERROR_CODES = ["not_signed_in", "not_adult", "invalid", "guided_free_used", "no_content", "error"] as const;
export type GuidedErrorCode = (typeof GUIDED_ERROR_CODES)[number];
