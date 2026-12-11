import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

// Catálogo aberto a robôs; áreas pessoais, admin, API e rotas de sessão ficam de fora. O 18+ é um modal do front (o HTML
// do catálogo é servido normalmente), por isso não há nada a liberar além disto.
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/conta", "/assinatura", "/api", "/leituras", "/biblioteca", "/prazer-guiado", "/auth/", "/entrar", "/cadastro"] }],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
