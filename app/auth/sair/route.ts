import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { isSessionOrphaned } from "@/lib/auth-session";

/**
 * Limpa uma sessão órfã/inválida (ex.: o usuário foi apagado, ou `db:reset` local) e manda para /entrar.
 *
 * Por que existe: o proxy só olha se o cookie de sessão existe (checagem otimista), então devolve /entrar para
 * /descobrir, enquanto `requireViewer` não encontra a conta/perfil e manda para /entrar: loop. Server Components
 * não gravam cookies; este Route Handler grava.
 *
 * Só encerra a sessão se ela for de fato inválida: com sessão e perfil existentes, apenas volta para
 * /descobrir (um link de terceiros não consegue deslogar ninguém).
 */
export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
  if (session?.user && !(await isSessionOrphaned(session.user.id))) {
    return NextResponse.redirect(new URL("/descobrir", request.url));
  }

  await auth.api.signOut({ headers: request.headers }).catch(() => undefined);
  const response = NextResponse.redirect(new URL("/entrar?sessao=expirada", request.url));
  for (const c of request.cookies.getAll()) {
    if (c.name.includes("better-auth")) response.cookies.delete(c.name);
  }
  return response;
}
