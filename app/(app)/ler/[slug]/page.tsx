import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCatalog, getCurrentFreeStory, getProgress, getSeriesForStory, getStoryBySlug, getStoryReading, getViewer } from "@/lib/data";
import { parseStoryText } from "@/lib/story-text";
import { StoryBody } from "@/components/story-body";
import { ReaderProgress } from "@/components/reader-progress";
import { StoryAudio } from "@/components/story-audio";
import { audioResumeSeconds, durationLabel, freeKind, needsAudioNotice, storyMinutes } from "@/components/story-meta";
import { FreeBadge, IntensityFlames } from "@/components/story-badges";
import { Badge, buttonStyles, Icon } from "@/components/ui";
import { LoginButton } from "@/components/login-button";
import { getEnabledLanguages, getT } from "@/lib/i18n/server";
import { isLocaleCode } from "@/lib/i18n/config";
import { AudioLanguageMenu, AudioUnavailable, FallbackNotice } from "@/components/language-notices";
import { formatList, formatListParts } from "@/lib/i18n/format";
import { rich } from "@/lib/i18n/rich";

export async function generateMetadata({ params }: PageProps<"/ler/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const t = await getT();
  const data = await getStoryBySlug(slug, t.locale);
  return { title: data?.story.title ?? t("meta.readingFallback") };
}

// Leitor da história: texto inteiro com mídia e narração para quem tem acesso completo (Premium,
// sempre grátis, grátis do mês, admin) ou a amostra (~25%, sem mídia nem áudio) com a chamada para continuar.
// Quem decide o que chega é o banco (getStoryReading); a interface só escolhe como mostrar.
export default async function ReaderPage({ params, searchParams }: PageProps<"/ler/[slug]">) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const viewer = await getViewer();
  const lang = t.locale;
  // Sem texto no idioma do site, a história vem no original (`isFallback`).
  const data = await getStoryBySlug(slug, lang);
  if (!data) notFound();
  const { story, cast, access, tags, isFallback } = data;

  // `?audio=xx`: a pessoa escolheu ouvir em outro idioma (a narração de outro idioma toca com o texto atual, que tem os
  // mesmos parágrafos). Sem o parâmetro vale a narração do idioma do texto.
  const audioParam = typeof sp.audio === "string" && isLocaleCode(sp.audio) ? sp.audio : undefined;
  const [reading, progress, enabledLanguages] = await Promise.all([
    getStoryReading(story.id!, lang, audioParam),
    // Sem conta não há progresso salvo (o leitor também não grava nada: veja `ReaderProgress`).
    viewer ? getProgress(viewer.id, story.id!) : Promise.resolve(null),
    getEnabledLanguages(),
  ]);
  // Sem texto nem amostra (não lançada, sem 18+ confirmado): volta para a página da história.
  if (!reading) redirect(`/historia/${slug}`);
  const isSample = reading.mode === "sample";
  const [freeStory, alwaysFree] = isSample ? await Promise.all([getCurrentFreeStory(lang), getCatalog({ alwaysFree: true, lang })]) : [null, []];
  const otherFree = freeStory && freeStory.id !== story.id ? freeStory : null;
  const hasAlwaysFree = alwaysFree.some((s) => s.id !== story.id);
  // Só no fim da história inteira (a amostra tem outra chamada): a próxima parte da série, se houver.
  const nextPart = isSample ? null : ((await getSeriesForStory(story.id!, lang))?.next ?? null);

  const duration = durationLabel(story);
  const nativeName = new Map(enabledLanguages.map((l) => [l.code, l.native_name]));
  const named = (codes: string[]) => codes.flatMap((code) => (nativeName.has(code) ? [{ code, nativeName: nativeName.get(code)! }] : []));
  // Onde retomar a narração (mesmo idioma: segundos salvos; outro idioma: a mesma fração do texto).
  const audio = reading.mode === "full" ? reading : null;
  const audioStart = audioResumeSeconds(progress, audio?.audioLanguage ? { language: audio.audioLanguage, seconds: audio.narrationSeconds } : null);
  // Há texto, mas não há narração no idioma escolhido: nada de player, só o aviso (e, se existir, ouvir em outro idioma).
  const audioMissing =
    audio !== null &&
    needsAudioNotice({ hasNarration: Boolean(audio.audioLanguage), language: audio.language, originalLanguage: audio.originalLanguage, narrationLanguages: audio.narrationLanguages });
  const protagonists = cast.filter((c) => c.role === "protagonist");
  const leftMinutes = isSample ? Math.max(1, Math.round((storyMinutes(story) ?? 0) * (1 - reading.ratio))) : 0;
  const samplePct = isSample ? Math.round(reading.ratio * 100) : 0;
  const expired = Boolean(viewer?.subscription) && !viewer?.hasPremium;
  const loginGate = isSample && access.gate === "login";

  const modeLabel = isSample
    ? t("reader.modeSample")
    : access.reason === "always_free"
      ? t("reader.modeAlwaysFree")
      : access.reason === "free_month"
        ? t("reader.modeFreeMonth")
        : t("reader.modeFull");
  const protagonistNames = formatList(protagonists.map((c) => c.name), t.locale);

  return (
    <article className="mx-auto max-w-2xl pt-2">
      {isFallback && (
        <div className="mt-4">
          <FallbackNotice requested={lang} shown={reading.language} />
        </div>
      )}

      <ReaderProgress
        storyId={story.id!}
        initialPosition={progress?.position ?? 0}
        saveProgress={Boolean(viewer)}
        sampleRatio={isSample ? reading.ratio : undefined}
        header={
          <Link href={`/historia/${slug}`} className="group flex min-w-0 items-center gap-2" aria-label={t("reader.backTo", { title: story.title ?? "" })}>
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
              <Icon name="lock" className="size-3.5" /> {t("reader.sampleBadge", { pct: samplePct })}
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
            {t("reader.with")}{" "}
            {formatListParts(protagonists.map((c) => c.name), t.locale).map((part, i) =>
              part.type === "literal" ? (
                <span key={i}>{part.value}</span>
              ) : (
                <Link key={i} href={`/personagem/${protagonists[part.index].slug}`} className="text-cream underline-offset-2 hover:text-rose hover:underline">
                  {part.value}
                </Link>
              ),
            )}
          </p>
        )}
      </header>

      {reading.mode === "full" && (
        <div className="mb-10 space-y-3">
          {audioMissing && <AudioUnavailable slug={slug} listen={named(reading.narrationLanguages)} />}
          {reading.audioLanguage && reading.narrationLanguages.length > 1 && (
            <AudioLanguageMenu slug={slug} textLanguage={reading.language} current={reading.audioLanguage} languages={named(reading.narrationLanguages)} />
          )}
          {(reading.narrationUrl || reading.ambientUrl || reading.ambientTracks?.length || (reading.musicUrl && reading.mainScene)) && (
            <StoryAudio
              // Trocar o idioma do áudio é outra narração: o player recomeça limpo, com os tempos dela.
              key={reading.audioLanguage ?? "none"}
              storyId={story.id!}
              title={story.title!}
              narrationSrc={reading.narrationUrl}
              narrationSeconds={reading.narrationSeconds}
              audioLanguage={reading.audioLanguage}
              ambientSrc={reading.ambientUrl}
              ambientTracks={reading.ambientTracks}
              musicSrc={reading.musicUrl}
              mainScene={reading.mainScene}
              listen={reading.listen}
              subtitle={protagonists.length ? t("reader.withNames", { names: protagonistNames }) : null}
              startAt={audioStart}
              autoPlay={sp.ouvir === "1"}
              persist={Boolean(viewer)}
            />
          )}
        </div>
      )}

      {isSample && story.has_narration && (
        <p className="mb-8 flex items-start gap-2 rounded-xl border border-line/60 bg-plum/70 px-4 py-3 text-sm text-muted">
          <Icon name="headphones" className="mt-0.5 size-4 shrink-0" />
          {t("reader.sampleNarrationNote")}
        </p>
      )}

      <div className="relative">
        <div data-reader-body lang={reading.language} className="prose-reader font-serif text-[1.125rem] text-cream/95 md:text-[1.2rem]">
          <StoryBody t={t} blocks={parseStoryText(reading.body)} assets={reading.mode === "full" ? reading.assets : {}}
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
          <p className="text-xs font-semibold tracking-[0.25em] text-amber">{t("reader.endSampleEyebrow")}</p>
          <h2 id="continue-title" className="font-serif text-3xl text-cream">
            {loginGate ? t("reader.loginTitle") : t("reader.endSampleTitle")}
          </h2>
          <p className="mx-auto max-w-md text-muted">
            {loginGate ? (
              rich(t("reader.loginBody", { title: story.title ?? "" }), { em: (c) => <em className="text-cream">{c}</em> })
            ) : (
              <>
                {expired ? `${t("reader.endSampleExpired")} ` : ""}
                {rich(t(story.has_narration ? "reader.endSampleBodyNarrated" : "reader.endSampleBody", { minutes: leftMinutes, title: story.title ?? "" }), {
                  em: (c) => <em className="text-cream">{c}</em>,
                })}
              </>
            )}
          </p>
          <div className="flex flex-col items-center gap-3">
            {loginGate ? (
              <LoginButton next={`/ler/${slug}`} className={buttonStyles.primary}>
                {t("common.signInOrSignUp")} <Icon name="arrow-right" />
              </LoginButton>
            ) : (
              <Link href="/assinatura" className={buttonStyles.primary}>
                {expired ? t("common.reactivate") : t("common.subscribe")} <Icon name="arrow-right" />
              </Link>
            )}
            <p className="text-xs text-muted">{loginGate ? t("reader.loginNote") : t("reader.sameSpot")}</p>
          </div>
          {otherFree && (
            <div className="border-t border-line/60 pt-5">
              <p className="text-sm text-muted">{otherFree.has_narration ? t("reader.orFreeMonthNarrated") : t("reader.orFreeMonth")}</p>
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
              <p className="text-sm text-muted">{otherFree ? t("reader.alwaysFreeAlso") : t("reader.alwaysFreeOr")}</p>
              <Link
                href="/buscar?gratis=1"
                className="mt-2 inline-flex items-center gap-2 font-semibold text-lilac underline-offset-4 hover:underline"
              >
                <Icon name="unlock" className="size-5" /> {t("reader.seeFreeStories")}
              </Link>
            </div>
          )}
        </section>
      ) : (
        <nav className="mt-14 space-y-6 border-t border-line/60 pt-8 text-center" aria-label={t("reader.endNavAria")}>
          <p className="font-serif text-2xl text-rose" aria-hidden>
            ✦
          </p>
          <p className="font-serif text-xl text-cream">{t("reader.end")}</p>
          <div className="flex flex-wrap justify-center gap-3">
            {nextPart && (
              <Link href={`/historia/${nextPart.slug}`} className={buttonStyles.primary}>
                {t("reader.nextPart", { part: nextPart.part })} <Icon name="arrow-right" />
              </Link>
            )}
            {protagonists[0] && (
              <Link href={`/personagem/${protagonists[0].slug}`} className={buttonStyles.outline}>
                {t("reader.moreWith", { name: protagonists[0].name })}
              </Link>
            )}
            <Link href="/" className={nextPart ? buttonStyles.outline : buttonStyles.primary}>
              {t("reader.discoverMore")} <Icon name="arrow-right" />
            </Link>
          </div>
        </nav>
      )}
    </article>
  );
}
