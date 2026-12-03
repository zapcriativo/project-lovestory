import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Limpa uma sessão órfã/inválida (ex.: o usuário foi apagado, ou `db:reset` local) e manda para /entrar.
 *
 * Por que existe: o JWT continua com assinatura válida até expirar, então o proxy (checagem otimista com
 * getClaims) acha que há sessão e devolve /entrar para /descobrir, enquanto `requireViewer` não encontra o
 * perfil e manda para /entrar: loop. Server Components não gravam cookies; este Route Handler grava.
 *
 * Só encerra a sessão se ela for de fato inválida: com usuário e perfil existentes, apenas volta para
 * /descobrir (um link de terceiros não consegue deslogar ninguém).
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    const { data: profile } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
    if (profile) return NextResponse.redirect(new URL("/descobrir", request.url));
  }

  // scope "local": remove a sessão deste navegador antes de qualquer chamada de rede.
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  const cookieStore = await cookies();
  for (const c of cookieStore.getAll()) {
    if (c.name.startsWith("sb-") && c.name.includes("-auth-token")) cookieStore.delete(c.name);
  }
  return NextResponse.redirect(new URL("/entrar?sessao=expirada", request.url));
}
