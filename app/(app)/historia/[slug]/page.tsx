import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentFreeStory, getLibraryEntry, getProgress, getStoryBySlug, requireViewer } from "@/lib/data";
import { formatDuration, formatReleaseDate } from "@/lib/format";
import { fullPositionToSample } from "@/lib/access";
import { StoryCover } from "@/components/story-cover";
import { CharacterAvatar } from "@/components/character-avatar";
import { FollowButton } from "@/components/follow-button";
import { durationLabel, freeUntilLabel } from "@/components/story-meta";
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

  const [saved, progress] = await Promise.all([getLibraryEntry(viewer.id, story.id!), getProgress(viewer.id, story.id!)]);
  const isSample = access.level === "sample";
  const isFull = access.level === "full";
  const freeStory = isSample ? await getCurrentFreeStory() : null;
  const otherFree = freeStory && freeStory.id !== story.id ? freeStory : null;

  const pct = Math.round((progress?.position ?? 0) * 100);
  const samplePct = sampleRatio ? Math.round(fullPositionToSample(progress?.position ?? 0, sampleRatio) * 100) : pct;
  const sampleDone = isSample && samplePct >= 99;
  const audioAt = progress?.audioSeconds ?? 0;
  const narrated = Boolean(story.has_narration);
  const canListen = isFull && narrated;
  const duration = durationLabel(story);
  const until = freeUntilLabel(story.free_until);
  const expired = Boolean(viewer.subscription) && !viewer.hasPremium;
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
            className={story.is_free_now ? "shadow-2xl shadow-black/50 ring-2 ring-amber/70" : "shadow-2xl shadow-black/50 ring-1 ring-line/60"}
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
            {story.is_free_now && (
              <li>
                <Badge tone="amber">
                  <Icon name="gift" className="size-3.5" /> Grátis do mês{until ? ` até ${until}` : ""}
                </Badge>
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

          {isFull && story.is_free_now && !viewer.hasPremium && (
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
              </div>
            </div>
          )}

          {tags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {tags.map((t) => (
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
