import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { AGE_GATE_COOKIE } from "@/lib/constants";

// Rotas abertas sem login. Todo o catálogo e a leitura exigem conta. `/media/` serve só capas e fotos de personagem
// (rota do app com lista fechada de buckets públicos; `story-media` nunca passa por ali).
const PUBLIC_PATHS = ["/", "/entrar", "/cadastro", "/maiores", "/offline", "/termos"];
const AUTH_PAGES = ["/entrar", "/cadastro"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/auth/") || pathname.startsWith("/api/auth/") || pathname.startsWith("/media/") || pathname.startsWith("/api/billing/webhook");
}

export async function proxy(request: NextRequest) {
  const response = NextResponse.next({ request });

  // Checagem otimista: só vê se o cookie de sessão existe (não consulta o banco). A validação real fica em
  // getViewer/requireViewer e no RLS.
  const signedIn = Boolean(getSessionCookie(request));
  const { pathname, search } = request.nextUrl;

  const redirect = (to: string) => {
    const url = request.nextUrl.clone();
    const [path, query] = to.split("?");
    url.pathname = path;
    url.search = query ? `?${query}` : "";
    const res = NextResponse.redirect(url);
    return res;
  };

  if (signedIn) {
    // Cookie otimista pode estar inválido (adulterado, expirado, banco recriado). Quem valida é requireViewer, que manda
    // para /auth/sair; depois dela o formulário precisa abrir mesmo se o cookie ainda estiver aqui (sem loop).
    if (pathname === "/entrar" && request.nextUrl.searchParams.get("sessao") === "expirada") return response;
    if (pathname === "/" || AUTH_PAGES.includes(pathname)) return redirect("/descobrir");
    return response;
  }

  // Visitante: primeiro confirma ter 18+, depois precisa entrar.
  const next = encodeURIComponent(pathname + search);
  const gateExempt = ["/maiores", "/offline", "/termos"].includes(pathname) || pathname.startsWith("/api/") || pathname.startsWith("/media/");
  if (!request.cookies.get(AGE_GATE_COOKIE) && !gateExempt) {
    return redirect(`/maiores?next=${next}`);
  }
  if (!isPublic(pathname)) return redirect(`/entrar?next=${next}`);

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|icon|apple-icon|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
