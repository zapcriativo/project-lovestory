/**
 * Sessão órfã: o cookie ainda parece válido, mas o servidor não reconhece mais a pessoa
 * (ex.: conta apagada). As server actions de biblioteca, progresso e personagens devolvem
 * `error: "session_expired"`; aqui mandamos para `/auth/sair`, que limpa a sessão e leva a
 * `/entrar?sessao=expirada`.
 *
 * Recebe `unknown` de propósito: funciona com qualquer formato de retorno (inclusive `void`).
 * Devolve `true` quando redirecionou, para quem chamou parar ali.
 */
export function redirectIfSessionExpired(result: unknown): boolean {
  if (typeof result !== "object" || result === null || !("error" in result)) return false;
  if ((result as { error?: unknown }).error !== "session_expired") return false;
  // Navegação completa de propósito: /auth/sair é um Route Handler que apaga cookies e redireciona;
  // router.push faria uma navegação RSC que não serve para isso.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/auth/sair");
  return true;
}
