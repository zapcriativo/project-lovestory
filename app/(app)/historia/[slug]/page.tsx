import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { accessContext, getLibraryEntry, getProgress, getStoryBySlug, requireViewer } from "@/lib/data";
import { chapterState, type ChapterState } from "@/lib/access";
import { formatReleaseDate, releaseLabel } from "@/lib/format";
import { StoryCover } from "@/components/story-cover";
import { FollowButton } from "@/components/follow-button";
import { Badge, buttonStyles, cx, Icon } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/historia/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const data = await getStoryBySlug(slug);
  return { title: data?.story.title ?? "Novelinha" };
}

const stateLabel: Record<ChapterState, string> = {
  readable: "",
  upcoming: "Em breve",
  needs_follow: "Acompanhe para ler",
  slots_full: "Sem vagas grátis",
  premium_locked: "Premium",
};

export default async function StoryPage({ params, searchParams }: PageProps<"/historia/[slug]">) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const viewer = await requireViewer();
  const data = await getStoryBySlug(slug);
  if (!data) notFound();
  const { story, tags, chapters } = data;

  const [via, progress] = await Promise.all([getLibraryEntry(viewer.id, story.id!), getProgress(viewer.id, story.id!)]);
  const ctx = accessContext(viewer, story, via);
  const states = chapters.map((c) => ({ chapter: c, state: chapterState(c, ctx) }));
  const tab = sp.aba === "sobre" ? "sobre" : "capitulos";

  const progressChapter = progress?.chapters?.number;
  const progressState = states.find((s) => s.chapter.number === progressChapter)?.state;
  const first = states[0];
  const cta =
    progressChapter && progressState === "readable"
      ? { href: `/ler/${slug}/${progressChapter}`, label: `Continuar · Cap. ${progressChapter}` }
      : first?.state === "readable"
        ? { href: `/ler/${slug}/1`, label: "Ler primeiro capítulo" }
        : null;

  const usesSlot = story.tier === "free" && !viewer.hasPremium && !story.is_complete && via !== "free_slot";
  const blocked = states.find((s) => s.state === "needs_follow" || s.state === "slots_full" || s.state === "premium_locked")?.state;
  const kicker = tags.filter((t) => t.kind !== "intensity").map((t) => t.name.toUpperCase()).join(" • ");

  return (
    <div className="space-y-10 pt-6">
      <Link href="/descobrir" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Voltar
      </Link>

      <section className="grid gap-8 md:grid-cols-[minmax(0,300px)_1fr] md:gap-10">
        <StoryCover story={story} priority sizes="(min-width: 768px) 300px, 70vw" className="mx-auto w-full max-w-[300px] shadow-2xl shadow-black/50 ring-1 ring-line/60" />

        <div className="space-y-5">
          <p className="text-xs font-semibold tracking-[0.2em] text-rose">
            {story.tier === "premium" ? "PREMIUM • " : ""}
            {kicker}
          </p>
          <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{story.title}</h1>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-cream/90">
            <span className="inline-flex items-center gap-1.5">
              <Icon name="book" className="size-4" /> {story.total_chapters} capítulos
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Icon name="refresh" className="size-4" /> {story.is_complete ? "Completa" : "Em andamento"}
            </span>
            {!story.is_complete && story.next_publish_at && (
              <span className="text-muted">Próximo: {formatReleaseDate(story.next_publish_at)}</span>
            )}
          </div>
          <p className="max-w-2xl leading-relaxed text-muted">{story.synopsis}</p>
          <div className="flex flex-wrap gap-2">
            {tags.map((t) => (
              <Link key={t.slug} href={`/buscar?tags=${t.slug}`} className="rounded-full border border-line px-3 py-1 text-xs text-cream hover:border-rose/60">
                {t.name}
              </Link>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {cta ? (
              <Link href={cta.href} className={buttonStyles.primary}>
                <Icon name="book" /> {cta.label}
              </Link>
            ) : (
              <span className={cx(buttonStyles.outline, "pointer-events-none opacity-70")}>
                {first?.chapter.publish_at ? `Estreia ${formatReleaseDate(first.chapter.publish_at)}` : "Em breve"}
              </span>
            )}
            <FollowButton storyId={story.id!} following={via !== null} usesSlot={usesSlot} />
          </div>

          {blocked && <AccessNotice state={blocked} storyId={story.id!} following={via !== null} />}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex gap-6 border-b border-line/70" role="tablist">
          <TabLink href={`/historia/${slug}`} active={tab === "capitulos"}>
            Capítulos
          </TabLink>
          <TabLink href={`/historia/${slug}?aba=sobre`} active={tab === "sobre"}>
            Sobre a história
          </TabLink>
        </div>

        {tab === "capitulos" ? (
          <ol className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/50 bg-plum/60">
            {states.map(({ chapter, state }) => {
              const current = chapter.number === progressChapter;
              const row = (
                <div className={cx("flex items-center gap-4 px-4 py-3.5", state === "readable" ? "hover:bg-wine" : "opacity-80", current && "bg-wine")}>
                  <span className="w-5 text-rose">
                    <Icon name={state === "readable" ? "play" : "lock"} className={state === "readable" ? "size-4" : "size-4 text-muted"} />
                  </span>
                  <span className={cx("flex-1", state === "readable" ? "font-medium text-cream" : "text-cream/80")}>
                    {chapter.number}. {chapter.title}
                  </span>
                  <span className="text-right text-xs text-muted">
                    {state === "readable"
                      ? current
                        ? `Lendo · ${Math.round(Number(progress?.position ?? 0) * 100)}%`
                        : chapter.number === 1 && !viewer.hasPremium
                          ? "Leitura livre"
                          : `${chapter.word_count} palavras`
                      : state === "upcoming"
                        ? releaseLabel(chapter.publish_at)
                        : stateLabel[state]}
                  </span>
                </div>
              );
              return (
                <li key={chapter.id}>{state === "readable" ? <Link href={`/ler/${slug}/${chapter.number}`}>{row}</Link> : row}</li>
              );
            })}
          </ol>
        ) : (
          <div className="max-w-2xl space-y-4 text-muted">
            <p className="leading-relaxed">{story.synopsis}</p>
            <dl className="grid grid-cols-2 gap-4 rounded-xl border border-line/50 bg-plum/60 p-5 text-sm">
              <div>
                <dt className="text-muted">Publicados</dt>
                <dd className="text-cream">
                  {story.published_chapters} de {story.total_chapters}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Lançamentos</dt>
                <dd className="text-cream">Segundas, 19h</dd>
              </div>
              <div>
                <dt className="text-muted">Plano</dt>
                <dd className="text-cream">{story.tier === "premium" ? <Badge tone="amber">Premium</Badge> : "Grátis"}</dd>
              </div>
              <div>
                <dt className="text-muted">Intensidade</dt>
                <dd className="text-cream">{tags.find((t) => t.kind === "intensity")?.name ?? "—"}</dd>
              </div>
            </dl>
          </div>
        )}
      </section>
    </div>
  );
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      role="tab"
      aria-selected={active}
      className={cx("-mb-px border-b-2 px-1 pb-3 text-sm font-medium", active ? "border-rose text-rose" : "border-transparent text-muted hover:text-cream")}
    >
      {children}
    </Link>
  );
}

function AccessNotice({ state, storyId, following }: { state: ChapterState; storyId: string; following: boolean }) {
  if (state === "premium_locked") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
        <p className="text-cream">O capítulo 1 é leitura livre. Assine o Premium para ler a temporada inteira.</p>
        <Link href="/assinatura" className="font-semibold text-amber hover:underline">
          Assinar Premium
        </Link>
      </div>
    );
  }
  if (state === "needs_follow") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm">
        <p className="text-cream">
          {following ? "Esta novelinha está na sua biblioteca, mas sem vaga grátis." : "Para ler a partir do capítulo 2, acompanhe esta novelinha."} Ela usa 1 das suas 2 vagas
          grátis até o último capítulo sair.
        </p>
        <FollowButton storyId={storyId} following={false} usesSlot variant="full" />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm">
      <p className="text-cream">Suas 2 vagas grátis estão ocupadas. Uma vaga volta quando sai o último capítulo de uma novelinha que você acompanha.</p>
      <Link href="/assinatura" className="font-semibold text-rose hover:underline">
        Ler tudo com Premium
      </Link>
    </div>
  );
}
