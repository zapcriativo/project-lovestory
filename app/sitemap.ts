import type { MetadataRoute } from "next";
import { getSitemapEntries } from "@/lib/data";
import { siteUrl } from "@/lib/site-url";

// Lê o banco a cada pedido (não no build): só entra o que um visitante pode ver, histórias lançadas e vitrines publicadas.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const entries = await getSitemapEntries().catch(() => null);
  const url = (path: string) => `${base}${path}`;
  const list: MetadataRoute.Sitemap = [{ url: `${base}/`, changeFrequency: "daily", priority: 1 }, { url: url("/termos"), changeFrequency: "yearly", priority: 0.2 }];
  if (!entries) return list;
  const at = (iso: string) => new Date(iso);
  for (const s of entries.stories) list.push({ url: url(`/historia/${encodeURIComponent(s.slug)}`), lastModified: at(s.updatedAt), changeFrequency: "weekly", priority: 0.8 });
  for (const c of entries.categories) list.push({ url: url(`/categoria/${encodeURIComponent(c.slug)}`), lastModified: at(c.updatedAt), changeFrequency: "weekly", priority: 0.6 });
  for (const s of entries.series) list.push({ url: url(`/serie/${encodeURIComponent(s.slug)}`), lastModified: at(s.updatedAt), changeFrequency: "weekly", priority: 0.6 });
  for (const c of entries.characters) list.push({ url: url(`/personagem/${encodeURIComponent(c.slug)}`), lastModified: at(c.updatedAt), changeFrequency: "weekly", priority: 0.5 });
  return list;
}
