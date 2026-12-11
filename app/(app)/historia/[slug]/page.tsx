import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCatalog, getCurrentFreeStory, getLibraryEntry, getProgress, getSeriesForStory, getStoryBySlug, getViewer } from "@/lib/data";
import { formatDuration, formatReleaseDate } from "@/lib/format";
import { fullPositionToSample } from "@/lib/access";
import { StoryCover } from "@/components/story-cover";
import { CharacterAvatar } from "@/components/character-avatar";
import { FollowButton } from "@/components/follow-button";
import { durationLabel, freeKind, freeRing, freeUntilLabel, intensityOf, needsAudioNotice } from "@/components/story-meta";
import { isPeriodEra } from "@/lib/eras";
import { AudienceBadge, EraBadge, FormatBadge, FreeBadge, IntensityFlames } from "@/components/story-badges";
import { Badge, buttonStyles, Icon } from "@/components/ui";
import { LoginButton } from "@/components/login-button";
import { getEnabledLanguages, getT } from "@/lib/i18n/server";
import { AudioUnavailable, FallbackNotice } from "@/components/language-notices";
import { StoryLanguages } from "@/components/story-languages";
import { upper } from "@/lib/i18n/format";

export async function generateMetadata({ params }: PageProps<"/historia/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const t = await getT();
  const data = await getStoryBySlug(slug, t.locale);
  const description = data?.story.tagline ?? data?.story.synopsis?.replace(/\s+/g, " ").trim().slice(0, 200);
  return { title: data?.story.title ?? t("meta.storyFallback"), ...(description ? { description } : {}) };
}

export default async function StoryPage({ params }: PageProps<"/historia/[slug]">) {
  const { slug } = await params;
  const t = await getT();
  const viewer = await getViewer();
  const lang = t.locale;
  // Sem texto no idioma do site, a história vem no original (`isFallback`): a página não some.
  const data = await getStoryBySlug(slug, lang);
  if (!data) notFound();
  const { story, tags, cast, access, sampleRatio, isFallback, signature, era, audienceMinAge, avgAge, format, pointOfView } = data;

  const [saved, progress, seriesInfo, enabledLanguages] = await Promise.all([
    // Visitante não tem biblioteca nem progresso (nada é salvo sem conta).
    viewer ? getLibraryEntry(viewer.id, story.id!) : Promise.resolve(false),
    // Só vale a escuta salva na narração deste idioma (em outro, `audioSeconds` vem 0).
    viewer ? getProgress(viewer.id, story.id!, story.language) : Promise.resolve(null),
    getSeriesForStory(story.id!, lang),
    getEnabledLanguages(),
  ]);
  const nativeName = new Map(enabledLanguages.map((l) => [l.code, l.native_name]));
  const named = (codes: string[]) => codes.flatMap((code) => (nativeName.has(code) ? [{ code, nativeName: nativeName.get(code)! }] : []));
  // "Também disponível em": os outros idiomas com texto (o idioma em que a página está não entra).
  const alsoIn = named(story.languages.filter((code) => code.toLowerCase() !== lang.toLowerCase()));
  const isSample = access.level === "sample";
  const isFull = access.level === "full";
  // Na amostra, aponta caminhos para ler de graça: a grátis do mês e as sempre grátis.
  const [freeStory, alwaysFree] = isSample ? await Promise.all([getCurrentFreeStory(lang), getCatalog({ alwaysFree: true, lang })]) : [null, []];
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
  // Texto sem narração neste idioma (ou a história traz narração em outros): avisa. Nunca há player nesse caso.
  const audioNotice = needsAudioNotice({ hasNarration: narrated, language: story.language, originalLanguage: story.original_language, narrationLanguages: story.narration_languages });
  // Narração que existe em outros idiomas, para quem tem acesso completo (o leitor toca com o texto atual).
  const listenElsewhere = isFull && !narrated ? named(story.narration_languages) : [];
  const duration = durationLabel(story);
  const until = freeUntilLabel(story.free_until, t.locale);
  const expired = Boolean(viewer?.subscription) && !viewer?.hasPremium;
  // Fim da amostra: "login" (visitante) convida a entrar; "premium" (conta grátis) convida a assinar.
  const loginGate = access.gate === "login";
  // A intensidade aparece em corações em chamas na meta; as demais tags seguem como chips.
  const intensity = intensityOf(tags);
  const chipTags = tags.filter((t) => t.kind !== "intensity");
  const kicker = tags.filter((tag) => tag.kind !== "intensity").map((tag) => upper(tag.name, t.locale)).join(" • ");

  // Prévia de admin: rascunho ou agendada ainda não aparecem para as leitoras.
  const now = new Date();
  const adminPreview =
    viewer?.isAdmin && (story.status !== "published" || !story.publish_at || new Date(story.publish_at) > now)
      ? story.status !== "published"
        ? "Rascunho: só admins veem esta página."
        : story.publish_at
          ? `Agendada para ${formatReleaseDate(story.publish_at)} (Brasília): só admins veem por enquanto.`
          : "Publicada sem data de lançamento: só admins veem."
      : null;

  const readLabel = isSample
    ? sampleDone
      ? t("cta.sampleDone")
      : samplePct > 0
        ? t("story.readContinueSample", { pct: samplePct })
        : t("cta.readSample")
    : pct > 0 && pct < 99
      ? t("story.readContinue", { pct })
      : pct >= 99
        ? t("story.readAgain")
        : openForFree
          ? t("cta.readFree")
          : t("cta.readNow");

  return (
    <div className="space-y-10 pt-6">
      <Link href="/" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> {t("common.back")}
      </Link>

      {isFallback && <FallbackNotice requested={lang} shown={story.language} />}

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
            <span className="absolute right-3 top-3 rounded-full bg-night/85 p-2 text-cream" title={t("common.sampleOnly")}>
              <Icon name="lock" className="size-4" />
              <span className="sr-only">{t("common.sampleOnly")}</span>
            </span>
          )}
        </div>

        <div className="space-y-5">
          {kicker && <p className="text-xs font-semibold tracking-[0.2em] text-rose">{kicker}</p>}
          <div className="space-y-2" lang={story.language}>
            <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{story.title}</h1>
            {story.tagline && <p className="text-lg text-cream/85">{story.tagline}</p>}
            {signature && (
              <p className="text-sm italic text-muted">
                {t("story.sentBy", { name: signature.name })}
                {signature.city ? ` · ${signature.city}` : ""}
              </p>
            )}
          </div>

          <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-cream/90" aria-label={t("story.about")}>
            {duration && (
              <li className="inline-flex items-center gap-1.5">
                <Icon name={narrated ? "headphones" : "clock"} className="size-4 text-muted" /> {duration}
                {narrated ? ` · ${t("story.withNarration")}` : ""}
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
            {format === "anonymous" && (
              <li>
                <FormatBadge format={format} />
              </li>
            )}
            {format !== "anonymous" && pointOfView === "first" && (
              <li className="text-muted">{t("storyMeta.povFirstNote")}</li>
            )}
            {isPeriodEra(era) && (
              <li>
                <EraBadge era={era} />
              </li>
            )}
            {audienceMinAge && (
              <li>
                <AudienceBadge minAge={audienceMinAge} />
              </li>
            )}
          </ul>
          {avgAge ? <p className="-mt-3 text-xs text-muted">{t("storyMeta.avgAge", { age: avgAge })}</p> : null}

          {story.synopsis && <p lang={story.language} className="max-w-2xl whitespace-pre-line leading-relaxed text-muted">{story.synopsis}</p>}

          {audioNotice && access.level !== "none" && <AudioUnavailable slug={slug} listen={listenElsewhere} />}

          {access.level !== "none" ? (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {sampleDone && loginGate ? (
                <LoginButton next={`/ler/${slug}`} className={buttonStyles.primary}>
                  <Icon name="book" /> {t("common.signInOrSignUp")}
                </LoginButton>
              ) : (
                <Link href={sampleDone ? "/assinatura" : `/ler/${slug}`} className={buttonStyles.primary}>
                  <Icon name="book" /> {readLabel}
                </Link>
              )}
              {canListen && (
                <Link href={`/ler/${slug}?ouvir=1`} className={buttonStyles.outline}>
                  <Icon name="headphones" /> {audioAt > 3 ? t("story.continueListening", { time: formatDuration(audioAt) }) : t("cta.listen")}
                </Link>
              )}
              <FollowButton storyId={story.id!} following={saved} />
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-line/60 bg-plum px-4 py-3 text-sm">
              {access.reason === "signed_out" ? (
                <>
                  <p className="text-cream">{t("story.signedOutPrompt")}</p>
                  <Link href={`/maiores?next=${encodeURIComponent(`/historia/${slug}`)}`} className="font-semibold text-rose hover:underline">
                    {t("story.confirmAge")}
                  </Link>
                </>
              ) : (
                <p className="text-cream">{t("story.notReleased")}</p>
              )}
            </div>
          )}

          {access.reason === "always_free" && (
            <p className="flex items-start gap-2 rounded-xl border border-lilac/40 bg-lilac/10 px-4 py-3 text-sm text-cream">
              <Icon name="unlock" className="mt-0.5 size-4 shrink-0 text-lilac" />
              <span>
                {t("story.alwaysFreeNote", { narrated: narrated ? t("common.narratedInline") : "" })}
              </span>
            </p>
          )}

          {access.reason === "free_month" && (
            <p className="flex items-start gap-2 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-cream">
              <Icon name="gift" className="mt-0.5 size-4 shrink-0 text-amber" />
              <span>
                {t("story.freeMonthNote", {
                  narrated: narrated ? t("common.narratedInline") : "",
                  until: until ? t("common.untilInline", { date: until }) : "",
                })}
              </span>
            </p>
          )}

          {isSample && (
            <div className="space-y-3 rounded-xl border border-amber/40 bg-amber/10 p-4 text-sm">
              <p className="font-semibold text-cream">{t("story.sampleIncludes")}</p>
              <ul className="space-y-1.5 text-cream/90">
                <li className="flex gap-2">
                  <Icon name="check" className="mt-0.5 size-4 shrink-0 text-amber" /> {t("story.sampleStart")}
                </li>
                <li className="flex gap-2">
                  <Icon name="lock" className="mt-0.5 size-4 shrink-0 text-muted" />
                  {narrated ? t("story.sampleRestNarrated") : t("story.sampleRest")}
                </li>
              </ul>
              {expired && <p className="text-muted">{t("story.subscriptionEnded")}</p>}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
                {loginGate ? (
                  <LoginButton next={`/historia/${slug}`} className="inline-flex items-center gap-1.5 font-semibold text-amber hover:underline">
                    {t("common.signInOrSignUp")} <Icon name="arrow-right" className="size-4" />
                  </LoginButton>
                ) : (
                  <Link href="/assinatura" className="inline-flex items-center gap-1.5 font-semibold text-amber hover:underline">
                    {expired ? t("common.reactivate") : t("common.subscribe")} <Icon name="arrow-right" className="size-4" />
                  </Link>
                )}
                {otherFree && (
                  <Link href={`/historia/${otherFree.slug}`} className="inline-flex items-center gap-1.5 text-cream underline-offset-2 hover:underline">
                    <Icon name="gift" className="size-4 text-amber" /> {t("story.freeMonthLink", { title: otherFree.title ?? "" })}
                  </Link>
                )}
                {hasAlwaysFree && (
                  <Link href="/buscar?gratis=1" className="inline-flex items-center gap-1.5 text-cream underline-offset-2 hover:underline">
                    <Icon name="unlock" className="size-4 text-lilac" /> {t("story.freeStoriesLink")}
                  </Link>
                )}
              </div>
            </div>
          )}

          {alsoIn.length > 0 && <StoryLanguages languages={alsoIn} />}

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
            <p className="text-xs font-semibold tracking-[0.2em] text-rose">{t("story.seriesEyebrow")}</p>
            <h2 id="series-title" className="font-serif text-xl text-cream md:text-2xl">
              {t("story.seriesPartOf")}{" "}
              <Link href={`/serie/${seriesInfo.series.slug}`} className="text-rose underline-offset-4 hover:underline">
                {seriesInfo.series.title}
              </Link>{" "}
              <span className="whitespace-nowrap text-muted">
                {t("story.seriesPartCount", { part: seriesInfo.part, total: seriesInfo.total })}
              </span>
            </h2>
            <p className="text-sm text-muted">{t("story.seriesNote")}</p>
          </div>
          <nav aria-label={t("story.seriesNavAria")} className="flex flex-wrap items-stretch gap-3">
            {seriesInfo.previous && (
              <Link href={`/historia/${seriesInfo.previous.slug}`} className={`${buttonStyles.outline} min-w-0 justify-start text-left`}>
                <Icon name="arrow-left" className="size-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs text-muted">{t("story.previousPart", { part: seriesInfo.previous.part })}</span>
                  <span className="block truncate">{seriesInfo.previous.title}</span>
                </span>
              </Link>
            )}
            {seriesInfo.next && (
              <Link href={`/historia/${seriesInfo.next.slug}`} className={`${buttonStyles.outline} min-w-0 justify-end text-right sm:ml-auto`}>
                <span className="min-w-0">
                  <span className="block text-xs text-muted">{t("story.nextPart", { part: seriesInfo.next.part })}</span>
                  <span className="block truncate">{seriesInfo.next.title}</span>
                </span>
                <Icon name="arrow-right" className="size-4 shrink-0" />
              </Link>
            )}
            <Link href={`/serie/${seriesInfo.series.slug}`} className={`${buttonStyles.ghost} text-sm`}>
              {t("story.seeSeries")}
            </Link>
          </nav>
        </section>
      )}

      {cast.length > 0 && (
        <section className="space-y-4" aria-labelledby="cast-title">
          <h2 id="cast-title" className="font-serif text-2xl text-cream">
            {t("story.cast")}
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
                      {c.role === "protagonist" ? t("story.protagonist") : t("story.supportingCast")}
                      {c.kind === "couple" ? ` · ${t("story.coupleSuffix")}` : ""}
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
