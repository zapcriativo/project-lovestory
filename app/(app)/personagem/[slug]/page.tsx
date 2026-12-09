import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCharacterBySlug, getSeriesByCharacter, requireViewer } from "@/lib/data";
import { FreeMonthFeature } from "@/components/free-month-feature";
import { countryFlag, countryLabel } from "@/lib/format";
import { CharacterAvatar, CharacterCircle } from "@/components/character-avatar";
import { FollowCharacterButton } from "@/components/follow-character-button";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { CollectionCard, storiesCountLabel } from "@/components/collection-card";
import { Icon } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/personagem/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const data = await getCharacterBySlug(slug);
  return { title: data?.character.name ?? "Personagem" };
}

export default async function CharacterPage({ params }: PageProps<"/personagem/[slug]">) {
  const { slug } = await params;
  const viewer = await requireViewer();
  const data = await getCharacterBySlug(slug);
  if (!data) notFound();
  const { character, members, couples, stories, isFollowing } = data;
  const seriesList = await getSeriesByCharacter(character.id);
  const isCouple = character.kind === "couple";
  const freeStory = stories.find((s) => s.is_free_now) ?? null;
  const origins = isCouple ? character.origins : character.origin_country ? [character.origin_country] : [];

  return (
    <div className="space-y-10 pt-6">
      <Link href="/descobrir" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Voltar
      </Link>

      <section className="flex flex-col items-center gap-6 text-center md:flex-row md:items-start md:gap-10 md:text-left">
        <CharacterAvatar character={character} size="lg" priority className="shadow-2xl shadow-black/50" />
        <div className="min-w-0 flex-1 space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.2em] text-rose">{isCouple ? "CASAL" : "PERSONAGEM"}</p>
            <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{character.name}</h1>
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm text-cream/90 md:justify-start">
              {origins.map((code) => (
                <span key={code} className="inline-flex items-center gap-1.5">
                  <span aria-hidden>{countryFlag(code)}</span> {countryLabel(code)}
                </span>
              ))}
              {character.age != null && !isCouple && <span>{character.age} anos</span>}
            </div>
          </div>
          {character.bio && <p className="mx-auto max-w-2xl whitespace-pre-line leading-relaxed text-muted md:mx-0">{character.bio}</p>}
          <div className="flex justify-center md:justify-start">
            <FollowCharacterButton characterId={character.id} name={character.name} following={isFollowing} />
          </div>
        </div>
      </section>

      {(members.length > 0 || couples.length > 0) && (
        <section className="space-y-3" aria-labelledby="related-title">
          <h2 id="related-title" className="font-serif text-2xl text-cream">
            {isCouple ? "Quem forma o casal" : couples.length > 1 ? "Casais" : "Casal"}
          </h2>
          <div className="flex flex-wrap gap-2">
            {[...members, ...couples].map((c) => (
              <CharacterCircle key={c.id} character={c} href={`/personagem/${c.slug}`} />
            ))}
          </div>
        </section>
      )}

      {seriesList.length > 0 && (
        <section className="space-y-4" aria-labelledby="series-title">
          <h2 id="series-title" className="font-serif text-2xl text-cream">
            Séries
          </h2>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
            {seriesList.map((sr) => (
              <li key={sr.id}>
                <CollectionCard
                  href={`/serie/${sr.slug}`}
                  slug={sr.slug}
                  title={sr.title}
                  coverPath={sr.cover_path}
                  coverAlt={sr.cover_alt}
                  caption={storiesCountLabel(sr.published_stories)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-4" aria-labelledby="stories-title">
        <h2 id="stories-title" className="font-serif text-2xl text-cream">
          {isCouple ? "Histórias do casal" : `Histórias de ${character.name}`}
        </h2>
        {freeStory && !viewer.hasPremium && <FreeMonthFeature story={freeStory} hasPremium={false} variant="compact" />}
        {stories.length === 0 ? (
          <p className="rounded-xl border border-line/60 bg-plum px-5 py-8 text-center text-muted">Nenhuma história publicada ainda.</p>
        ) : (
          <StoryGrid>
            {stories.map((s) => {
              const locked = s.access.level !== "full";
              return <StoryCard key={s.id} story={s} locked={locked} />;
            })}
          </StoryGrid>
        )}
      </section>
    </div>
  );
}
