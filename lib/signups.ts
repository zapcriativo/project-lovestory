// Cadastros de novas contas. FECHADO por padrão: só abre com SIGNUPS_OPEN=true (ex.: variável da Vercel + redeploy).
// Quem já tem conta continua entrando normalmente. Leia só no servidor e passe o booleano por props aos componentes client.

export const SIGNUPS_CLOSED_MESSAGE = "Novos cadastros serão liberados em breve. Quem já tem conta continua entrando normalmente.";
export const SIGNUPS_CLOSED_SHORT = "Novos cadastros serão liberados em breve.";

export function signupsOpen(): boolean {
  return process.env.SIGNUPS_OPEN === "true";
}
