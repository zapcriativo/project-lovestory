import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCatalog, getCurrentFreeStory, getLibraryEntry, getProgress, getSeriesForStory, getStoryBySlug, requireViewer } from "@/lib/data";
import { formatDuration, formatReleaseDate } from "@/lib/format";
import { fullPositionToSample } from "@/lib/access";
import { StoryCover } from "@/components/story-cover";
import { CharacterAvatar } from "@/components/character-avatar";
import { FollowButton } from "@/components/follow-button";
import { durationLabel, FreeBadge, freeKind, freeRing, freeUntilLabel, IntensityFlames, intensityOf } from "@/components/story-meta";
import { Badge, buttonStyles, Icon } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/historia/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const data = await getStoryBySlug(slug);
  return { title: data?.story.title ?? "História" };
}

export default async function StoryPage({ params }: PageProps<"/historia/[slug]">) {
  const { slug } = await params;
  const viewer = await requireViewer();
  const data = await getStoryBySlug(slug);
  if (!data) notFound();
  const { story, tags, cast, access, sampleRatio } = data;

  const [saved, progress, seriesInfo] = await Promise.all([
    getLibraryEntry(viewer.id, story.id!),
    getProgress(viewer.id, story.id!),
    getSeriesForStory(story.id!),
  ]);
  const isSample = access.level === "sample";
  const isFull = access.level === "full";
  // Na amostra, aponta caminhos para ler de graça: a grátis do mês e as sempre grátis.
  const [freeStory, alwaysFree] = isSample ? await Promise.all([getCurrentFreeStory(), getCatalog({ alwaysFree: true })]) : [null, []];
  const otherFree = freeStory && freeStory.id !== story.id ? freeStory : null;
  const hasAlwaysFree = alwaysFree.some((s) => s.id !== story.id);
  const free = freeKind(story);
  // Aberta de graça para esta conta (sem Premium): sempre grátis ou grátis do mês.
  const openForFree = isFull && (access.reason === "always_free" || access.reason === "free_month");

  const pct = Math.round((progress?.position ?? 0) * 100);
  const samplePct = sampleRatio ? Math.round(fullPositionToSample(progress?.position ?? 0, sampleRatio) * 100) : pct;
  const sampleDone = isSample && samplePct >= 99;
  const audioAt = progress?.audioSeconds ?? 0;
  const narrated = Boolean(story.has_narration);
  const canListen = isFull && narrated;
  const duration = durationLabel(story);
  const until = freeUntilLabel(story.free_until);
  const expired = Boolean(viewer.subscription) && !viewer.hasPremium;
  // A intensidade aparece em corações em chamas na meta; as demais tags seguem como chips.
  const intensity = intensityOf(tags);
  const chipTags = tags.filter((t) => t.kind !== "intensity");
  const kicker = tags.filter((t) => t.kind !== "intensity").map((t) => t.name.toUpperCase()).join(" • ");

  // Prévia de admin: rascunho ou agendada ainda não aparecem para as leitoras.
  const now = new Date();
  const adminPreview =
    viewer.isAdmin && (story.status !== "published" || !story.publish_at || new Date(story.publish_at) > now)
      ? story.status !== "published"
        ? "Rascunho: só admins veem esta página."
        : story.publish_at
          ? `Agendada para ${formatReleaseDate(story.publish_at)} (Brasília): só admins veem por enquanto.`
          : "Publicada sem data de lançamento: só admins veem."
      : null;

  const readLabel = isSample
    ? sampleDone
      ? "Amostra lida · Assinar para continuar"
      : samplePct > 0
        ? `Continuar amostra · ${samplePct}%`
        : "Ler amostra grátis"
    : pct > 0 && pct < 99
      ? `Continuar · ${pct}%`
      : pct >= 99
        ? "Ler de novo"
        : openForFree
          ? "Ler grátis"
          : "Ler agora";

  return (
    <div className="space-y-10 pt-6">
      <Link href="/descobrir" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Voltar
      </Link>

      {adminPreview && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          <Badge tone="amber">Admin</Badge> {adminPreview}
          <Link href={`/admin/historias/${story.id}`} className="font-semibold underline-offset-2 hover:underline">
            Editar
          </Link>
        </p>
      )}

      <section className="grid gap-8 md:grid-cols-[minmax(0,300px)_1fr] md:gap-10">
        <div className="relative mx-auto w-full max-w-[260px] md:max-w-[300px]">
          <StoryCover
            story={story}
            priority
            sizes="(min-width: 768px) 300px, 70vw"
            className={`shadow-2xl shadow-black/50 ${freeRing(story) ?? "ring-1 ring-line/60"}`}
          />
          {isSample && (
            <span className="absolute right-3 top-3 rounded-full bg-night/85 p-2 text-cream" title="Só a amostra grátis">
              <Icon name="lock" className="size-4" />
              <span className="sr-only">Só a amostra grátis</span>
            </span>
          )}
        </div>

        <div className="space-y-5">
          {kicker && <p className="text-xs font-semibold tracking-[0.2em] text-rose">{kicker}</p>}
          <div className="space-y-2">
            <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{story.title}</h1>
            {story.tagline && <p className="text-lg text-cream/85">{story.tagline}</p>}
          </div>

          <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-cream/90" aria-label="Sobre a história">
            {duration && (
              <li className="inline-flex items-center gap-1.5">
                <Icon name={narrated ? "headphones" : "clock"} className="size-4 text-muted" /> {duration}
                {narrated ? " · com narração" : ""}
              </li>
            )}
            {intensity && (
              <li className="inline-flex items-center">
                <IntensityFlames tags={tags} withLabel />
              </li>
            )}
            {free && (
              <li>
                <FreeBadge story={story} withUntil />
              </li>
            )}
          </ul>

          {story.synopsis && <p className="max-w-2xl whitespace-pre-line leading-relaxed text-muted">{story.synopsis}</p>}

          {access.level !== "none" ? (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link href={sampleDone ? "/assinatura" : `/ler/${slug}`} className={buttonStyles.primary}>
                <Icon name="book" /> {readLabel}
              </Link>
              {canListen && (
                <Link href={`/ler/${slug}?ouvir=1`} className={buttonStyles.outline}>
                  <Icon name="headphones" /> {audioAt > 3 ? `Continuar ouvindo · ${formatDuration(audioAt)}` : "Ouvir"}
                </Link>
              )}
              <FollowButton storyId={story.id!} following={saved} />
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-line/60 bg-plum px-4 py-3 text-sm">
              {access.reason === "signed_out" ? (
                <>
                  <p className="text-cream">Para ler, confirme que você tem 18 anos ou mais.</p>
                  <Link href="/maiores" className="font-semibold text-rose hover:underline">
                    Confirmar idade
                  </Link>
                </>
              ) : (
                <p className="text-cream">Esta história ainda não foi lançada.</p>
              )}
            </div>
          )}

          {access.reason === "always_free" && (
            <p className="flex items-start gap-2 rounded-xl border border-lilac/40 bg-lilac/10 px-4 py-3 text-sm text-cream">
              <Icon name="unlock" className="mt-0.5 size-4 shrink-0 text-lilac" />
              <span>
                Esta história é grátis: está aberta inteira{narrated ? ", com narração," : ""} para todas as contas, sem prazo.
              </span>
            </p>
          )}

          {access.reason === "free_month" && (
            <p className="flex items-start gap-2 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-cream">
              <Icon name="gift" className="mt-0.5 size-4 shrink-0 text-amber" />
              <span>
                É a grátis do mês: está aberta inteira{narrated ? ", com narração," : ""} para todas as contas{until ? ` até ${until}` : ""}. Depois
                disso volta a ser amostra, e o seu progresso fica salvo.
              </span>
            </p>
          )}

          {isSample && (
            <div className="space-y-3 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm">
              <p className="font-semibold text-cream">O que a amostra grátis inclui</p>
              <ul className="space-y-1.5 text-cream/90">
                <li className="flex gap-2">
                  <Icon name="check" className="mt-0.5 size-4 shrink-0 text-amber" /> O começo da história, cerca de um quarto do texto.
                </li>
                <li className="flex gap-2">
                  <Icon name="lock" className="mt-0.5 size-4 shrink-0 text-muted" />
                  {narrated ? "O resto do texto, a narração e as imagens ficam no Premium." : "O resto do texto e as imagens ficam no Premium."}
                </li>
              </ul>
              {expired && <p className="text-muted">Sua assinatura terminou. Seu progresso continua salvo e você retoma de onde parou.</p>}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
                <Link href="/assinatura" className="inline-flex items-center gap-1.5 font-semibold text-amber hover:underline">
                  {expired ? "Reativar Premium" : "Assinar Premium"} <Icon name="arrow-right" className="size-4" />
                </Link>
                {otherFree && (
                  <Link href={`/historia/${otherFree.slug}`} className="inline-flex items-center gap-1.5 text-cream underline-offset-2 hover:underline">
                    <Icon name="gift" className="size-4 text-amber" /> Grátis do mês: {otherFree.title}
                  </Link>
                )}
                {hasAlwaysFree && (
                  <Link href="/buscar?gratis=1" className="inline-flex items-center gap-1.5 text-cream underline-offset-2 hover:underline">
                    <Icon name="unlock" className="size-4 text-lilac" /> Histórias grátis inteiras
                  </Link>
                )}
              </div>
            </div>
          )}

          {chipTags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chipTags.map((t) => (
                <Link
                  key={t.slug}
                  href={`/buscar?tags=${t.slug}`}
                  className="rounded-full border border-line px-3 py-1 text-xs text-cream hover:border-rose/60 focus-visible:outline-2 focus-visible:outline-rose"
                >
                  {t.name}
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      {seriesInfo && (
        <section aria-labelledby="series-title" className="space-y-4 rounded-2xl border border-rose/30 bg-plum p-4 md:p-5">
          <div className="space-y-1">
            <p className="text-xs font-semibold tracking-[0.2em] text-rose">SÉRIE</p>
            <h2 id="series-title" className="font-serif text-xl text-cream md:text-2xl">
              Faz parte da série{" "}
              <Link href={`/serie/${seriesInfo.series.slug}`} className="text-rose underline-offset-4 hover:underline">
                {seriesInfo.series.title}
              </Link>{" "}
              <span className="whitespace-nowrap text-muted">
                · Parte {seriesInfo.part} de {seriesInfo.total}
              </span>
            </h2>
            <p className="text-sm text-muted">Cada parte tem começo, meio e fim; juntas, elas se completam.</p>
          </div>
          <nav aria-label="Partes da série" className="flex flex-wrap items-stretch gap-3">
            {seriesInfo.previous && (
              <Link href={`/historia/${seriesInfo.previous.slug}`} className={`${buttonStyles.outline} min-w-0 justify-start text-left`}>
                <Icon name="arrow-left" className="size-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs text-muted">Parte anterior · Parte {seriesInfo.previous.part}</span>
                  <span className="block truncate">{seriesInfo.previous.title}</span>
                </span>
              </Link>
            )}
            {seriesInfo.next && (
              <Link href={`/historia/${seriesInfo.next.slug}`} className={`${buttonStyles.outline} min-w-0 justify-end text-right sm:ml-auto`}>
                <span className="min-w-0">
                  <span className="block text-xs text-muted">Próxima parte · Parte {seriesInfo.next.part}</span>
                  <span className="block truncate">{seriesInfo.next.title}</span>
                </span>
                <Icon name="arrow-right" className="size-4 shrink-0" />
              </Link>
            )}
            <Link href={`/serie/${seriesInfo.series.slug}`} className={`${buttonStyles.ghost} text-sm`}>
              Ver a série inteira
            </Link>
          </nav>
        </section>
      )}

      {cast.length > 0 && (
        <section className="space-y-4" aria-labelledby="cast-title">
          <h2 id="cast-title" className="font-serif text-2xl text-cream">
            Elenco
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cast.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/personagem/${c.slug}`}
                  className="flex items-center gap-3 rounded-xl border border-line/60 bg-plum p-3 transition hover:border-rose/50 focus-visible:outline-2 focus-visible:outline-rose"
                >
                  <CharacterAvatar character={c} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-cream">{c.name}</span>
                    <span className="block text-xs text-muted">
                      {c.role === "protagonist" ? "Protagonista" : "Elenco de apoio"}
                      {c.kind === "couple" ? " · casal" : ""}
                    </span>
                  </span>
                  <Icon name="arrow-right" className="ml-auto size-4 shrink-0 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
