/** Endereço público do site (sem barra final), para sitemap, robots e links absolutos. NEXT_PUBLIC_SITE_URL; padrão: dev local. */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3100";
  return raw.replace(/\/+$/, "");
}
