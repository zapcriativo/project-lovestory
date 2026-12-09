import type { Metadata } from "next";
import Link from "next/link";
import { getAdminCharacters } from "@/lib/data";
import { countryFlag, countryLabel, isCountryCode } from "@/lib/format";
import { CharacterAvatar } from "@/components/character-avatar";
import { Badge, buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Personagens" };

/** "32 anos · Itália" (campos vazios somem). Casal não tem idade; a origem vem da lista dos membros. */
function characterFacts(c: { kind: string; age: number | null; origin_country: string | null; origins: string[] | null }) {
  if (c.kind === "couple") return (c.origins ?? []).map((code) => countryLabel(code) || code).join(", ");
  const country = c.origin_country?.trim();
  return [c.age ? `${c.age} anos` : "", country ? (isCountryCode(country.toUpperCase()) ? countryLabel(country.toUpperCase()) : country) : ""]
    .filter(Boolean)
    .join(" · ");
}

export default async function AdminCharactersPage() {
  const characters = await getAdminCharacters();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl text-cream">Personagens</h1>
        <Link href="/admin/personagens/nova" className={buttonStyles.primary}>
          Nova personagem
        </Link>
      </div>
      <div className="overflow-hidden rounded-xl border border-line/60">
        <table className="w-full text-sm">
          <thead className="bg-wine text-left text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Personagem</th>
              <th className="hidden px-4 py-3 md:table-cell">Tipo</th>
              <th className="hidden px-4 py-3 md:table-cell">Origem</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Histórias</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/50 bg-plum/60">
            {characters.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted">
                  Nenhuma personagem ainda.
                </td>
              </tr>
            )}
            {characters.map((c) => (
              <tr key={c.id} className="hover:bg-wine/60">
                <td className="px-4 py-3">
                  <Link href={`/admin/personagens/${c.id}`} className="flex items-center gap-3">
                    <CharacterAvatar character={{ slug: c.slug, name: c.name, kind: c.kind, avatar_path: c.avatar_path, avatar_alt: c.avatar_alt }} size="sm" />
                    <span className="min-w-0">
                      <span className="block font-medium text-cream">{c.name}</span>
                      {characterFacts(c) && <span className="block text-xs text-muted">{characterFacts(c)}</span>}
                    </span>
                  </Link>
                </td>
                <td className="hidden px-4 py-3 md:table-cell">{c.kind === "couple" ? "Casal" : "Individual"}</td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {(c.origins ?? []).map((code) => `${countryFlag(code)} ${countryLabel(code)}`).join(", ") || "—"}
                </td>
                <td className="px-4 py-3">{c.status === "draft" ? <Badge>Rascunho</Badge> : "Publicada"}</td>
                <td className="px-4 py-3 text-right text-cream">{c.published_stories ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
