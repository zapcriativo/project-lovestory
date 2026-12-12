import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getAmbientForAdmin, getImageEditModelsForAdmin, getListenImagesForAdmin, getAdminCategories, getAdminCharacters, getAdminSeries, getAdminStory, getFreeMonthWindows, getLanguages, getTags } from "@/lib/data";
import { isoToBrtInput } from "@/lib/datetime";
import { formatDuration } from "@/lib/format";
import { monthWindow } from "@/lib/schedule";
import { SAO_PAULO_TZ } from "@/lib/constants";
import { countWords, minutesForWords } from "@/lib/story-text";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { musicCostUsd } from "@/lib/ai/music";
import { voiceLabel } from "@/lib/ai/voices";
import { estimateRenarration, getVoiceCatalogForStory } from "@/lib/actions/voices";
import { estimateListenImages } from "@/lib/actions/listen";
import { estimateRegenerateListenImages } from "@/lib/actions/listen-regenerate";
import { estimateAmbient } from "@/lib/actions/ambient";
import { StoryCover } from "@/components/story-cover";
import { pickVoiceSamples } from "@/components/voice-samples";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";
import { StoryForm } from "../story-form";
import { CoverPanel } from "./cover-panel";
import { PublishPanel, type PublishState } from "./publish-panel";
import { FreeMonthPanel, type FreeWindowView, type OtherWindowView } from "./free-month-panel";
import { AlwaysFreePanel } from "./always-free-panel";
import { VoicesPanel } from "./voices-panel";
import { AmbientPanel } from "./ambient-panel";
import { MusicPanel } from "./music-panel";
import { ListenImagesPanel } from "./listen-images-panel";
import { DeleteStoryButton } from "./delete-story-button";
import { LanguagesPanel } from "./languages-panel";
import { TranslatePicker } from "./translate-picker";
import { TranslationMetaForms, type MetaLanguage } from "./translation-meta-forms";
import { buildLanguageRows } from "@/components/admin-translations";

export const metadata: Metadata = { title: "Editar história" };

const monthFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: SAO_PAULO_TZ, month: "long", year: "numeric" });
const dayFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: SAO_PAULO_TZ, day: "numeric", month: "short" });

function windowView(w: { id: string; starts_at: string; ends_at: string }, now: Date): FreeWindowView {
  const start = new Date(w.starts_at);
  const end = new Date(w.ends_at);
  // Fim é exclusivo: mostra o último instante incluído.
  const lastDay = new Date(end.getTime() - 60_000);
  return {
    id: w.id,
    monthLabel: monthFmt.format(start),
    rangeLabel: `${dayFmt.format(start)} – ${dayFmt.format(lastDay)}`.replace(/\./g, ""),
    state: end <= now ? "ended" : start <= now ? "current" : "upcoming",
  };
}

export default async function EditStoryPage({ params, searchParams }: PageProps<"/admin/historias/[id]">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();

  const [data, tags, characters, categories, allSeries, allWindows, voices, renarration, listenEstimate, regenEstimate, listenImages, editModels, ambient, ambientEstimate, allLanguages] = await Promise.all([
    getAdminStory(id),
    getTags(),
    getAdminCharacters(),
    getAdminCategories(),
    getAdminSeries(),
    getFreeMonthWindows(),
    getVoiceCatalogForStory(id),
    estimateRenarration(id),
    estimateListenImages(id),
    estimateRegenerateListenImages(id),
    getListenImagesForAdmin(id),
    getImageEditModelsForAdmin(),
    getAmbientForAdmin(id),
    estimateAmbient(id),
    getLanguages(),
  ]);
  if (!data) notFound();
  const { story, tagIds, categoryIds, seriesLink, cast, body, sample, sampleRatio, freeWindows, mediaUrls } = data;
  const narratorName = data.narratorCharacterId ? (characters.find((c) => c.id === data.narratorCharacterId)?.name ?? null) : null;

  const seriesRow = seriesLink ? allSeries.find((x) => x.id === seriesLink.series_id) : undefined;
  const storySeries = seriesLink && seriesRow ? { id: seriesRow.id, title: seriesRow.title, position: seriesLink.position } : null;

  const now = new Date();
  const hasText = Boolean(body.trim());
  const state: PublishState =
    story.status === "draft" ? "draft" : !story.publish_at ? "no_date" : new Date(story.publish_at) <= now ? "live" : "scheduled";
  const released = state === "live";

  const windows = freeWindows.map((w) => windowView(w, now));
  const others: OtherWindowView[] = allWindows
    .filter((w) => w.story_id !== story.id)
    .map((w) => ({
      ...windowView(w, now),
      storyId: w.story_id,
      title: (w.stories as unknown as { title: string } | null)?.title ?? "História",
    }))
    .filter((w) => w.state !== "ended")
    .reverse();
  const current = monthWindow(now);
  const currentMonth = isoToBrtInput(current.startsAt).slice(0, 7);

  const languageRows = buildLanguageRows(allLanguages, story.original_language, data.translations, { hasText, hasNarration: Boolean(story.narration_path) });
  const metaLanguages: MetaLanguage[] = languageRows
    .filter((r) => !r.original)
    .map((r) => {
      const t = data.translations.find((x) => x.language === r.code);
      return { code: r.code, name: r.name, hasRow: Boolean(t), values: { title: t?.title ?? "", tagline: t?.tagline ?? "", synopsis: t?.synopsis ?? "", coverAlt: t?.cover_alt ?? "" } };
    });

  const voiceSamples = pickVoiceSamples(body);
  // Mais recente, caso haja mais de um (assets vêm por created_at).
  const musicAsset = data.assets.filter((a) => a.kind === "music").at(-1);
  const musicSeconds = veniceModels.musicSeconds();
  const minutes = story.narration_seconds ? Math.round(story.narration_seconds / 60) : minutesForWords(story.word_count);

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
            <Icon name="arrow-left" className="size-4" /> Histórias
          </Link>
          <h1 className="font-serif text-3xl text-cream">{story.title}</h1>
        </div>
        <Link href={`/historia/${story.slug}`} className={buttonStyles.ghost}>
          {released ? "Ver no app" : "Prévia no app"} <Icon name="arrow-right" className="size-4" />
        </Link>
      </div>

      {sp.erro === "venice" && <FormMessage error="Configure VENICE_API_KEY no .env.local para gerar com IA." />}

      <div className="grid gap-6 lg:grid-cols-2">
        <PublishPanel
          storyId={story.id}
          status={story.status}
          publishAt={story.publish_at}
          state={state}
          checklist={{ text: hasText, cover: Boolean(story.cover_path), narration: Boolean(story.narration_path), cast: cast.length > 0 }}
          nowMs={now.getTime()}
        />
        <div className="space-y-6">
          <AlwaysFreePanel
            storyId={story.id}
            initial={story.always_free}
            published={story.status === "published"}
            freeMonthNow={windows.some((w) => w.state === "current")}
          />
          <FreeMonthPanel
            storyId={story.id}
            published={story.status === "published"}
            windows={windows}
            others={others}
            currentMonth={currentMonth}
            currentMonthLabel={monthFmt.format(new Date(current.startsAt))}
          />
        </div>
      </div>

      <section aria-labelledby="text-title" className="space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="text-title" className="font-serif text-2xl text-cream">
            Texto e mídia
          </h2>
          <Link href={`/admin/historias/${story.id}/texto`} className={buttonStyles.primary}>
            {hasText ? "Editar texto e mídia" : "Escrever o texto"}
          </Link>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-line/50 p-3">
            <dt className="text-xs text-muted">Tamanho</dt>
            <dd className="text-cream">
              {hasText ? `${story.word_count.toLocaleString("pt-BR")} palavras · ~${minutes} min` : "Sem texto ainda"}
              {story.target_minutes ? <span className="text-muted"> (alvo {story.target_minutes} min)</span> : null}
            </dd>
          </div>
          <div className="rounded-lg border border-line/50 p-3">
            <dt className="text-xs text-muted">Amostra grátis</dt>
            <dd className="text-cream">{hasText ? `${countWords(sample)} palavras (${Math.round(sampleRatio * 100)}%)` : "—"}</dd>
          </div>
          <div className="rounded-lg border border-line/50 p-3">
            <dt className="text-xs text-muted">Narração</dt>
            <dd className="text-cream">
              {story.narration_path ? (story.narration_seconds ? formatDuration(story.narration_seconds) : "Enviada") : "Nenhuma"}
              {story.narrator_voice && <span className="text-muted"> · narrador {voiceLabel(story.narrator_voice)?.split(" — ")[0] ?? story.narrator_voice}</span>}
            </dd>
          </div>
          <div className="rounded-lg border border-line/50 p-3">
            <dt className="text-xs text-muted">Mídias</dt>
            <dd className="text-cream">
              {data.assets.length ? `${data.assets.length} ${data.assets.length === 1 ? "arquivo" : "arquivos"}` : "Nenhuma"}
            </dd>
          </div>
        </dl>
        {story.narration_path && mediaUrls[story.narration_path] && (
          <audio controls preload="none" src={mediaUrls[story.narration_path]} className="w-full" aria-label="Ouvir narração atual" />
        )}
        <TranslatePicker storyId={story.id} mode="text" rows={languageRows} hasOriginalText={hasText} veniceEnabled={veniceEnabled()} />
      </section>

      <LanguagesPanel storyId={story.id} rows={languageRows} />

      <VoicesPanel
        storyId={story.id}
        load={voices}
        renarration={renarration.ok ? renarration : null}
        samples={voiceSamples}
        wordCount={story.word_count}
        hasNarration={Boolean(story.narration_path)}
        otherLanguages={<TranslatePicker storyId={story.id} mode="narration" rows={languageRows} hasOriginalText={hasText} veniceEnabled={veniceEnabled()} />}
      />

      <AmbientPanel
        storyId={story.id}
        ambient={ambient}
        estimate={ambientEstimate}
        veniceEnabled={veniceEnabled()}
      />

      <MusicPanel
        storyId={story.id}
        currentUrl={musicAsset ? (mediaUrls[musicAsset.path] ?? null) : null}
        estimatedCostUsd={musicCostUsd(musicSeconds, veniceModels.music())}
        seconds={musicSeconds}
        veniceEnabled={veniceEnabled()}
      />

      <ListenImagesPanel storyId={story.id} images={listenImages} editModels={editModels} estimate={listenEstimate} regenEstimate={regenEstimate} generated={data.assets.filter((a) => a.kind === "listen_image").length} veniceEnabled={veniceEnabled()} />

      <section aria-labelledby="details-title" className="space-y-5">
        <h2 id="details-title" className="font-serif text-2xl text-cream">
          Detalhes
        </h2>
        <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
          <StoryForm
            tags={tags}
            characters={characters.map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status }))}
            categories={categories.map((c) => ({ id: c.id, name: c.name, published: c.published }))}
            series={storySeries}
            values={{
              id: story.id,
              title: story.title,
              slug: story.slug,
              tagline: story.tagline ?? "",
              synopsis: story.synopsis,
              cover_alt: story.cover_alt ?? "",
              status: story.status,
              featured: story.featured,
              publish_at: isoToBrtInput(story.publish_at),
              target_minutes: story.target_minutes,
              era: data.era,
              audienceMinAge: data.audienceMinAge,
              tagIds,
              categoryIds,
              cast,
              anonymous:
                data.format === "anonymous"
                  ? {
                      signatureName: data.signature?.name ?? "",
                      signatureCity: data.signature?.city ?? "",
                      pointOfView: data.pointOfView,
                      narratorName,
                    }
                  : undefined,
            }}
          />
          <aside className="space-y-4">
            <StoryCover story={story} sizes="320px" className="ring-1 ring-line" />
            <CoverPanel storyId={story.id} initialBrief={story.cover_brief ?? ""} veniceEnabled={veniceEnabled()} currentStyle={story.cover_style} />
          </aside>
        </div>
        <TranslationMetaForms
          storyId={story.id}
          original={{ title: story.title, tagline: story.tagline ?? "", synopsis: story.synopsis, coverAlt: story.cover_alt ?? "" }}
          languages={metaLanguages}
        />
      </section>

      <DeleteStoryButton id={story.id} title={story.title} />
    </div>
  );
}
