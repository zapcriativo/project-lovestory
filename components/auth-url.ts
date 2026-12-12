/**
 * Decide o que fazer com `?entrar=1` (e `?sessao=expirada`) na URL. Lógica pura, testada em tests/auth-url.test.ts.
 *
 * - `wait`: o portão de 18+ ainda está aberto; nada acontece até a pessoa aceitar.
 * - `open`: abre o pop-up de login.
 * - `clean`: só limpa `entrar`, `next` e `sessao` da URL (a pessoa pediu a página aberta).
 * - `none`: nada na URL pede login.
 *
 * Regra: se a pessoa precisou aceitar o 18+ nesta visita, o login só abre depois quando veio de um redirecionamento
 * para conteúdo pessoal/pago (`next` interno válido). `entrar=1` sem `next`, ou `sessao=expirada` de visitante novo,
 * só limpa a URL: "Prosseguir" deixa a home aberta.
 */
export type UrlLoginDecision = "wait" | "open" | "clean" | "none";

export function decideUrlLogin({
  wants,
  hasValidNext,
  ageOpen,
  ageWasShown,
}: {
  wants: boolean;
  hasValidNext: boolean;
  ageOpen: boolean;
  ageWasShown: boolean;
}): UrlLoginDecision {
  if (!wants) return "none";
  if (ageOpen) return "wait";
  if (ageWasShown && !hasValidNext) return "clean";
  return "open";
}
