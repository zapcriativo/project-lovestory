import type { Metadata } from "next";
import Link from "next/link";
import { accessContext, getLibrary, requireViewer } from "@/lib/data";
import { isLockedInLibrary } from "@/lib/access";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { Badge, buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Biblioteca" };

export default async function LibraryPage() {
  const viewer = await requireViewer();
  const library = (await getLibrary(viewer)).filter((i) => i.via);
  const slotStories = library.filter((i) => i.via === "free_slot" && i.story.tier === "free" && !i.story.is_complete);
  const anyLocked = library.some((i) => isLockedInLibrary(accessContext(viewer, i.story, i.via)));

  return (
    <div className="space-y-8 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-4xl text-cream">Biblioteca</h1>
        {!viewer.hasPremium && (
          <div className="rounded-xl border border-line/60 bg-plum px-4 py-3 text-sm">
            <p className="text-cream">
              Vagas grátis: <strong>{viewer.freeSlotsUsed} de 2</strong> em uso
            </p>
            {slotStories.length > 0 && <p className="text-muted">{slotStories.map((i) => i.story.title).join(" · ")}</p>}
          </div>
        )}
      </div>

      {anyLocked && !viewer.hasPremium && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
          <p className="text-cream">
            {viewer.subscription ? "Sua assinatura terminou." : "Alguns títulos precisam do Premium."} Seu progresso continua salvo e você
            retoma de onde parou ao assinar.
          </p>
          <Link href="/assinatura" className="font-semibold text-amber hover:underline">
            {viewer.subscription ? "Reativar Premium" : "Assinar Premium"}
          </Link>
        </div>
      )}

      {library.length === 0 ? (
        <div className="space-y-4 rounded-2xl border border-line/60 bg-plum p-8 text-center">
          <p className="text-muted">Sua biblioteca está vazia. Toque no marcador de uma novelinha para guardá-la aqui.</p>
          <Link href="/descobrir" className={buttonStyles.primary}>
            Descobrir histórias
          </Link>
        </div>
      ) : (
        <StoryGrid>
          {library.map(({ story, via, progress }) => {
            const locked = isLockedInLibrary(accessContext(viewer, story, via));
            return (
              <StoryCard
                key={story.id}
                story={story}
                locked={locked}
                footer={
                  <Badge tone={locked ? "muted" : progress ? "rose" : "muted"}>
                    {locked
                      ? "Bloqueada"
                      : progress?.chapters
                        ? `Cap. ${progress.chapters.number} de ${story.total_chapters}`
                        : story.is_complete
                          ? "Completa"
                          : "Em andamento"}
                  </Badge>
                }
              />
            );
          })}
        </StoryGrid>
      )}
    </div>
  );
}
