import type { Metadata } from "next";
import Link from "next/link";
import { getAdminCharacters } from "@/lib/data";
import { countryFlag, countryLabel, isCountryCode } from "@/lib/format";
import { CharacterAvatar } from "@/components/character-avatar";
import { buttonStyles } from "@/components/ui";
import { CharactersTable } from "./characters-table";
import { DuplicateNamesPanel } from "./duplicate-names-panel";

export const metadata: Metadata = { title: "Personagens" };
// As server actions da tela (gerar avatares com IA) rodam nesta rota: cada chamada gera um avatar, mas a Venice pode demorar.
export const maxDuration = 300;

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
      <DuplicateNamesPanel />
      <CharactersTable
        characters={characters.map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          status: c.status,
          hasAvatar: !!c.avatar_path,
          facts: characterFacts(c),
          origins: (c.origins ?? []).map((code) => `${countryFlag(code)} ${countryLabel(code)}`).join(", "),
          publishedStories: c.published_stories ?? 0,
          avatar: <CharacterAvatar character={{ slug: c.slug, name: c.name, kind: c.kind, avatar_path: c.avatar_path, avatar_alt: c.avatar_alt }} size="sm" />,
        }))}
      />
    </div>
  );
}
