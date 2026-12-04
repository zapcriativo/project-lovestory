import "server-only";
import { cache } from "react";
import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { authPool } from "@/lib/auth-db";

/** Sessão do Better Auth (valida no banco). Cacheada por request. */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

/** Id da pessoa logada (ou null). Substitui os antigos `getClaims()`. */
export async function getSessionUserId(): Promise<string | null> {
  return userIdFromSession(await getSession());
}

/** Parte pura: extrai o id de um resultado de getSession. */
export function userIdFromSession(session: { user?: { id?: unknown } | null } | null | undefined): string | null {
  const id = session?.user?.id;
  return typeof id === "string" && id ? id : null;
}

/**
 * Sessão órfã: a sessão do login existe, mas a conta/perfil foi apagado (ou o banco foi recriado).
 * Use só depois que uma escrita falhar (FK/RLS) ou não afetar nada. Erro na consulta não conta como órfã.
 */
export async function isSessionOrphaned(userId: string): Promise<boolean> {
  try {
    const { rows } = await authPool.query<{ exists: boolean }>("select auth.profile_exists($1::uuid) as exists", [userId]);
    return rows[0]?.exists === false;
  } catch {
    return false;
  }
}

/**
 * Há cookie de sessão na requisição? Checagem só do cookie (a mesma do proxy), sem consultar o banco.
 * Cookie presente + sessão inválida = deve passar por /auth/sair (limpa o cookie), nunca direto para /entrar.
 */
export function hasSessionCookie(requestHeaders: Headers): boolean {
  return Boolean(getSessionCookie(requestHeaders));
}
