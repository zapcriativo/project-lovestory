import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/lib/constants";

// Site ABERTO: catálogo, histórias (amostra), buscas, categorias, séries, personagens, termos e mídia públicos servem
// para visitantes (e para robôs: o 18+ é um modal do front, nunca um redirecionamento). Só o que é pessoal ou pago exige
// conta: o visitante é mandado para a home com `?entrar=1&next=<caminho>`, que o front usa para abrir o pop-up de login.
// `/media/` serve só capas e fotos de personagem (rota do app com lista fechada de buckets públicos; `story-media` nunca
// passa por ali). A leitura de cada história é decidida no banco (RLS + story_access), não aqui.
const PROTECTED_PREFIXES = ["/leituras", "/biblioteca", "/conta", "/assinatura", "/prazer-guiado", "/admin"];
// Páginas de login/cadastro: continuam existindo como alternativa sem JavaScript. Quem já está logada vai para a home.
const AUTH_PAGES = ["/entrar", "/cadastro"];

const isProtected = (pathname: string) => PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** Caminho interno seguro (evita redirecionamento aberto): começa com uma barra, sem `//`, `\` nem controle. */
function safeInternalPath(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return null;
  return value;
}

export async function proxy(request: NextRequest) {
  // Checagem otimista: só vê se o cookie de sessão existe (não consulta o banco). A validação real fica em
  // getViewer/requireViewer e no RLS.
  const signedIn = Boolean(getSessionCookie(request));
  const { pathname, search } = request.nextUrl;

  const redirect = (to: string, status: 307 | 308 = 307) => {
    const url = request.nextUrl.clone();
    const at = to.indexOf("?");
    url.pathname = at === -1 ? to : to.slice(0, at);
    url.search = at === -1 ? "" : to.slice(at);
    return NextResponse.redirect(url, status);
  };

  // O Descobrir agora é a home. Links antigos continuam valendo (permanente, mantém a busca).
  if (pathname === "/descobrir") return redirect(`/${search}`, 308);

  if (signedIn) {
    // Cookie otimista pode estar inválido (adulterado, expirado, banco recriado). Quem valida é requireViewer, que manda
    // para /auth/sair; depois dela o formulário precisa abrir mesmo se o cookie ainda estiver aqui (sem loop).
    if (pathname === "/entrar" && request.nextUrl.searchParams.get("sessao") === "expirada") return NextResponse.next({ request: withPath(request) });
    if (AUTH_PAGES.includes(pathname)) return redirect(safeInternalPath(request.nextUrl.searchParams.get("next")) ?? "/");
    return NextResponse.next({ request: withPath(request) });
  }

  // Visitante: só o que é pessoal ou pago pede conta (pop-up de login na home, voltando para onde ia).
  if (isProtected(pathname)) return redirect(`/?entrar=1&next=${encodeURIComponent(pathname + search)}`);

  return NextResponse.next({ request: withPath(request) });
}

/**
 * Entrega o caminho pedido (com a busca) aos Server Components pelo cabeçalho `x-entrelinhas-path`, que sobrescreve
 * qualquer valor vindo do cliente. Serve para `requireViewer` voltar à mesma página depois do login (`next`).
 */
function withPath(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  return { headers };
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|icon|apple-icon|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
