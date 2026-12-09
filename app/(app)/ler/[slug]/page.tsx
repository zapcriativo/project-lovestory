import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCatalog, getCurrentFreeStory, getProgress, getSeriesForStory, getStoryBySlug, getStoryReading, requireViewer } from "@/lib/data";
import { parseStoryText } from "@/lib/story-text";
import { StoryBody } from "@/components/story-body";
import { ReaderProgress } from "@/components/reader-progress";
import { StoryAudio } from "@/components/story-audio";
import { durationLabel, FreeBadge, freeKind, IntensityFlames, storyMinutes } from "@/components/story-meta";
import { Badge, buttonStyles, Icon } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/ler/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const data = await getStoryBySlug(slug);
  return { title: data?.story.title ?? "Leitura" };
}

// Leitor da história: texto inteiro com mídia e narração para quem tem acesso completo (Premium,
// sempre grátis, grátis do mês, admin) ou a amostra (~25%, sem mídia nem áudio) com a chamada para continuar.
// Quem decide o que chega é o banco (getStoryReading); a interface só escolhe como mostrar.
export default async function ReaderPage({ params, searchParams }: PageProps<"/ler/[slug]">) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const viewer = await requireViewer();
  const data = await getStoryBySlug(slug);
  if (!data) notFound();
  const { story, cast, access, tags } = data;

  const [reading, progress] = await Promise.all([getStoryReading(story.id!), getProgress(viewer.id, story.id!)]);
  // Sem texto nem amostra (não lançada, sem 18+ confirmado): volta para a página da história.
  if (!reading) redirect(`/historia/${slug}`);
  const isSample = reading.mode === "sample";
  const [freeStory, alwaysFree] = isSample ? await Promise.all([getCurrentFreeStory(), getCatalog({ alwaysFree: true })]) : [null, []];
  const otherFree = freeStory && freeStory.id !== story.id ? freeStory : null;
  const hasAlwaysFree = alwaysFree.some((s) => s.id !== story.id);
  // Só no fim da história inteira (a amostra tem outra chamada): a próxima parte da série, se houver.
  const nextPart = isSample ? null : ((await getSeriesForStory(story.id!))?.next ?? null);

  const duration = durationLabel(story);
  const protagonists = cast.filter((c) => c.role === "protagonist");
  const leftMinutes = isSample ? Math.max(1, Math.round((storyMinutes(story) ?? 0) * (1 - reading.ratio))) : 0;
  const samplePct = isSample ? Math.round(reading.ratio * 100) : 0;
  const expired = Boolean(viewer.subscription) && !viewer.hasPremium;

  const modeLabel = isSample
    ? "Amostra grátis"
    : access.reason === "always_free"
      ? "Grátis · história completa"
      : access.reason === "free_month"
        ? "Grátis do mês"
        : "História completa";

  return (
    <article className="mx-auto max-w-2xl pt-2">
      <ReaderProgress
        storyId={story.id!}
        initialPosition={progress?.position ?? 0}
        sampleRatio={isSample ? reading.ratio : undefined}
        header={
          <Link href={`/historia/${slug}`} className="group flex min-w-0 items-center gap-2" aria-label={`Voltar para ${story.title}`}>
            <Icon name="arrow-left" className="size-4 shrink-0 text-muted group-hover:text-cream" />
            <span className="min-w-0">
              <span className="block truncate font-medium text-cream">{story.title}</span>
              <span className="block text-xs text-muted">{modeLabel}</span>
            </span>
          </Link>
        }
      />

      <header className="mb-8 mt-8 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {isSample ? (
            <Badge>
              <Icon name="lock" className="size-3.5" /> Amostra grátis · ~{samplePct}% da história
            </Badge>
          ) : freeKind(story) ? (
            <FreeBadge story={story} withUntil />
          ) : null}
          {duration && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <Icon name={story.has_narration ? "headphones" : "clock"} className="size-3.5" /> {duration}
            </span>
          )}
          <IntensityFlames tags={tags} size="xs" />
        </div>
        <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{story.title}</h1>
        {protagonists.length > 0 && (
          <p className="text-sm text-muted">
            Com{" "}
            {protagonists.map((c, i) => (
              <span key={c.id}>
                {i > 0 && (i === protagonists.length - 1 ? " e " : ", ")}
                <Link href={`/personagem/${c.slug}`} className="text-cream underline-offset-2 hover:text-rose hover:underline">
                  {c.name}
                </Link>
              </span>
            ))}
          </p>
        )}
      </header>

      {reading.mode === "full" && (reading.narrationUrl || reading.ambientUrl || reading.ambientTracks?.length || (reading.musicUrl && reading.mainScene)) && (
        <div className="mb-10">
          <StoryAudio
            storyId={story.id!}
            title={story.title!}
            narrationSrc={reading.narrationUrl}
            narrationSeconds={reading.narrationSeconds}
            ambientSrc={reading.ambientUrl}
            ambientTracks={reading.ambientTracks}
            musicSrc={reading.musicUrl}
            mainScene={reading.mainScene}
            listen={reading.listen}
            subtitle={protagonists.length ? `Com ${protagonists.map((c) => c.name).join(" e ")}` : null}
            startAt={progress?.audioSeconds ?? 0}
            autoPlay={sp.ouvir === "1"}
          />
        </div>
      )}

      {isSample && story.has_narration && (
        <p className="mb-8 flex items-start gap-2 rounded-xl border border-line/60 bg-plum/70 px-4 py-3 text-sm text-muted">
          <Icon name="headphones" className="mt-0.5 size-4 shrink-0" />
          Esta história tem narração com vozes. Ela fica disponível com a história inteira.
        </p>
      )}

      <div className="relative">
        <div data-reader-body className="prose-reader font-serif text-[1.125rem] text-cream/95 md:text-[1.2rem]">
          <StoryBody blocks={parseStoryText(reading.body)} assets={reading.mode === "full" ? reading.assets : {}}
            // Na amostra não há marcadores no texto: entram todas. No completo, só as do modo ouvir (as do texto já saem pelo `assets`).
            inline={reading.mode === "full" ? reading.inlineImages.filter((img) => img.source === "listen") : reading.inlineImages}
          />
        </div>
        {isSample && (
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[min(14rem,45%)] bg-gradient-to-t from-night via-night/85 to-transparent" />
        )}
      </div>

      {isSample ? (
        <section
          aria-labelledby="continue-title"
          className="relative mt-2 space-y-5 rounded-2xl border border-amber/40 bg-gradient-to-b from-wine to-plum p-6 text-center md:p-8"
        >
          <p className="text-xs font-semibold tracking-[0.25em] text-amber">FIM DA AMOSTRA GRÁTIS</p>
          <h2 id="continue-title" className="font-serif text-3xl text-cream">
            Continue lendo
          </h2>
          <p className="mx-auto max-w-md text-muted">
            {expired ? "Sua assinatura terminou, mas seu progresso continua salvo. " : ""}
            Ainda faltam cerca de {leftMinutes} min de <em className="text-cream">{story.title}</em>. Com o Premium você lê a história
            inteira{story.has_narration ? " e ouve a narração com vozes para cada personagem" : ""}, em todo o catálogo.
          </p>
          <div className="flex flex-col items-center gap-3">
            <Link href="/assinatura" className={buttonStyles.primary}>
              {expired ? "Reativar Premium" : "Assinar Premium"} <Icon name="arrow-right" />
            </Link>
            <p className="text-xs text-muted">Você volta exatamente para este ponto.</p>
          </div>
          {otherFree && (
            <div className="border-t border-line/60 pt-5">
              <p className="text-sm text-muted">Ou leia de graça, inteira{otherFree.has_narration ? " e com narração" : ""}, a história do mês:</p>
              <Link
                href={`/historia/${otherFree.slug}`}
                className="mt-2 inline-flex items-center gap-2 font-serif text-xl text-amber underline-offset-4 hover:underline"
              >
                <Icon name="gift" className="size-5" /> {otherFree.title}
              </Link>
            </div>
          )}
          {hasAlwaysFree && (
            <div className="border-t border-line/60 pt-5">
              <p className="text-sm text-muted">{otherFree ? "E também" : "Ou leia de graça"}, inteiras, as histórias marcadas como Grátis:</p>
              <Link
                href="/buscar?gratis=1"
                className="mt-2 inline-flex items-center gap-2 font-semibold text-lilac underline-offset-4 hover:underline"
              >
                <Icon name="unlock" className="size-5" /> Ver as histórias grátis
              </Link>
            </div>
          )}
        </section>
      ) : (
        <nav className="mt-14 space-y-6 border-t border-line/60 pt-8 text-center" aria-label="Fim da história">
          <p className="font-serif text-2xl text-rose" aria-hidden>
            ✦
          </p>
          <p className="font-serif text-xl text-cream">Fim</p>
          <div className="flex flex-wrap justify-center gap-3">
            {nextPart && (
              <Link href={`/historia/${nextPart.slug}`} className={buttonStyles.primary}>
                Próxima parte da série · Parte {nextPart.part} <Icon name="arrow-right" />
              </Link>
            )}
            {protagonists[0] && (
              <Link href={`/personagem/${protagonists[0].slug}`} className={buttonStyles.outline}>
                Mais com {protagonists[0].name}
              </Link>
            )}
            <Link href="/descobrir" className={nextPart ? buttonStyles.outline : buttonStyles.primary}>
              Descobrir mais histórias <Icon name="arrow-right" />
            </Link>
          </div>
        </nav>
      )}
    </article>
  );
}
