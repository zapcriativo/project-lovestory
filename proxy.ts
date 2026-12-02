import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { AGE_GATE_COOKIE } from "@/lib/constants";

// Rotas abertas sem login. Todo o catálogo e a leitura exigem conta.
const PUBLIC_PATHS = ["/", "/entrar", "/cadastro", "/maiores", "/offline", "/termos"];
const AUTH_PAGES = ["/entrar", "/cadastro"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/auth/") || pathname.startsWith("/api/billing/webhook");
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
        },
      },
    },
  );

  // Renova a sessão; checagem otimista — a autorização real fica no RLS e nas páginas.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  const redirect = (to: string) => {
    const url = request.nextUrl.clone();
    const [path, query] = to.split("?");
    url.pathname = path;
    url.search = query ? `?${query}` : "";
    const res = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => res.cookies.set(c));
    return res;
  };

  if (signedIn) {
    if (pathname === "/" || AUTH_PAGES.includes(pathname)) return redirect("/descobrir");
    return response;
  }

  // Visitante: primeiro confirma ter 18+, depois precisa entrar.
  const next = encodeURIComponent(pathname + search);
  const gateExempt = ["/maiores", "/offline", "/termos"].includes(pathname) || pathname.startsWith("/api/");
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
