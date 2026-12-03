import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentFreeStory, getFollowedCharacters, getLibrary, requireViewer } from "@/lib/data";
import { CharacterCircle } from "@/components/character-avatar";
import { FreeMonthFeature } from "@/components/free-month-feature";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { Badge, buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Biblioteca" };

export default async function LibraryPage() {
  const viewer = await requireViewer();
  const [allLibrary, followedCharacters, freeStory] = await Promise.all([getLibrary(viewer), getFollowedCharacters(), getCurrentFreeStory()]);
  // Biblioteca = histórias salvas. Cadeado = a pessoa só tem a amostra grátis (o progresso fica preservado).
  const library = allLibrary.filter((i) => i.saved);
  const anyLocked = library.some((i) => i.access.level !== "full");
  const expired = Boolean(viewer.subscription) && !viewer.hasPremium;
  const freeProgress = freeStory ? allLibrary.find((i) => i.story.id === freeStory.id)?.progress?.position : null;

  return (
    <div className="space-y-8 pt-6">
      <h1 className="font-serif text-4xl text-cream">Biblioteca</h1>

      {freeStory && !viewer.hasPremium && <FreeMonthFeature story={freeStory} hasPremium={false} progress={freeProgress} variant="compact" />}

      {anyLocked && !viewer.hasPremium && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
          <p className="text-cream">
            {expired ? "Sua assinatura terminou: você volta a ler as amostras grátis." : "No plano grátis você lê o começo de cada história."} Seu progresso
            continua salvo e você retoma de onde parou ao assinar.
          </p>
          <Link href="/assinatura" className="font-semibold text-amber hover:underline">
            {expired ? "Reativar Premium" : "Assinar Premium"}
          </Link>
        </div>
      )}

      {library.length === 0 ? (
        <div className="space-y-4 rounded-2xl border border-line/60 bg-plum p-8 text-center">
          <p className="text-muted">Sua biblioteca está vazia. Toque no marcador de uma história para guardá-la aqui.</p>
          <Link href="/descobrir" className={buttonStyles.primary}>
            Descobrir histórias
          </Link>
        </div>
      ) : (
        <StoryGrid>
          {library.map(({ story, access, progress }) => {
            const locked = access.level !== "full";
            const pct = progress ? Math.round(progress.position * 100) : 0;
            return (
              <StoryCard
                key={story.id}
                story={story}
                locked={locked}
                footer={
                  <Badge tone={pct > 0 && !locked ? "rose" : "muted"}>
                    {pct >= 99 ? "Lida" : pct > 0 ? `${pct}% lido` : locked ? "Amostra grátis" : "Não iniciada"}
                  </Badge>
                }
              />
            );
          })}
        </StoryGrid>
      )}

      {followedCharacters.length > 0 && (
        <section className="space-y-3" aria-labelledby="followed-title">
          <h2 id="followed-title" className="font-serif text-2xl text-cream">
            Personagens que você segue
          </h2>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
            {followedCharacters.map((c) => (
              <CharacterCircle key={c.id} character={c} href={`/personagem/${c.slug}`} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
