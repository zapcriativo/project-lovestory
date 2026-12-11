import "server-only";
import { getImageEditModels, type ImageEditModel } from "@/lib/ai/edit-models";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lte,
  or,
  sql,
  type AnyColumn,
  type InferSelectModel,
  type InferSelectViewModel,
  type SQL,
} from "drizzle-orm";
import { SIGNED_URL_TTL_SECONDS, signStoryMediaFor } from "@/lib/story-media";
import { getSession, getSessionUserId, hasSessionCookie, userIdFromSession } from "@/lib/auth-session";
import { stripControlChars } from "@/lib/sanitize";
import { normalizeAgeRange, normalizeEra, parseAudienceMinAge, parseEras } from "@/lib/eras";
import { PATH_HEADER } from "@/lib/constants";
import { storyAccess, type StoryAccess } from "@/lib/access";
import { ACTS, type ActGroup } from "@/lib/ai/acts";
import { storage } from "@/lib/storage";
import { withViewer, type Tx } from "@/lib/db/client";
import {
  act_references,
  categories,
  category_catalog,
  category_translations,
  character_catalog,
  character_follows,
  character_members,
  character_translations,
  characters,
  generation_jobs,
  generation_steps,
  guided_acts,
  guided_lines,
  guided_music,
  guided_narrators,
  languages,
  library_entries,
  monthly_free_stories,
  profiles,
  reading_progress,
  series_catalog,
  series_stories,
  series_translations,
  stories,
  story_assets,
  story_catalog,
  story_categories,
  story_characters,
  story_contents,
  story_tags,
  story_translation_contents,
  story_translations,
  subscriptions,
  tag_translations,
  tags,
} from "@/lib/db/schema";
import { orderIntimateImages, sampleCut, storyParagraphs, type ReaderIntimateImage } from "@/lib/story-text";
import { resolveMainScene, type ReaderMainScene } from "@/lib/ai/intimate";
import { resolveAmbientTracks, type ReaderAmbientTrack } from "@/lib/ai/ambient";
import { buildListenReading, paragraphTiming, parseListenPlan, type ListenReading } from "@/lib/ai/listen";
import { layoutListenImages, type AdminListenImage } from "@/lib/ai/edit-image";

export type { ReaderIntimateImage };
import { characterIdsWithAnyStory, couplesOfMembers, storyIdsByCharacter } from "@/lib/character-stories";
import { locateInSeries, numberVisibleParts, shortSynopsis } from "@/lib/series";
import { signGuidedMediaFor } from "@/lib/guided-media";
import { guidedAccessFromDb, type GuidedAccess } from "@/lib/guided/access";
import { loadDefaultNarrator, loadGuidedNarrators, parseAudioParts, toCatalogAct, toCatalogLine } from "@/lib/guided/catalog";
import { actFits, actReadiness } from "@/lib/guided/session";
import {
  DEFAULT_GUIDED_OPTIONS,
  GUIDED_COUPLES,
  GUIDED_DURATIONS,
  GUIDED_FURNITURE,
  GUIDED_LEVELS,
  GUIDED_POOL_KINDS,
  GUIDED_RESTRICTIONS,
  GUIDED_STYLE_VERSION,
  GUIDED_TOYS,
  type GuidedLevel,
  type GuidedPoolKind,
} from "@/lib/guided/options";

export type StoryRow = InferSelectViewModel<typeof story_catalog>;
export type StoryAssetRow = InferSelectModel<typeof story_assets>;
export type FreeMonthRow = InferSelectModel<typeof monthly_free_stories>;
export type TagRow = InferSelectModel<typeof tags>;
export type SubscriptionRow = InferSelectModel<typeof subscriptions>;

export type CharacterRow = InferSelectModel<typeof characters>;

/**
 * Capas e fotos de personagem são públicas e saem pela rota do app (`app/media/[bucket]/[...path]/route.ts`),
 * porque o bucket S3 é privado. O caminho é sempre `<id>/<timestamp>.<ext>` e nunca é regravado (upsert falso),
 * então a URL de um arquivo nunca muda de conteúdo.
 */
const mediaPath = (bucket: "covers" | "character-avatars", path: string) => `/media/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;

export function coverUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return mediaPath("covers", path);
}

export function characterAvatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return mediaPath("character-avatars", path);
}

/**
 * Uma transação com a identidade da sessão atual (RLS do banco). Use nas leituras das telas: agrupe tudo
 * que a tela precisa num único callback. Não chame `getViewer()`/outra `withSessionDb` de dentro do callback.
 */
export async function withSessionDb<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withViewer(await getSessionUserId(), fn);
}

// --- Idiomas ---------------------------------------------------------------------------------
//
// Modelo aditivo: `stories`/`story_contents` são o idioma ORIGINAL (`original_language`); as traduções vivem em
// `story_translations` (metadados, legíveis por quem enxerga a história) e `story_translation_contents` (corpo, só com
// acesso completo). Uma história é VISÍVEL no idioma L se o original é L OU existe tradução em L com texto pronto
// (`text_ready`). Todas as consultas abaixo recebem `lang` (opcional): sem `lang`, nada é filtrado e tudo vem no original.
// Campo traduzido vazio cai no original; título, sinopse etc. vêm da tradução quando existe.

export type LanguageRow = InferSelectModel<typeof languages>;

async function loadLanguages(tx: Tx, enabledOnly = false): Promise<LanguageRow[]> {
  return tx
    .select()
    .from(languages)
    .where(enabledOnly ? eq(languages.enabled, true) : undefined)
    .orderBy(asc(languages.sort_order), asc(languages.code));
}

const languagesOnce = cache(async (enabledOnly: boolean) => withViewer(await getSessionUserId(), (tx) => loadLanguages(tx, enabledOnly)));

/**
 * Idiomas cadastrados (visitante também lê), por `sort_order` e código. `enabledOnly: true` = só os ativos (seletor da
 * leitora); sem a opção, todos (tela de Configurações do admin). Cacheado por request.
 */
export async function getLanguages({ enabledOnly = false }: { enabledOnly?: boolean } = {}): Promise<LanguageRow[]> {
  return languagesOnce(enabledOnly);
}

const nonBlank = (v: string | null | undefined): string | null => (v && v.trim() ? v : null);

/** Idiomas em ordem de `sort_order` (códigos desconhecidos por último, em ordem alfabética), sem repetidos. */
function sortLanguageCodes(codes: Iterable<string>, order: ReadonlyMap<string, number>): string[] {
  return [...new Set(codes)].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b));
}

/** Condição SQL: a história (linha de story_catalog) tem texto no idioma `lang` (original nele ou tradução pronta). Sem `lang`: sem filtro. */
function inLanguage(lang: string | undefined): SQL | undefined {
  return lang ? sql`(${story_catalog.original_language} = ${lang} or ${lang} = any(${story_catalog.translated_languages}))` : undefined;
}

/** O que cada item de história traz sobre idiomas (junto dos campos de StoryRow já traduzidos). */
export type StoryLanguageInfo = {
  /** Idioma em que `title`/`tagline`/`synopsis`/`cover_alt`/`word_count`/`has_narration`/`narration_seconds` estão: o pedido, se há texto nele; senão o original. */
  language: string;
  /** Idiomas ATIVOS com texto pronto (o original + traduções prontas), na ordem de `languages.sort_order`. */
  languages: string[];
  /** Idiomas ATIVOS com narração, na mesma ordem. */
  narration_languages: string[];
  /** Há narração no idioma PEDIDO (`lang`; sem `lang`, no original). Em fallback ao original é falso mesmo que o original tenha áudio. */
  audio_available: boolean;
};

type LocalizableStory = Pick<
  StoryRow,
  "id" | "title" | "tagline" | "synopsis" | "cover_alt" | "has_narration" | "narration_seconds" | "word_count" | "original_language" | "translated_languages"
>;

type StoryTranslationMeta = Pick<
  InferSelectModel<typeof story_translations>,
  "story_id" | "language" | "title" | "tagline" | "synopsis" | "cover_alt" | "word_count" | "narration_path" | "narration_seconds"
>;

/** Metadados de todas as traduções (de qualquer idioma) das histórias dadas, por história. O RLS esconde o que a pessoa não pode ver. */
async function loadStoryTranslations(tx: Tx, storyIds: string[]) {
  const map = new Map<string, StoryTranslationMeta[]>();
  if (!storyIds.length) return map;
  const rows = await tx
    .select({
      story_id: story_translations.story_id,
      language: story_translations.language,
      title: story_translations.title,
      tagline: story_translations.tagline,
      synopsis: story_translations.synopsis,
      cover_alt: story_translations.cover_alt,
      word_count: story_translations.word_count,
      narration_path: story_translations.narration_path,
      narration_seconds: story_translations.narration_seconds,
    })
    .from(story_translations)
    .where(and(inArray(story_translations.story_id, storyIds), eq(story_translations.text_ready, true)));
  for (const r of rows) map.set(r.story_id, [...(map.get(r.story_id) ?? []), r]);
  return map;
}

/**
 * Aplica o idioma às histórias: textos da tradução (se há texto pronto em `lang`; senão o original), `has_narration` e
 * `narration_seconds` relativos ao idioma mostrado, `languages[]`, `narration_languages[]` e `audio_available`.
 * Não filtra (quem filtra é `inLanguage` na consulta); história sem texto em `lang` cai no original (`language` mostra qual).
 */
async function localizeStories<T extends LocalizableStory>(tx: Tx, rows: T[], lang?: string): Promise<(T & StoryLanguageInfo)[]> {
  if (!rows.length) return [];
  const all = await loadLanguages(tx);
  const order = new Map(all.map((l) => [l.code, l.sort_order]));
  const enabled = new Set(all.filter((l) => l.enabled).map((l) => l.code));
  const byStory = await loadStoryTranslations(tx, rows.map((r) => r.id));
  return rows.map((row) => {
    const original = row.original_language;
    const translations = (byStory.get(row.id) ?? []).filter((t) => row.translated_languages.includes(t.language));
    const byLang = new Map(translations.map((t) => [t.language, t]));
    const wanted = lang ?? original;
    const shown = wanted === original || !byLang.has(wanted) ? original : wanted;
    const t = shown === original ? undefined : byLang.get(shown);

    const narrated = new Set<string>(row.has_narration ? [original] : []);
    for (const tr of translations) if (tr.narration_path) narrated.add(tr.language);

    const patch = t
      ? {
          title: nonBlank(t.title) ?? row.title,
          tagline: nonBlank(t.tagline) ?? row.tagline,
          synopsis: nonBlank(t.synopsis) ?? row.synopsis,
          cover_alt: nonBlank(t.cover_alt) ?? row.cover_alt,
          word_count: t.word_count,
          has_narration: Boolean(t.narration_path),
          narration_seconds: t.narration_path ? t.narration_seconds : null,
        }
      : {};
    return {
      ...row,
      ...patch,
      language: shown,
      languages: sortLanguageCodes([original, ...row.translated_languages].filter((c) => enabled.has(c)), order),
      narration_languages: sortLanguageCodes([...narrated].filter((c) => enabled.has(c)), order),
      audio_available: narrated.has(wanted),
    } as T & StoryLanguageInfo;
  });
}

/** Idioma de texto que vale para a história: o pedido se for o original ou tiver tradução pronta (metadados, sem o corpo); senão o original. null = história invisível. */
async function effectiveTextLanguage(tx: Tx, storyId: string, lang?: string): Promise<{ original: string; language: string } | null> {
  const [story] = await tx.select({ original: stories.original_language }).from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) return null;
  if (!lang || lang === story.original) return { original: story.original, language: story.original };
  const [t] = await tx
    .select({ language: story_translations.language })
    .from(story_translations)
    .where(and(eq(story_translations.story_id, storyId), eq(story_translations.language, lang), eq(story_translations.text_ready, true)))
    .limit(1);
  return { original: story.original, language: t ? lang : story.original };
}

/**
 * Quem está lendo, com tudo que a interface precisa para decidir cadeados. Cacheado por request.
 * **`null` = visitante** (sem login; o site é aberto): leitura como conta grátis, sem progresso, biblioteca, seguir, conta,
 * assinatura ou Prazer Guiado. Telas e actions pessoais usam `requireViewer()`; as de leitura aceitam `null`.
 */
export const getViewer = cache(async () => {
  const session = await getSession();
  const userId = userIdFromSession(session);
  if (!userId) return null;

  // Perfil + assinatura + has_premium() na mesma transação (uma ida ao banco).
  const loaded = await withViewer(userId, async (tx) => {
    // Uma conexão atende uma consulta por vez: sempre em sequência dentro da mesma transação.
    const [profile] = await tx.select().from(profiles).where(eq(profiles.id, userId)).limit(1);
    const [subscription] = await tx.select().from(subscriptions).where(eq(subscriptions.user_id, userId)).limit(1);
    // premium_source(): 'subscription' (assinatura valendo), 'grant' (concedido pelo admin) ou null; o mesmo que has_premium().
    const premium = await tx.execute<{ source: PremiumSource }>(sql`select public.premium_source() as source`);
    const premiumSource = premium.rows[0]?.source ?? null;
    return { profile, subscription: subscription ?? null, premiumSource, hasPremium: premiumSource !== null };
  });
  const { profile, subscription, hasPremium, premiumSource } = loaded;
  if (!profile) return null;

  return {
    id: userId,
    email: session?.user.email ?? "",
    profile,
    subscription,
    hasPremium,
    /** De onde vem o Premium: "subscription" (gerenciar cobrança), "grant" (concedido pelo admin; sem preço/cancelar) ou null. */
    premiumSource,
    isAdult: Boolean(profile.adult_confirmed_at) && ["self_declared", "verified"].includes(profile.age_verification_status),
    isAdmin: profile.role === "admin",
  };
});

/** Origem do Premium da conta (public.premium_source()). Assinatura tem prioridade quando há as duas. */
export type PremiumSource = "subscription" | "grant" | null;

export type Viewer = NonNullable<Awaited<ReturnType<typeof getViewer>>>;

/**
 * Telas/ações pessoais (conta, assinatura, biblioteca, leituras, admin). Visitante vai para a home com o pop-up de login
 * aberto: `/?entrar=1&next=<caminho pedido>` (o caminho vem do cabeçalho que o proxy põe em toda requisição).
 */
export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) {
    const requestHeaders = await headers();
    // Há token mas não há perfil/usuário (sessão órfã, ex.: conta apagada ou db:reset): o proxy acharia que
    // há sessão. /auth/sair limpa os cookies e volta para a home (com o pop-up) uma vez só.
    if ((await getSessionUserId()) || hasSessionCookie(requestHeaders)) redirect("/auth/sair");
    redirect(loginUrl(requestHeaders.get(PATH_HEADER)));
  }
  return viewer;
}

/** `/?entrar=1&next=<caminho>`: home com o pop-up de login aberto. `next` só entra se for caminho interno seguro e não for a própria home. */
export function loginUrl(next?: string | null): string {
  const safe = next && next.startsWith("/") && !next.startsWith("//") && !/[\\\u0000-\u001f]/.test(next) && next !== "/" ? next : null;
  return safe ? `/?entrar=1&next=${encodeURIComponent(safe)}` : "/?entrar=1";
}

export async function requireAdmin(): Promise<Viewer> {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect("/");
  return viewer;
}

/**
 * Acesso desta pessoa a uma história (espelho de public.story_access; quem decide é o banco).
 * Use para escolher a tela: completo / amostra / sempre grátis / grátis do mês / indisponível.
 */
export function accessFor(
  viewer: Viewer | null,
  story: Pick<StoryRow, "status" | "publish_at" | "free_since" | "free_until" | "always_free">,
  now: Date = new Date(),
): StoryAccess {
  return storyAccess(
    {
      signedIn: Boolean(viewer),
      isAdult: viewer?.isAdult,
      isAdmin: viewer?.isAdmin,
      hasPremium: viewer?.hasPremium ?? false,
      status: story.status,
      publishAt: story.publish_at,
      freeWindow: story.free_since && story.free_until ? { startsAt: story.free_since, endsAt: story.free_until } : null,
      alwaysFree: story.always_free,
    },
    now,
  );
}

/** Nomes traduzidos das tags no idioma `lang` (só os não vazios), por id da tag. */
async function tagNamesIn(tx: Tx, lang: string | undefined, tagIds?: string[]) {
  const map = new Map<string, string>();
  if (!lang || (tagIds && !tagIds.length)) return map;
  const rows = await tx
    .select({ tag_id: tag_translations.tag_id, name: tag_translations.name })
    .from(tag_translations)
    .where(and(eq(tag_translations.language, lang), tagIds ? inArray(tag_translations.tag_id, tagIds) : undefined));
  for (const r of rows) if (nonBlank(r.name)) map.set(r.tag_id, r.name);
  return map;
}

async function loadTags(tx: Tx, lang?: string) {
  const rows = await tx.select().from(tags).orderBy(asc(tags.sort_order));
  const names = await tagNamesIn(tx, lang);
  return rows.map((t) => (names.has(t.id) ? { ...t, name: names.get(t.id)! } : t));
}

/** Tags (com o nome no idioma `lang` quando há tradução). Servem também ao visitante (site aberto). */
export const getTags = cache(async (lang?: string) => withSessionDb((tx) => loadTags(tx, lang)));

type TagLite = Pick<TagRow, "slug" | "name" | "kind">;

/** Tags de cada história (substitui o embed `story_tags(tags(...))` do PostgREST). */
async function tagsByStory(tx: Tx, storyIds: string[], lang?: string) {
  const map = new Map<string, TagLite[]>();
  if (!storyIds.length) return map;
  const rows = await tx
    .select({ story_id: story_tags.story_id, tag_id: tags.id, slug: tags.slug, name: tags.name, kind: tags.kind })
    .from(story_tags)
    .innerJoin(tags, eq(tags.id, story_tags.tag_id))
    .where(inArray(story_tags.story_id, storyIds))
    .orderBy(asc(tags.sort_order), asc(tags.slug));
  const names = await tagNamesIn(tx, lang, [...new Set(rows.map((r) => r.tag_id))]);
  for (const { story_id, tag_id, ...tag } of rows) map.set(story_id, [...(map.get(story_id) ?? []), { ...tag, name: names.get(tag_id) ?? tag.name }]);
  return map;
}

// --- Personagens ----------------------------------------------------------------------

/** Resumo para os círculos (filtro, elenco, listas). `origins` vem do país da personagem ou, no casal, dos membros. */
export type CharacterSummary = {
  id: string;
  slug: string;
  name: string;
  kind: "individual" | "couple";
  /** Códigos ISO-2 (BR, US...). Use countryLabel/countryFlag de lib/format.ts. */
  origins: string[];
  avatar_path: string | null;
  avatar_alt: string | null;
  /** Histórias lançadas ligadas a ela (inclui as do casal de que faz parte). */
  published_stories: number;
};

export type StoryCastMember = CharacterSummary & { role: "protagonist" | "supporting" };

type CharacterCatalogRow = InferSelectViewModel<typeof character_catalog>;

const summaryColumns = {
  id: character_catalog.id,
  slug: character_catalog.slug,
  name: character_catalog.name,
  kind: character_catalog.kind,
  origins: character_catalog.origins,
  avatar_path: character_catalog.avatar_path,
  avatar_alt: character_catalog.avatar_alt,
  published_stories: character_catalog.published_stories,
  sort_order: character_catalog.sort_order,
  latest_publish_at: character_catalog.latest_publish_at,
};
type SummaryRow = Pick<CharacterCatalogRow, keyof typeof summaryColumns>;

function toSummary(row: SummaryRow): CharacterSummary {
  return {
    id: row.id,
    slug: row.slug!,
    name: row.name!,
    kind: row.kind!,
    origins: row.origins ?? [],
    avatar_path: row.avatar_path ?? null,
    avatar_alt: row.avatar_alt ?? null,
    published_stories: row.published_stories ?? 0,
  };
}

/** Ordem dos círculos: sort_order e, no empate, o lançamento mais recente primeiro. */
function sortCircles<T extends { sort_order: number | null; latest_publish_at: string | null }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      (a.sort_order ?? 0) - (b.sort_order ?? 0) || (b.latest_publish_at ?? "").localeCompare(a.latest_publish_at ?? ""),
  );
}

/** Contagens de histórias lançadas por personagem NO idioma `lang` (public.character_story_counts); null sem `lang` (vale a view). */
async function characterCountsIn(tx: Tx, lang: string | undefined) {
  if (!lang) return null;
  const { rows } = await tx.execute<{ character_id: string; published_stories: number | null; protagonist_stories: number | null }>(
    sql`select character_id, published_stories, protagonist_stories from public.character_story_counts(${lang})`,
  );
  return new Map(rows.map((r) => [r.character_id, { published: Number(r.published_stories ?? 0), protagonist: Number(r.protagonist_stories ?? 0) }]));
}

/** Nome e texto alternativo do avatar no idioma `lang` (só os campos preenchidos na tradução); sem tradução, o original. */
async function localizeSummaryRows<T extends { id: string; name: string | null; avatar_alt: string | null }>(tx: Tx, rows: T[], lang?: string): Promise<T[]> {
  if (!lang || !rows.length) return rows;
  const found = await tx
    .select({ character_id: character_translations.character_id, name: character_translations.name, avatar_alt: character_translations.avatar_alt })
    .from(character_translations)
    .where(and(eq(character_translations.language, lang), inArray(character_translations.character_id, rows.map((r) => r.id))));
  const byId = new Map(found.map((t) => [t.character_id, t]));
  return rows.map((r) => {
    const t = byId.get(r.id);
    return t ? { ...r, name: nonBlank(t.name) ?? r.name, avatar_alt: nonBlank(t.avatar_alt) ?? r.avatar_alt } : r;
  });
}

/**
 * Resumos visíveis (publicadas com ao menos uma história lançada) entre os ids dados, já ordenados como os círculos.
 * Com `lang`: "lançada" passa a significar "lançada e com texto neste idioma" e `published_stories` conta só essas.
 */
async function visibleSummaries(tx: Tx, ids: string[], lang?: string) {
  if (!ids.length) return [];
  const counts = await characterCountsIn(tx, lang);
  const rows = await tx
    .select(summaryColumns)
    .from(character_catalog)
    .where(and(inArray(character_catalog.id, ids), eq(character_catalog.status, "published"), counts ? undefined : gt(character_catalog.published_stories, 0)));
  const list = counts
    ? rows.filter((r) => (counts.get(r.id)?.published ?? 0) > 0).map((r) => ({ ...r, published_stories: counts.get(r.id)!.published }))
    : rows;
  return localizeSummaryRows(tx, sortCircles(list), lang);
}

/**
 * Ids das histórias LANÇADAS (publicadas, publish_at <= agora, com texto no idioma `lang`) que têm a tag `slug`.
 * Tag inexistente = conjunto vazio. O RLS vale (a leitora só enxerga o que já é visível).
 */
async function releasedStoryIdsWithTag(tx: Tx, slug: string, lang?: string): Promise<Set<string>> {
  const links = await tx
    .select({ story_id: story_tags.story_id })
    .from(story_tags)
    .innerJoin(tags, eq(tags.id, story_tags.tag_id))
    .where(eq(tags.slug, slug));
  const ids = [...new Set(links.map((l) => l.story_id))];
  if (!ids.length) return new Set();
  const released = await tx
    .select({ id: story_catalog.id })
    .from(story_catalog)
    .where(and(inArray(story_catalog.id, ids), eq(story_catalog.status, "published"), lte(story_catalog.publish_at, new Date().toISOString()), inLanguage(lang)));
  return new Set(released.map((r) => r.id));
}

/** Ids das histórias LANÇADAS (no idioma) que NÃO são conto anônimo (`format = 'story'`): o vínculo que vale para a fila de personagens. */
async function releasedNormalStoryIds(tx: Tx, lang?: string): Promise<Set<string>> {
  const rows = await tx
    .select({ id: story_catalog.id })
    .from(story_catalog)
    .where(and(eq(story_catalog.status, "published"), lte(story_catalog.publish_at, new Date().toISOString()), eq(story_catalog.format, "story"), inLanguage(lang)));
  return new Set(rows.map((r) => r.id));
}

async function loadCharacters(
  tx: Tx,
  { origin, protagonistsOnly = false, lang, tag, excludeAnonymousOnly = false }: { origin?: string; protagonistsOnly?: boolean; lang?: string; tag?: string; excludeAnonymousOnly?: boolean },
) {
  const counts = await characterCountsIn(tx, lang);
  const conditions: (SQL | undefined)[] = [eq(character_catalog.status, "published"), counts ? undefined : gt(character_catalog.published_stories, 0)];
  if (protagonistsOnly && !counts) conditions.push(gt(character_catalog.protagonist_stories, 0));
  if (origin) conditions.push(arrayContains(character_catalog.origins, [origin.toUpperCase()]));
  const rows = await tx.select(summaryColumns).from(character_catalog).where(and(...conditions));
  const list = counts
    ? rows
        .filter((r) => {
          const c = counts.get(r.id);
          return (c?.published ?? 0) > 0 && (!protagonistsOnly || (c?.protagonist ?? 0) > 0);
        })
        .map((r) => ({ ...r, published_stories: counts.get(r.id)!.published }))
    : rows;
  let result = list;
  if (tag !== undefined) {
    // Fila por representação: só quem tem ao menos uma história lançada (no idioma) com a tag. Mesma regra de herança do
    // catálogo (individual herda as histórias dos casais; casal só as dele). E com origin/protagonistsOnly.
    const slug = stripControlChars(tag).trim().toLowerCase();
    const tagged = slug ? await releasedStoryIdsWithTag(tx, slug, lang) : new Set<string>();
    const byCharacter = tagged.size ? await storyIdsByCharacter(tx, result.map((r) => r.id!)) : new Map<string, Set<string>>();
    const keep = characterIdsWithAnyStory(byCharacter, tagged);
    result = result.filter((r) => keep.has(r.id!));
  }
  if (excludeAnonymousOnly) {
    // Só conto anônimo não conta como vínculo: fica quem tem ao menos uma história lançada normal (casal/herança como no catálogo). E com os demais filtros.
    const normal = await releasedNormalStoryIds(tx, lang);
    const byCharacter = normal.size ? await storyIdsByCharacter(tx, result.map((r) => r.id!)) : new Map<string, Set<string>>();
    const keep = characterIdsWithAnyStory(byCharacter, normal);
    result = result.filter((r) => keep.has(r.id!));
  }
  return (await localizeSummaryRows(tx, sortCircles(result), lang)).map(toSummary);
}

/**
 * Personagens que as leitoras veem: publicadas e com ao menos uma história lançada.
 * `protagonistsOnly` (círculos do /descobrir): só quem é protagonista em ao menos uma
 * história lançada (coluna protagonist_stories da view, que filtra a visibilidade
 * explicitamente, então admin não vê protagonistas de rascunho/agendada).
 * `tag` (slug de tag, ex. "lesbico"; fila por representação): só personagens com ao menos uma história LANÇADA com essa tag
 * (no idioma `lang`, se dado), herdando como no catálogo (individual vale pelas histórias dos casais dela; casal, só pelas
 * dele). E com `origin`/`protagonistsOnly`. Tag inexistente = lista vazia. Sem `tag`, nada muda.
 * `excludeAnonymousOnly` (filas do Descobrir e /buscar; padrão false): tira quem só aparece em contos anônimos (`format = 'anonymous'`).
 */
export async function getCharacters(opts: { origin?: string; protagonistsOnly?: boolean; lang?: string; tag?: string; excludeAnonymousOnly?: boolean } = {}): Promise<CharacterSummary[]> {
  return withSessionDb((tx) => loadCharacters(tx, opts));
}

/**
 * Origens das personagens visíveis, com quantas personagens (círculos) há em cada uma. Mais comuns primeiro.
 * Com `protagonistsOnly` (/descobrir) conta só os mesmos círculos de getCharacters({ protagonistsOnly: true }).
 */
export async function getOrigins({ protagonistsOnly = false, lang }: { protagonistsOnly?: boolean; lang?: string } = {}): Promise<
  { code: string; count: number }[]
> {
  const characters = await getCharacters({ protagonistsOnly, lang });
  const counts = new Map<string, number>();
  for (const c of characters) for (const code of c.origins) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

// --- Catálogo -------------------------------------------------------------------------

export type CatalogFilters = {
  q?: string;
  tags?: string[];
  /** Só a grátis do mês vigente (janela; não inclui as sempre grátis). */
  freeNow?: boolean;
  /** Só as sempre grátis. */
  alwaysFree?: boolean;
  /** Slug de uma personagem (/descobrir). Individual inclui as histórias dos casais dela; casal, só as dele. */
  character?: string;
  /** Slugs de personagens (/buscar): basta uma delas (OU). */
  characters?: string[];
  /** ISO-2: histórias com alguma personagem dessa origem. */
  origin?: string;
  /** Slugs de categorias (/buscar, /categoria): basta uma delas (OU dentro do grupo); E com os demais filtros. */
  categories?: string[];
  /**
   * Slugs de séries (/buscar; URL `series`, ver `parseSeriesParam` em lib/series.ts): basta uma delas (OU dentro do grupo); E com
   * os demais filtros. Só séries publicadas; "Parte X de N" não muda (o filtro só restringe quais histórias aparecem).
   */
  series?: string[];
  /**
   * Idade média das personagens (`story_catalog.avg_age`: média inteira das idades das personagens individuais do elenco, casal
   * pelos membros, idades nulas ignoradas): "entre `ageMin` e `ageMax` anos", limites 18–99, inclusivos. Com qualquer um dos
   * dois ativo, história sem nenhuma idade conhecida fica de fora. Valores fora de 18–99 ou não inteiros são ignorados; min > max troca os dois.
   * Na URL: `idade_min` / `idade_max` (ver `parsePeriodFilters` em lib/eras.ts).
   */
  ageMin?: number;
  ageMax?: number;
  /** Público-alvo da história (`stories.audience_min_age`): igualdade com 30, 40 ou 50 ("voltada para quem tem X+"). Outro valor é ignorado. URL: `publico`. */
  audience?: number;
  /** Épocas (códigos de lib/eras.ts): basta uma (OU dentro do grupo); E com os demais filtros. Código desconhecido é ignorado. URL: `epocas` (vírgulas). */
  eras?: string[];
  /**
   * Idioma (código de `languages`): só histórias com texto nele (original nele ou tradução pronta); título, sinopse,
   * tags e elenco vêm no idioma; a busca (`q`) olha o texto do idioma, sem acento. Sem `lang`: tudo, no original.
   */
  lang?: string;
};

/** Personagens do elenco de cada história (só as visíveis; com `lang`, nomes traduzidos), protagonistas primeiro. */
async function castByStory(tx: Tx, storyIds: string[], lang?: string) {
  const result = new Map<string, StoryCastMember[]>();
  if (!storyIds.length) return result;
  const links = await tx
    .select({ story_id: story_characters.story_id, character_id: story_characters.character_id, role: story_characters.role })
    .from(story_characters)
    .where(inArray(story_characters.story_id, storyIds));
  const charIds = [...new Set(links.map((l) => l.character_id))];
  const rows = await visibleSummaries(tx, charIds, lang);
  const visible = new Map(rows.map((r, i) => [r.id, { row: r, i }]));
  for (const l of links) {
    const hit = visible.get(l.character_id);
    if (!hit) continue;
    const list = result.get(l.story_id) ?? [];
    list.push({ ...toSummary(hit.row), role: l.role });
    result.set(l.story_id, list);
  }
  for (const [id, list] of result) {
    const order = (c: StoryCastMember) => (visible.get(c.id)?.i ?? 0) + (c.role === "protagonist" ? 0 : 10_000);
    result.set(id, list.sort((a, b) => order(a) - order(b)));
  }
  return result;
}

/** Ids das histórias que passam nos filtros de personagem/origem (null = sem filtro). */
async function storyIdsForCharacterFilters(tx: Tx, filters: CatalogFilters) {
  const slugs = [...new Set([...(filters.character ? [filters.character] : []), ...(filters.characters ?? [])])];
  let byCharacter: Set<string> | null = null;
  let byOrigin: Set<string> | null = null;

  if (slugs.length) {
    const chars = await tx.select({ id: characters.id }).from(characters).where(inArray(characters.slug, slugs));
    const map = await storyIdsByCharacter(tx, chars.map((c) => c.id));
    byCharacter = new Set([...map.values()].flatMap((set) => [...set]));
  }
  if (filters.origin) {
    // Casal herda a origem dos membros, então os vínculos diretos de cada personagem dessa origem bastam.
    const chars = await tx
      .select({ id: character_catalog.id })
      .from(character_catalog)
      .where(and(eq(character_catalog.status, "published"), arrayContains(character_catalog.origins, [filters.origin.toUpperCase()])));
    const ids = chars.map((c) => c.id);
    const links = ids.length
      ? await tx.select({ story_id: story_characters.story_id }).from(story_characters).where(inArray(story_characters.character_id, ids))
      : [];
    byOrigin = new Set(links.map((l) => l.story_id));
  }
  if (byCharacter && byOrigin) return new Set([...byCharacter].filter((id) => byOrigin.has(id)));
  return byCharacter ?? byOrigin;
}

/** Ids das histórias em alguma das categorias dadas (slugs); null = sem filtro. O RLS esconde categoria não publicada e história não lançada. */
async function storyIdsForCategories(tx: Tx, slugs: string[] | undefined) {
  const wanted = [...new Set((slugs ?? []).filter(Boolean))];
  if (!wanted.length) return null;
  const links = await tx
    .select({ story_id: story_categories.story_id })
    .from(story_categories)
    .innerJoin(categories, eq(categories.id, story_categories.category_id))
    .where(inArray(categories.slug, wanted));
  return new Set(links.map((l) => l.story_id));
}

/** Ids das histórias nas séries PUBLICADAS dadas (slugs); null = sem filtro. A restrição a lançadas/idioma vem do catálogo. */
async function storyIdsForSeries(tx: Tx, slugs: string[] | undefined) {
  const wanted = [...new Set((slugs ?? []).filter(Boolean))];
  if (!wanted.length) return null;
  const links = await tx
    .select({ story_id: series_stories.story_id })
    .from(series_stories)
    .innerJoin(series_catalog, eq(series_catalog.id, series_stories.series_id))
    .where(and(inArray(series_catalog.slug, wanted), eq(series_catalog.published, true)));
  return new Set(links.map((l) => l.story_id));
}

/** Interseção de dois filtros de ids; null = "sem filtro" (não restringe). */
function intersectIds(a: Set<string> | null, b: Set<string> | null) {
  if (a && b) return new Set([...a].filter((id) => b.has(id)));
  return a ?? b;
}

async function loadCatalog(tx: Tx, viewer: Viewer | null, filters: CatalogFilters, only?: { storyIds: string[] }) {
  const conditions: (SQL | undefined)[] = [eq(story_catalog.status, "published"), lte(story_catalog.publish_at, new Date().toISOString())];
  if (filters.freeNow) conditions.push(eq(story_catalog.is_free_now, true));
  if (filters.alwaysFree) conditions.push(eq(story_catalog.always_free, true));
  conditions.push(inLanguage(filters.lang));
  // Idade média, público-alvo e época (valores inválidos são ignorados, nunca viram erro nem filtro vazio).
  const { ageMin, ageMax } = normalizeAgeRange(filters.ageMin, filters.ageMax);
  if (ageMin !== undefined) conditions.push(gte(story_catalog.avg_age, ageMin));
  if (ageMax !== undefined) conditions.push(lte(story_catalog.avg_age, ageMax));
  const audience = parseAudienceMinAge(filters.audience);
  if (audience) conditions.push(eq(story_catalog.audience_min_age, audience));
  const eras = parseEras(filters.eras);
  if (eras.length) conditions.push(inArray(story_catalog.era, eras));
  if (filters.q) {
    const term = stripControlChars(filters.q).replace(/[%_,()\\]/g, " ").trim();
    if (term) {
      const pattern = `%${term}%`;
      // Sem acento nem caixa: "coracao" acha "coração". Original: colunas da história; tradução: as do idioma (campo vazio = o original).
      const like = (col: SQL | AnyColumn) => sql`extensions.unaccent(${col}) ilike extensions.unaccent(${pattern})`;
      const original = or(like(story_catalog.title), like(story_catalog.synopsis), like(story_catalog.tagline));
      conditions.push(
        filters.lang
          ? sql`(case when ${story_catalog.original_language} = ${filters.lang} then ${original} else exists (
              select 1 from public.story_translations t
              where t.story_id = ${story_catalog.id} and t.language = ${filters.lang} and t.text_ready
                and (${like(sql`coalesce(nullif(btrim(t.title), ''), ${story_catalog.title})`)}
                  or ${like(sql`coalesce(nullif(btrim(t.synopsis), ''), ${story_catalog.synopsis})`)}
                  or ${like(sql`coalesce(nullif(btrim(t.tagline), ''), ${story_catalog.tagline}, '')`)})
            ) end)`
          : original,
      );
    }
  }

  let restrict = intersectIds(
    intersectIds(await storyIdsForCharacterFilters(tx, filters), await storyIdsForCategories(tx, filters.categories)),
    await storyIdsForSeries(tx, filters.series),
  );
  if (only) restrict = restrict ? new Set(only.storyIds.filter((id) => restrict!.has(id))) : new Set(only.storyIds);
  if (restrict) {
    if (!restrict.size) return [];
    conditions.push(inArray(story_catalog.id, [...restrict]));
  }

  const rows = await tx
    .select()
    .from(story_catalog)
    .where(and(...conditions))
    .orderBy(desc(story_catalog.featured), desc(story_catalog.publish_at));

  const tagMap = await tagsByStory(tx, rows.map((r) => r.id), filters.lang);
  let list = (await localizeStories(tx, rows, filters.lang)).map((story) => ({ ...story, tags: tagMap.get(story.id) ?? [] }));

  if (filters.tags?.length) {
    const allTags = await loadTags(tx);
    const byKind = new Map<string, Set<string>>();
    for (const slug of filters.tags) {
      const tag = allTags.find((t) => t.slug === slug);
      if (!tag) continue;
      if (!byKind.has(tag.kind)) byKind.set(tag.kind, new Set());
      byKind.get(tag.kind)!.add(slug);
    }
    list = list.filter((s) => [...byKind.values()].every((wanted) => s.tags.some((t) => wanted.has(t.slug))));
  }

  const cast = await castByStory(tx, list.map((s) => s.id), filters.lang);
  return list.map((s) => ({ ...s, cast: (cast.get(s.id) ?? []) as CharacterSummary[], access: accessFor(viewer, s) }));
}

/**
 * Catálogo lançado (publicada e publish_at <= agora) com tags, elenco e o acesso da pessoa (`access`).
 * Filtros por tag são "E" entre tipos diferentes e "OU" dentro do mesmo tipo. Admin também só vê lançadas aqui.
 * Com `filters.lang`, só histórias com texto naquele idioma, já traduzidas (ver CatalogFilters.lang e StoryLanguageInfo:
 * `language`, `languages[]`, `narration_languages[]`, `has_narration` e `audio_available` relativos ao idioma).
 */
export async function getCatalog(filters: CatalogFilters = {}, only?: { storyIds: string[] }) {
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, (tx) => loadCatalog(tx, viewer, filters, only));
}

export type CatalogStory = Awaited<ReturnType<typeof loadCatalog>>[number];

/**
 * Página da história: metadados, tags, elenco e o acesso da pessoa. null quando ela não enxerga
 * (rascunho/agendada para leitoras; admin vê tudo). O texto vem de getStoryReading.
 * Cacheado por request (a página e o generateMetadata chamam os dois).
 *
 * Com `lang`: textos da tradução quando há texto pronto nele. A página NÃO some se a história não existe nesse idioma
 * (link compartilhado, biblioteca): cai no original, e `language` diz qual idioma veio (`isFallback` = difere do pedido).
 * `story.languages` / `story.narration_languages` alimentam os chips "Também disponível em" e o menu de áudio.
 */
export const getStoryBySlug = cache(async (rawSlug: string, lang?: string) => {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, async (tx) => {
    const [row] = await tx.select().from(story_catalog).where(eq(story_catalog.slug, slug)).limit(1);
    if (!row) return null;
    const [story] = await localizeStories(tx, [row], lang);

    const cast = await castByStory(tx, [story.id], story.language);
    const tagMap = await tagsByStory(tx, [story.id], story.language);
    const kindOrder = { representation: 0, style: 1, intensity: 2 } as const;
    const access = accessFor(viewer, story);
    // Fração do texto completo que a amostra cobre (para mostrar o progresso relativo à amostra).
    let sampleRatio: number | null = null;
    if (access.level === "sample") {
      const ratio = Number(
        (await tx.execute<{ sample_ratio: number }>(sql`select sample_ratio from public.story_sample(${story.id}::uuid, ${story.language}::text)`)).rows[0]?.sample_ratio ?? 0,
      );
      sampleRatio = ratio > 0 ? ratio : null;
    }
    return {
      story,
      tags: (tagMap.get(story.id) ?? []).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]),
      cast: cast.get(story.id) ?? [],
      access,
      /** Só quando `access.level === "sample"`: fração (0–1) do texto completo coberta pela amostra (no idioma mostrado); senão null. */
      sampleRatio,
      /** "story" (história) ou "anonymous" (conto anônimo enviado). */
      format: story.format as "story" | "anonymous",
      /** Pessoa do texto: "third" ou "first" (contada por uma personagem). */
      pointOfView: story.point_of_view as "third" | "first",
      /** Época do cenário (códigos de lib/eras.ts). */
      era: normalizeEra(story.era),
      /** Público-alvo 30 | 40 | 50 (voltada para quem tem X+); null = todos os adultos. */
      audienceMinAge: parseAudienceMinAge(story.audience_min_age),
      /** Idade média (inteira) das personagens do elenco; null sem idades conhecidas. */
      avgAge: story.avg_age ?? null,
      /** Assinatura do conto anônimo ("Sidney - Nova York"): só quando format = anonymous e há nome; senão null. A assinatura não está no texto. */
      signature: storySignature(story),
      /** Idioma em que o texto veio (o pedido, se há texto nele; senão o original). */
      language: story.language,
      /** O idioma pedido não tem texto nesta história: veio o original. */
      isFallback: Boolean(lang && lang !== story.language),
    };
  });
});

/** Assinatura do conto anônimo (nome e cidade); null fora do formato anônimo ou sem nome. */
export function storySignature(s: { format: string; signature_name: string | null; signature_city: string | null }): { name: string; city: string } | null {
  const name = s.signature_name?.trim();
  return s.format === "anonymous" && name ? { name, city: s.signature_city?.trim() ?? "" } : null;
}

export type StoryDetail = NonNullable<Awaited<ReturnType<typeof getStoryBySlug>>>;

/**
 * Mídia resolvida para o leitor. A imagem íntima do casal (story_assets.kind = 'intimate_image') chega como
 * kind "image" + intimate: true — o leitor a mostra no lugar do {{asset:id}} como as outras imagens; quem
 * quiser tratá-la diferente (aviso, toque para revelar) usa `intimate`. Só existe no modo "full".
 */
export type ResolvedStoryAsset = { kind: "image" | "audio" | "ambient"; url: string; caption: string | null; intimate?: boolean };

/**
 * Tipo do asset no banco → tipo que o leitor renderiza (íntima = imagem; música da cena = faixa de fundo como
 * o ambiente — no leitor ela chega por `musicUrl`, não por `assets`).
 */
export function readerAssetKind(kind: StoryAssetRow["kind"]): ResolvedStoryAsset["kind"] {
  return kind === "intimate_image" || kind === "listen_image" ? "image" : kind === "music" || kind === "ambient_scene" ? "ambient" : kind;
}

/**
 * Imagem no meio do texto como o banco entrega (função public.story_inline_images): completo = todas, com o arquivo;
 * amostra = só as que caem dentro dela, com o arquivo só das comuns (íntima: path null e locked).
 */
export type InlineImageRow = { asset_id: string; source: "text" | "listen"; paragraph: number; intimate: boolean; path: string | null; locked: boolean };

/** Uma narração da história (a do original ou a de uma tradução) com os tempos por parágrafo DELA. */
export type StoryNarration = {
  language: string;
  path: string;
  seconds: number | null;
  /** Segundos em que cada parágrafo começa nesta narração (traduções: `story_translation_contents.paragraph_seconds`; original: dentro de listen_plan). */
  paragraphSeconds: number[] | null;
};

/** O que o banco entrega para a pessoa sobre o texto de uma história (antes de assinar URLs de mídia). */
export type StoryTextFromDb =
  | {
      mode: "full";
      /** `body` = o texto que a pessoa lê (no idioma `language`); `originalBody` = o do idioma original (estrutura: marcadores, planos por índice de parágrafo). */
      content: { body: string; originalBody: string; main_scene: unknown; listen_plan: unknown; ambient_plan: unknown };
      /** Idioma do `body` (o pedido, se há texto pronto nele; senão o original) e o idioma original da história. */
      language: string;
      originalLanguage: string;
      assets: StoryAssetRow[];
      /** Narração do original (compatibilidade); as de todos os idiomas estão em `narrations`. */
      story: { narration_path: string | null; narration_seconds: number | null } | null;
      /** Narrações existentes (original + traduções), na ordem: original primeiro. */
      narrations: StoryNarration[];
      inline: InlineImageRow[];
    }
  | { mode: "sample"; sample: string; ratio: number; language: string; originalLanguage: string; inline: InlineImageRow[] };

/** Imagens no meio do texto que o banco libera para a pessoa da transação (RLS/papel dela), com a amostra do idioma. */
async function readInlineImages(tx: Tx, storyId: string, lang?: string): Promise<InlineImageRow[]> {
  const { rows } = await tx.execute<InlineImageRow>(
    sql`select asset_id, source, paragraph, intimate, path, locked from public.story_inline_images(${storyId}::uuid, ${lang ?? null}::text)`,
  );
  return rows.map((r) => ({ ...r, asset_id: String(r.asset_id).toLowerCase(), paragraph: Number(r.paragraph) }));
}

const isSecondsList = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && v.every((n) => typeof n === "number" && Number.isFinite(n));

/**
 * Lê do banco, sob o RLS de `userId`, o texto que a pessoa pode ver: completo (RLS de story_contents e de
 * story_translation_contents) ou, se não, a amostra do idioma (função story_sample). null = nada (não
 * lançada). Separado de getStoryReading para que a regra de acesso seja testável sem Storage.
 * `lang`: idioma pedido (sem tradução pronta, cai no original; `language` diz qual veio). Sem `lang`, o original.
 */
export async function readStoryTextFromDb(tx: Tx, storyId: string, lang?: string): Promise<StoryTextFromDb | null> {
  const effective = await effectiveTextLanguage(tx, storyId, lang);
  if (!effective) return null;
  const { original, language } = effective;
  const [content] = await tx
    .select({ body: story_contents.body, main_scene: story_contents.main_scene, listen_plan: story_contents.listen_plan, ambient_plan: story_contents.ambient_plan })
    .from(story_contents)
    .where(eq(story_contents.story_id, storyId))
    .limit(1);
  if (content) {
    const assets = await tx.select().from(story_assets).where(eq(story_assets.story_id, storyId));
    const [story] = await tx
      .select({ narration_path: stories.narration_path, narration_seconds: stories.narration_seconds })
      .from(stories)
      .where(eq(stories.id, storyId))
      .limit(1);

    // Corpo traduzido e tempos de cada narração (RLS: só com acesso completo, que é onde estamos).
    const translated = await tx
      .select({ language: story_translation_contents.language, body: story_translation_contents.body, paragraph_seconds: story_translation_contents.paragraph_seconds })
      .from(story_translation_contents)
      .where(eq(story_translation_contents.story_id, storyId));
    const trMeta = await tx
      .select({ language: story_translations.language, narration_path: story_translations.narration_path, narration_seconds: story_translations.narration_seconds })
      .from(story_translations)
      .where(eq(story_translations.story_id, storyId));
    const translatedBody = language === original ? null : translated.find((t) => t.language === language)?.body;
    const body = translatedBody?.trim() ? translatedBody : content.body;
    const shown = body === translatedBody ? language : original;

    const narrations: StoryNarration[] = [];
    if (story?.narration_path) {
      const plan = content.listen_plan as { paragraphSeconds?: unknown } | null;
      narrations.push({
        language: original,
        path: story.narration_path,
        seconds: story.narration_seconds ?? null,
        paragraphSeconds: isSecondsList(plan?.paragraphSeconds) ? plan.paragraphSeconds : null,
      });
    }
    for (const m of trMeta) {
      if (!m.narration_path) continue;
      const seconds = translated.find((t) => t.language === m.language)?.paragraph_seconds;
      narrations.push({ language: m.language, path: m.narration_path, seconds: m.narration_seconds ?? null, paragraphSeconds: isSecondsList(seconds) ? seconds : null });
    }
    return {
      mode: "full",
      content: { ...content, body, originalBody: content.body },
      language: shown,
      originalLanguage: original,
      assets,
      story: story ?? null,
      narrations,
      inline: await readInlineImages(tx, storyId, shown),
    };
  }
  const { rows } = await tx.execute<{ sample: string | null; sample_ratio: number }>(
    sql`select sample, sample_ratio from public.story_sample(${storyId}::uuid, ${language}::text)`,
  );
  const row = rows[0];
  if (!row) return null;
  return { mode: "sample", sample: row.sample ?? "", ratio: Number(row.sample_ratio ?? 0), language, originalLanguage: original, inline: await readInlineImages(tx, storyId, language) };
}

/**
 * Imagem no meio do texto (modo leitura). `paragraph` = parágrafo que a imagem ilustra, na MESMA numeração do
 * leitor (storyParagraphs / `data-paragraph` do StoryBody; na amostra, a do texto da amostra, que é o começo do
 * completo): mostre a imagem logo depois dele.
 *  - kind "common": imagem de cena ou do modo ouvir não íntima. Vem com `url` (assinada, 1h) para qualquer conta
 *    logada que vê aquele parágrafo, inclusive na amostra grátis (só as que caem dentro dela).
 *  - kind "intimate": só com acesso completo (url preenchida, locked false). Sem acesso: url null e locked true
 *    (mostre o cadeado "Vire Premium para desbloquear a imagem"); a URL nunca sai do servidor.
 *  - source "text": a imagem também tem marcador {{asset:id}} no texto completo (o StoryBody já a desenha pelo
 *    `assets` no modo full); "listen": só do modo ouvir (sem marcador).
 * Ordem: por parágrafo; no mesmo parágrafo, as do texto primeiro.
 */
export type InlineImage = {
  assetId: string;
  paragraph: number;
  kind: "common" | "intimate";
  source: "text" | "listen";
  url: string | null;
  locked: boolean;
};

/** Linhas do banco + URLs assinadas → contrato do leitor. Sem URL (assinatura falhou) e sem cadeado: fica de fora. */
export function toInlineImages(rows: readonly InlineImageRow[], signed: ReadonlyMap<string, string>): InlineImage[] {
  return rows.flatMap((r) => {
    const url = !r.locked && r.path ? (signed.get(r.path) ?? null) : null;
    if (!r.locked && !url) return [];
    return [{ assetId: r.asset_id, paragraph: r.paragraph, kind: r.intimate ? "intimate" : "common", source: r.source, url, locked: r.locked }];
  });
}

/**
 * URLs assinadas (S3) de `story-media` para a pessoa da sessão. O acesso é checado no banco ANTES de assinar
 * (`readable_story_media` sob o papel dela; ver `lib/story-media.ts`): sem acesso completo, nada é devolvido.
 * `lang`: idioma do texto em tela (a amostra grátis, que decide quais imagens saem, é calculada por idioma).
 */
async function signStoryMedia(paths: string[], ttl = SIGNED_URL_TTL_SECONDS, lang?: string): Promise<Map<string, string>> {
  if (!paths.length) return new Map();
  return signStoryMediaFor(await getSessionUserId(), paths, ttl, lang);
}

/**
 * O que a pessoa pode ler/ouvir agora. O banco decide (RLS em story_contents/story_translation_contents + story_sample + Storage):
 *  - "full": texto completo, mídias (URLs assinadas por 1h), narração, som ambiente, música da cena e onde a
 *    cena íntima principal começa/termina (parágrafos e segundos da narração);
 *  - "sample": amostra (~25% do texto do idioma, sem áudio) e `ratio` = fração do texto completo que ela cobre; só as
 *    imagens comuns (não íntimas) que caem dentro dela, em `inlineImages`;
 *  - null: não pode ler nada (não lançada, sem conta).
 * Se a interface achava "full" mas o banco negou (ex.: grátis do mês acabou agora), cai para a amostra.
 *
 * Idiomas: `lang` = idioma do TEXTO (sem tradução pronta, cai no original; `language` diz qual veio). `audioLang` =
 * idioma da NARRAÇÃO (padrão: o do texto); a narração de qualquer idioma toca com o texto de outro, porque os blocos são
 * alinhados 1:1 (imagens, cena principal e ambiente seguem por índice de parágrafo; só os segundos são da narração tocada).
 * Sem narração no `audioLang`, `narrationUrl` vem null (a interface mostra "Áudio não disponível no seu idioma").
 */
export async function getStoryReading(storyId: string, lang?: string, audioLang?: string): Promise<StoryReading | null> {
  const fromDb = await withSessionDb((tx) => readStoryTextFromDb(tx, storyId, lang));
  if (!fromDb) return null;
  if (fromDb.mode === "sample") {
    // Amostra: só as imagens comuns dentro dela ganham URL (o banco confere de novo ao assinar); íntimas vêm trancadas.
    const signedSample = await signStoryMedia(
      fromDb.inline.flatMap((r) => (r.path && !r.locked ? [r.path] : [])),
      undefined,
      fromDb.language,
    );
    return {
      mode: "sample",
      body: fromDb.sample,
      ratio: fromDb.ratio,
      language: fromDb.language,
      originalLanguage: fromDb.originalLanguage,
      inlineImages: toInlineImages(fromDb.inline, signedSample),
    };
  }

  const { content, assets, narrations } = fromDb;
  const original = fromDb.originalLanguage;
  // Narração escolhida: a do `audioLang` (padrão, o idioma do texto). O resto das narrações só aparece em `narrationLanguages`.
  const audio = narrations.find((n) => n.language === (audioLang ?? fromDb.language)) ?? null;
  const signed = await signStoryMedia([...assets.map((a) => a.path), ...(audio ? [audio.path] : [])], undefined, fromDb.language);
  const urlFor = (path: string) => signed.get(path) ?? null;

  const resolved: Record<string, ResolvedStoryAsset> = {};
  for (const a of assets) {
    const url = urlFor(a.path);
    // Música da cena não tem marcador no texto (vai em `musicUrl`); imagem do modo ouvir também não (vai em `listen`);
    // faixas do ambiente por trecho vão em `ambientTracks`.
    if (url && a.kind !== "music" && a.kind !== "listen_image" && a.kind !== "ambient_scene") resolved[a.id] = { kind: readerAssetKind(a.kind), url, caption: a.caption, ...(a.kind === "intimate_image" ? { intimate: true } : {}) };
  }
  // Estrutura (marcadores, âncoras, planos por índice de parágrafo) sempre pelo texto ORIGINAL: os blocos da tradução são
  // alinhados 1:1, então os mesmos índices valem no texto em tela. Só os segundos vêm da narração escolhida.
  const structure = content.originalBody;
  const audioIsOriginal = audio?.language === original;
  const listenPlan =
    audio && !audioIsOriginal
      ? { ...(content.listen_plan && typeof content.listen_plan === "object" ? (content.listen_plan as object) : {}), paragraphSeconds: audio.paragraphSeconds, estimated: false }
      : content.listen_plan;
  const narrationSeconds = audio ? audio.seconds : null;

  const ambient = assets.find((a) => a.kind === "ambient");
  const ambientTracks = readerAmbientTracks({
    plan: content.ambient_plan,
    body: structure,
    listenPlan,
    narrationSeconds,
    sceneUrls: new Map(assets.flatMap((a) => (a.kind === "ambient_scene" && urlFor(a.path) ? [[a.id.toLowerCase(), urlFor(a.path)!] as const] : []))),
  });
  const music = assets.filter((a) => a.kind === "music").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  const paragraphs = storyParagraphs(structure);
  let mainScene = resolveMainScene(content.main_scene, paragraphs, audioIsOriginal ? audio?.path : null);
  if (mainScene && audio && !audioIsOriginal) {
    // A marcação gravada tem os segundos da narração original: com outra narração, saem dos tempos dela.
    const timing = paragraphTiming(parseListenPlan(listenPlan), paragraphs, audio.seconds);
    const start = timing.paragraphSeconds?.[mainScene.startParagraph] ?? null;
    const end = timing.paragraphSeconds?.[mainScene.endParagraph + 1] ?? audio.seconds ?? null;
    if (start !== null && end !== null && end >= start) mainScene = { ...mainScene, startSeconds: start, endSeconds: end, estimated: timing.estimated };
  }

  const known = await getLanguages();
  const enabled = new Set(known.filter((l) => l.enabled).map((l) => l.code));
  const order = new Map(known.map((l) => [l.code, l.sort_order]));
  return {
    mode: "full",
    body: content.body,
    language: fromDb.language,
    originalLanguage: original,
    assets: resolved,
    intimateImages: orderIntimateImages(structure, resolved),
    narrationUrl: audio ? urlFor(audio.path) : null,
    narrationSeconds: audio?.seconds ?? null,
    audioLanguage: audio?.language ?? null,
    narrationLanguages: sortLanguageCodes(narrations.map((n) => n.language).filter((c) => enabled.has(c)), order),
    ambientUrl: ambient ? urlFor(ambient.path) : null,
    ambientTracks,
    musicUrl: music ? urlFor(music.path) : null,
    mainScene,
    listen: buildListenReading({
      body: structure,
      assets: new Map(assets.flatMap((a) => (urlFor(a.path) ? [[a.id.toLowerCase(), { url: urlFor(a.path)!, kind: a.kind }] as const] : []))),
      listenPlan,
      narrationSeconds,
    }),
    inlineImages: toInlineImages(fromDb.inline, signed),
  };
}

/** Plano de ambiente + URLs assinadas das faixas → contrato do leitor. null sem plano ou sem nenhuma faixa utilizável. */
export function readerAmbientTracks(o: { plan: unknown; body: string; listenPlan: unknown; narrationSeconds: number | null; sceneUrls: ReadonlyMap<string, string> }): ReaderAmbientTrack[] | null {
  const resolved = resolveAmbientTracks(o.plan, storyParagraphs(o.body), {
    listenPlan: o.listenPlan,
    narrationSeconds: o.narrationSeconds,
    isAvailable: (id) => o.sceneUrls.has(id),
  });
  if (!resolved) return null;
  return resolved.map(({ assetId, label, startParagraph, endParagraph, startSeconds, endSeconds, estimated }) => ({
    url: o.sceneUrls.get(assetId.toLowerCase())!,
    label,
    startParagraph,
    endParagraph,
    startSeconds,
    endSeconds,
    estimated,
  }));
}

export type StoryReading =
  | {
      mode: "full";
      /** O texto que a pessoa lê, no idioma `language`. */
      body: string;
      /** Idioma do `body` (o pedido, se há texto pronto nele; senão o original) e o idioma original da história. */
      language: string;
      originalLanguage: string;
      assets: Record<string, ResolvedStoryAsset>;
      /** Imagens íntimas na ordem do texto (as mesmas de `assets` com intimate: true), com a posição. */
      intimateImages: ReaderIntimateImage[];
      /** URL assinada da narração do `audioLanguage`; null quando não há narração nesse idioma. */
      narrationUrl: string | null;
      narrationSeconds: number | null;
      /** Idioma da narração entregue em `narrationUrl` (null = não há). Pode diferir de `language` quando a pessoa escolheu outro. */
      audioLanguage: string | null;
      /** Idiomas ATIVOS com narração (menu de áudio), na ordem de `languages.sort_order`; independe de qual está tocando. */
      narrationLanguages: string[];
      ambientUrl: string | null;
      /**
       * Som ambiente por trecho da história (decisão dez/2026): uma faixa em loop para cada trecho, na ordem do texto,
       * cobrindo o texto todo. null = a história não tem plano por trecho: toca só `ambientUrl` (a faixa única de
       * antes), como sempre. Com trechos, o player toca o trecho certo pelo tempo da narração (`startSeconds`/
       * `endSeconds`) ou, só lendo, pelo parágrafo em tela (`startParagraph`/`endParagraph`), com crossfade. Segundos
       * sempre da narração ATUAL (renarrar ou editar o texto não dessincroniza); `estimated` = proporcionais ao
       * tamanho do texto. Nunca existe na amostra.
       */
      ambientTracks: ReaderAmbientTrack[] | null;
      /**
       * Música instrumental da cena íntima principal (loop), ou null. Toca baixinho por cima do ambiente só
       * durante a cena: fade-in em `mainScene.startSeconds` (ouvindo) ou ao chegar em `startParagraph`
       * (lendo) e fade-out em `endSeconds`/depois de `endParagraph`.
       */
      musicUrl: string | null;
      /** Onde a cena íntima principal começa e termina (parágrafos de storyParagraphs; segundos da narração atual). */
      mainScene: ReaderMainScene | null;
      /**
       * Modo ouvir: imagens que passam sincronizadas com a narração, ou null quando a história não tem nenhuma.
       * Junta as imagens do texto (`image`/`intimate_image`, no parágrafo do marcador) com as `listen_image`,
       * por ordem de parágrafo. `paragraph` = parágrafo que a imagem ilustra (numeração de storyParagraphs);
       * `atSeconds` = `paragraphSeconds[paragraph]` (null sem narração). `estimated` = tempos proporcionais ao
       * tamanho do texto (narração gravada antes de medirmos); renarrar dá os tempos exatos. Imagens íntimas
       * (`intimate`) vêm sem desfoque. Nunca existe na amostra.
       */
      listen: ListenReading | null;
      /** Imagens no meio do texto (todas, com URL). Ver InlineImage. */
      inlineImages: InlineImage[];
    }
  | {
      mode: "sample";
      /** Amostra (~25%) do texto no idioma `language`. */
      body: string;
      /** Idioma do `body` e idioma original da história. */
      language: string;
      originalLanguage: string;
      ratio: number;
      /** Imagens dentro da amostra: comuns com URL; íntimas trancadas (url null, locked true). Ver InlineImage. */
      inlineImages: InlineImage[];
    };

/** Grátis do mês vigente (com tags e elenco), ou null. Com `lang`, só se ela tem texto neste idioma. */
export async function getCurrentFreeStory(lang?: string): Promise<CatalogStory | null> {
  const [story] = await getCatalog({ freeNow: true, lang });
  return story ?? null;
}

export type CharacterDetail = CharacterSummary & {
  origin_country: string | null;
  age: number | null;
  bio: string;
};

/**
 * Página da personagem. Devolve null quando a leitora não pode ver (rascunho ou sem história lançada);
 * admin enxerga também rascunhos. `stories` em ordem de lançamento (inclui as do casal de que ela faz parte).
 */
export async function getCharacterBySlug(rawSlug: string, lang?: string) {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, async (tx) => {
    const [row] = await tx.select().from(character_catalog).where(eq(character_catalog.slug, slug)).limit(1);
    if (!row) return null;
    // Com `lang`, "tem história lançada" passa a ser "tem história lançada com texto neste idioma".
    const counts = await characterCountsIn(tx, lang);
    const released = counts ? (counts.get(row.id)?.published ?? 0) : (row.published_stories ?? 0);
    if (!viewer?.isAdmin && (row.status !== "published" || !(released > 0))) return null;

    const [localized] = await localizeSummaryRows(tx, [{ id: row.id, name: row.name, avatar_alt: row.avatar_alt }], lang);
    const [bioRow] = lang
      ? await tx.select({ bio: character_translations.bio }).from(character_translations).where(and(eq(character_translations.character_id, row.id), eq(character_translations.language, lang))).limit(1)
      : [];
    const character: CharacterDetail = {
      ...toSummary({ ...row, name: localized.name, avatar_alt: localized.avatar_alt, published_stories: released }),
      origin_country: row.origin_country,
      age: row.age,
      bio: nonBlank(bioRow?.bio) ?? row.bio ?? "",
    };

    const memberLinks = await tx.select({ member_id: character_members.member_id }).from(character_members).where(eq(character_members.couple_id, row.id));
    const coupleLinks = await tx.select({ couple_id: character_members.couple_id }).from(character_members).where(eq(character_members.member_id, row.id));
    const relatedIds = [...memberLinks.map((m) => m.member_id), ...coupleLinks.map((m) => m.couple_id)];
    const related = new Map((await visibleSummaries(tx, relatedIds, lang)).map((r) => [r.id, toSummary(r)]));

    const storyIds = [...((await storyIdsByCharacter(tx, [row.id])).get(row.id) ?? [])];
    const list = (await loadCatalog(tx, viewer, { lang }, { storyIds })).sort((a, b) => (a.publish_at ?? "").localeCompare(b.publish_at ?? ""));

    // Visitante não segue ninguém (seguir exige conta).
    const [follow] = viewer
      ? await tx
          .select({ character_id: character_follows.character_id })
          .from(character_follows)
          .where(and(eq(character_follows.user_id, viewer.id), eq(character_follows.character_id, row.id)))
          .limit(1)
      : [];
    const isFollowing = Boolean(follow);

    return {
      character,
      members: memberLinks.flatMap((m) => related.get(m.member_id) ?? []),
      couples: coupleLinks.flatMap((m) => related.get(m.couple_id) ?? []),
      stories: list,
      isFollowing,
    };
  });
}

async function loadFollowedCharacters(tx: Tx, userId: string, lang?: string): Promise<CharacterSummary[]> {
  const follows = await tx
    .select({ character_id: character_follows.character_id, created_at: character_follows.created_at })
    .from(character_follows)
    .where(eq(character_follows.user_id, userId))
    .orderBy(desc(character_follows.created_at));
  const ids = follows.map((f) => f.character_id);
  if (!ids.length) return [];
  const byId = new Map((await visibleSummaries(tx, ids, lang)).map((r) => [r.id, toSummary(r)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Personagens que a pessoa segue (só as ainda visíveis; com `lang`, só as com história neste idioma), mais recentes primeiro. */
export async function getFollowedCharacters(lang?: string): Promise<CharacterSummary[]> {
  const viewer = await getViewer();
  if (!viewer) return [];
  return withViewer(viewer.id, (tx) => loadFollowedCharacters(tx, viewer.id, lang));
}

export const NEWS_WINDOW_DAYS = 14;

/**
 * Novidades de quem a pessoa segue: histórias dessas personagens (e dos casais delas) lançadas nos
 * últimos 14 dias (agendadas não aparecem). Mais recentes primeiro; `because` diz quais seguidas explicam a história.
 */
export async function getFollowedCharactersNews(now = new Date(), lang?: string): Promise<{ story: CatalogStory; because: CharacterSummary[] }[]> {
  const viewer = await getViewer();
  if (!viewer) return [];
  return withViewer(viewer.id, async (tx) => {
    const followed = await loadFollowedCharacters(tx, viewer.id, lang);
    if (!followed.length) return [];
    const byCharacter = await storyIdsByCharacter(tx, followed.map((c) => c.id));
    const allIds = [...new Set([...byCharacter.values()].flatMap((set) => [...set]))];
    const since = now.getTime() - NEWS_WINDOW_DAYS * 24 * 3600_000;
    const list = (await loadCatalog(tx, viewer, { lang }, { storyIds: allIds })).filter((s) => s.publish_at && new Date(s.publish_at).getTime() >= since);
    return list
      .sort((a, b) => b.publish_at!.localeCompare(a.publish_at!))
      .map((story) => ({ story, because: followed.filter((c) => byCharacter.get(c.id)?.has(story.id)) }));
  });
}

// --- Categorias e séries ---------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Categoria (tema) como as leitoras a veem. A capa sai por `coverUrl(cover_path)`. */
export type CategorySummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  cover_path: string | null;
  cover_alt: string | null;
  /** Histórias lançadas (publicadas e publish_at <= agora) nesta categoria. */
  published_stories: number;
};

/** Categoria com o estado de publicação (só admin enxerga uma não publicada). */
export type CategoryDetail = CategorySummary & { published: boolean };

type CategoryCatalogRow = InferSelectViewModel<typeof category_catalog>;

function toCategorySummary(row: CategoryCatalogRow): CategorySummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    cover_path: row.cover_path ?? null,
    cover_alt: row.cover_alt ?? null,
    published_stories: row.published_stories ?? 0,
  };
}

/** Histórias lançadas por categoria NO idioma `lang` (public.category_story_counts); null sem `lang` (vale a view). */
async function categoryCountsIn(tx: Tx, lang: string | undefined) {
  if (!lang) return null;
  const { rows } = await tx.execute<{ category_id: string; published_stories: number | null }>(
    sql`select category_id, published_stories from public.category_story_counts(${lang})`,
  );
  return new Map(rows.map((r) => [r.category_id, Number(r.published_stories ?? 0)]));
}

/** Nome, descrição e texto alternativo da capa no idioma `lang` (campos vazios caem no original). */
async function localizeCategories<T extends { id: string; name: string; description: string; cover_alt: string | null }>(tx: Tx, rows: T[], lang?: string): Promise<T[]> {
  if (!lang || !rows.length) return rows;
  const found = await tx
    .select()
    .from(category_translations)
    .where(and(eq(category_translations.language, lang), inArray(category_translations.category_id, rows.map((r) => r.id))));
  const byId = new Map(found.map((t) => [t.category_id, t]));
  return rows.map((r) => {
    const t = byId.get(r.id);
    return t ? { ...r, name: nonBlank(t.name) ?? r.name, description: nonBlank(t.description) ?? r.description, cover_alt: nonBlank(t.cover_alt) ?? r.cover_alt } : r;
  });
}

/**
 * Categorias que as leitoras veem (prateleira "Explorar por tema"): publicadas e com ao menos uma história lançada,
 * na ordem do admin (sort_order, depois nome). Serve também ao visitante.
 * Com `lang`: só as que têm história com texto neste idioma (`published_stories` conta só essas) e nome/descrição traduzidos.
 */
export async function getCategories(lang?: string): Promise<CategorySummary[]> {
  return withSessionDb(async (tx) => {
    const counts = await categoryCountsIn(tx, lang);
    const rows = await tx
      .select()
      .from(category_catalog)
      .where(and(eq(category_catalog.published, true), counts ? undefined : gt(category_catalog.published_stories, 0)))
      .orderBy(asc(category_catalog.sort_order), asc(category_catalog.name));
    const list = counts ? rows.filter((r) => (counts.get(r.id) ?? 0) > 0).map((r) => ({ ...r, published_stories: counts.get(r.id)! })) : rows;
    return localizeCategories(tx, list.map(toCategorySummary), lang);
  });
}

/**
 * Página da categoria: a categoria e as histórias LANÇADAS dela, no mesmo formato do catálogo (`CatalogStory`, com
 * `access`, tags e elenco; mais em destaque/recentes primeiro). null quando a leitora não pode ver (não publicada ou
 * sem história lançada); admin enxerga também rascunhos (mas as histórias seguem só as lançadas).
 */
export async function getCategoryBySlug(rawSlug: string, lang?: string): Promise<{ category: CategoryDetail; stories: CatalogStory[] } | null> {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, async (tx) => {
    const [row] = await tx.select().from(category_catalog).where(eq(category_catalog.slug, slug)).limit(1);
    if (!row) return null;
    const counts = await categoryCountsIn(tx, lang);
    const released = counts ? (counts.get(row.id) ?? 0) : (row.published_stories ?? 0);
    if (!viewer?.isAdmin && (!row.published || !(released > 0))) return null;
    const links = await tx.select({ story_id: story_categories.story_id }).from(story_categories).where(eq(story_categories.category_id, row.id));
    const list = await loadCatalog(tx, viewer, { lang }, { storyIds: links.map((l) => l.story_id) });
    const [category] = await localizeCategories(tx, [{ ...toCategorySummary(row), published_stories: released }], lang);
    return { category: { ...category, published: row.published }, stories: list };
  });
}

/** Série como as leitoras a veem. A capa sai por `coverUrl(cover_path)`; o dono só vem se for visível (publicado, com história lançada). */
export type SeriesSummary = {
  id: string;
  slug: string;
  title: string;
  synopsis: string;
  cover_path: string | null;
  cover_alt: string | null;
  /** Histórias lançadas da série ("N de N partes" conta só estas). */
  published_stories: number;
  /** Personagem ou casal dono (círculo); null se a série não tem dono ou ele não é visível. */
  owner: CharacterSummary | null;
};

type SeriesCatalogRow = InferSelectViewModel<typeof series_catalog>;

/** Histórias lançadas por série NO idioma `lang` (public.series_story_counts); null sem `lang` (vale a view). */
async function seriesCountsIn(tx: Tx, lang: string | undefined) {
  if (!lang) return null;
  const { rows } = await tx.execute<{ series_id: string; published_stories: number | null }>(
    sql`select series_id, published_stories from public.series_story_counts(${lang})`,
  );
  return new Map(rows.map((r) => [r.series_id, Number(r.published_stories ?? 0)]));
}

/** Resumos de série; com `lang`: título/sinopse/alt traduzidos, `published_stories` só das com texto no idioma e dono visível no idioma. */
async function toSeriesSummaries(tx: Tx, rows: SeriesCatalogRow[], lang?: string): Promise<SeriesSummary[]> {
  const ownerIds = [...new Set(rows.flatMap((r) => (r.character_id ? [r.character_id] : [])))];
  const owners = new Map((await visibleSummaries(tx, ownerIds, lang)).map((r) => [r.id, toSummary(r)]));
  const counts = await seriesCountsIn(tx, lang);
  const found = lang && rows.length
    ? await tx
        .select()
        .from(series_translations)
        .where(and(eq(series_translations.language, lang), inArray(series_translations.series_id, rows.map((r) => r.id))))
    : [];
  const byId = new Map(found.map((t) => [t.series_id, t]));
  return rows.map((r) => {
    const t = byId.get(r.id);
    return {
      id: r.id,
      slug: r.slug,
      title: nonBlank(t?.title) ?? r.title,
      synopsis: nonBlank(t?.synopsis) ?? r.synopsis,
      cover_path: r.cover_path ?? null,
      cover_alt: nonBlank(t?.cover_alt) ?? r.cover_alt ?? null,
      published_stories: counts ? (counts.get(r.id) ?? 0) : (r.published_stories ?? 0),
      owner: r.character_id ? (owners.get(r.character_id) ?? null) : null,
    };
  });
}

/**
 * Página da série: dados da série e as partes LANÇADAS em ordem (`part` = 1, 2, 3... entre as lançadas, não a posição
 * gravada), cada uma com a história no formato do catálogo (com o `access` da pessoa; o acesso continua por história).
 * null quando a leitora não pode ver (não publicada ou sem história lançada); admin enxerga também rascunhos
 * (mas as partes seguem só as lançadas).
 */
export async function getSeriesBySlug(
  rawSlug: string,
  lang?: string,
): Promise<{ series: SeriesSummary & { published: boolean }; parts: { part: number; story: CatalogStory }[]; total: number } | null> {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, async (tx) => {
    const [row] = await tx.select().from(series_catalog).where(eq(series_catalog.slug, slug)).limit(1);
    if (!row) return null;
    const [summary] = await toSeriesSummaries(tx, [row], lang);
    if (!viewer?.isAdmin && (!row.published || !(summary.published_stories > 0))) return null;
    const links = await tx
      .select({ story_id: series_stories.story_id })
      .from(series_stories)
      .where(eq(series_stories.series_id, row.id))
      .orderBy(asc(series_stories.position));
    // Com `lang`, o catálogo só traz as histórias com texto no idioma: "Parte X de N" conta só as disponíveis nele.
    const catalog = await loadCatalog(tx, viewer, { lang }, { storyIds: links.map((l) => l.story_id) });
    const byId = new Map(catalog.map((s) => [s.id, s]));
    const parts = numberVisibleParts(
      links.flatMap((l) => byId.get(l.story_id) ?? []),
      new Set(byId.keys()),
    ).map(({ part, item }) => ({ part, story: item }));
    return { series: { ...summary, published: row.published }, parts, total: parts.length };
  });
}

/** Parte vizinha (anterior/próxima) de uma série, para os botões da história e do fim da leitura. */
export type SeriesNeighbor = {
  id: string;
  slug: string;
  title: string;
  cover_path: string | null;
  cover_alt: string | null;
  /** Número da parte (1-based, entre as lançadas). */
  part: number;
};

export type StorySeries = {
  series: { id: string; slug: string; title: string; synopsis: string; cover_path: string | null; cover_alt: string | null; published: boolean; owner: CharacterSummary | null };
  /** "Parte X": posição desta história entre as LANÇADAS da série (1-based). */
  part: number;
  /** "de N": quantas histórias lançadas a série tem (a história atual sempre conta). */
  total: number;
  previous: SeriesNeighbor | null;
  next: SeriesNeighbor | null;
};

/**
 * A série a que a história pertence: ela, a parte da história ("Parte X de N", contando só histórias lançadas) e as
 * partes vizinhas lançadas. null se a história não está em série ou a pessoa não pode ver a série (não publicada).
 * Uma vizinha não lançada (rascunho/agendada) nunca aparece como anterior/próxima nem entra na contagem.
 */
export async function getSeriesForStory(storyId: string, lang?: string): Promise<StorySeries | null> {
  if (!UUID_RE.test(storyId)) return null;
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, async (tx) => {
    const [link] = await tx.select({ series_id: series_stories.series_id }).from(series_stories).where(eq(series_stories.story_id, storyId)).limit(1);
    if (!link) return null;
    const [row] = await tx.select().from(series_catalog).where(eq(series_catalog.id, link.series_id)).limit(1);
    if (!row || (!viewer?.isAdmin && !row.published)) return null;

    const siblings = await tx
      .select({ story_id: series_stories.story_id })
      .from(series_stories)
      .where(eq(series_stories.series_id, row.id))
      .orderBy(asc(series_stories.position));
    // Com `lang`, só as irmãs com texto no idioma contam (a atual sempre conta, mesmo no fallback ao original).
    const releasedRows = await tx
      .select()
      .from(story_catalog)
      .where(
        and(
          inArray(story_catalog.id, siblings.map((s) => s.story_id)),
          eq(story_catalog.status, "published"),
          lte(story_catalog.publish_at, new Date().toISOString()),
          lang ? or(inLanguage(lang), eq(story_catalog.id, storyId)) : undefined,
        ),
      );
    const released = await localizeStories(tx, releasedRows, lang);
    const byId = new Map(released.map((s) => [s.id, s]));
    // A história atual sempre conta (a leitora só chega a uma lançada; o admin pode abrir uma ainda em rascunho).
    const place = locateInSeries(siblings.map((s) => s.story_id), new Set(byId.keys()), storyId);
    if (!place) return null;
    const neighbor = (id: string | null, part: number | null): SeriesNeighbor | null => {
      const s = id ? byId.get(id) : undefined;
      return s && part ? { id: s.id, slug: s.slug, title: s.title, cover_path: s.cover_path ?? null, cover_alt: s.cover_alt ?? null, part } : null;
    };
    const [summary] = await toSeriesSummaries(tx, [row], lang);
    return {
      series: {
        id: summary.id,
        slug: summary.slug,
        title: summary.title,
        synopsis: summary.synopsis,
        cover_path: summary.cover_path,
        cover_alt: summary.cover_alt,
        published: row.published,
        owner: summary.owner,
      },
      part: place.part,
      total: place.total,
      previous: neighbor(place.previousId, place.previousPart),
      next: neighbor(place.nextId, place.nextPart),
    };
  });
}

/**
 * Séries do "canal" da personagem: as que ela é dona e, sendo individual, as dos casais de que faz parte
 * (`couplesOfMembers`). Só publicadas com ao menos uma história lançada, na ordem do admin (sort_order, depois título).
 */
export async function getSeriesByCharacter(characterId: string, lang?: string): Promise<SeriesSummary[]> {
  if (!UUID_RE.test(characterId)) return [];
  const viewer = await getViewer();
  return withViewer(viewer?.id ?? null, async (tx) => {
    const couples = (await couplesOfMembers(tx, [characterId])).get(characterId) ?? [];
    const rows = await tx
      .select()
      .from(series_catalog)
      .where(and(inArray(series_catalog.character_id, [characterId, ...couples]), eq(series_catalog.published, true), gt(series_catalog.published_stories, 0)))
      .orderBy(asc(series_catalog.sort_order), asc(series_catalog.title));
    // Com `lang`, só as séries com ao menos uma história neste idioma.
    return (await toSeriesSummaries(tx, rows, lang)).filter((s) => !lang || s.published_stories > 0);
  });
}

/** Série na vitrine da home e no filtro: SeriesSummary + sinopse curta + data da última parte lançada (no idioma). */
export type SeriesShelfItem = SeriesSummary & {
  /** `synopsis` cortada em ~160 caracteres, em fim de palavra, para o cartão do carrossel. */
  synopsis_short: string;
  /** publish_at da parte lançada mais recente (ISO); a vitrine ordena por ele, do mais novo ao mais antigo. */
  latest_publish_at: string;
};

/** Séries publicadas com ao menos 1 história lançada (no idioma, se dado), com a data da última parte lançada. */
async function loadPublishedSeries(tx: Tx, lang?: string): Promise<SeriesShelfItem[]> {
  const rows = await tx.select().from(series_catalog).where(and(eq(series_catalog.published, true), gt(series_catalog.published_stories, 0)));
  if (!rows.length) return [];
  const summaries = (await toSeriesSummaries(tx, rows, lang)).filter((s) => s.published_stories > 0);
  if (!summaries.length) return [];
  const latestRows = await tx
    .select({ series_id: series_stories.series_id, publish_at: story_catalog.publish_at })
    .from(series_stories)
    .innerJoin(story_catalog, eq(story_catalog.id, series_stories.story_id))
    .where(
      and(
        inArray(series_stories.series_id, summaries.map((s) => s.id)),
        eq(story_catalog.status, "published"),
        lte(story_catalog.publish_at, new Date().toISOString()),
        inLanguage(lang),
      ),
    );
  const latest = new Map<string, string>();
  for (const r of latestRows) if (r.publish_at && r.publish_at > (latest.get(r.series_id) ?? "")) latest.set(r.series_id, r.publish_at);
  return summaries
    .filter((s) => latest.has(s.id))
    .map((s) => ({ ...s, synopsis_short: shortSynopsis(s.synopsis), latest_publish_at: latest.get(s.id)! }));
}

/**
 * Vitrine "carrossel de séries" da home: séries publicadas com ao menos uma parte lançada no idioma `lang`, ordenadas pela
 * parte lançada mais recente (novidade primeiro; empate pelo título). Cada item: capa, título, sinopse (+ curta), nº de
 * partes lançadas no idioma (`published_stories`) e o dono (`owner`: personagem ou casal) quando visível. `limit` opcional.
 */
export async function getSeriesShelf(lang?: string, limit?: number): Promise<SeriesShelfItem[]> {
  const viewer = await getViewer();
  const list = await withViewer(viewer?.id ?? null, (tx) => loadPublishedSeries(tx, lang));
  list.sort((a, b) => b.latest_publish_at.localeCompare(a.latest_publish_at) || a.title.localeCompare(b.title, lang || "pt-BR"));
  return limit && limit > 0 ? list.slice(0, Math.floor(limit)) : list;
}

/** Opção do filtro de séries em /buscar: o `slug` vai no param `series`. */
export type SeriesFilterOption = { slug: string; title: string; count: number };

/**
 * Opções do filtro de séries: publicadas com ao menos 1 história lançada no idioma `lang`, título traduzido, `count` = partes
 * lançadas no idioma, ordenadas por título. (Mesma consulta da vitrine, `getSeriesShelf`.)
 */
export async function getSeriesFilterOptions(lang?: string): Promise<SeriesFilterOption[]> {
  const viewer = await getViewer();
  const list = await withViewer(viewer?.id ?? null, (tx) => loadPublishedSeries(tx, lang));
  return list
    .map((s) => ({ slug: s.slug, title: s.title, count: s.published_stories }))
    .sort((a, b) => a.title.localeCompare(b.title, lang || "pt-BR"));
}

// --- SEO (sitemap) --------------------------------------------------------------------

/** Páginas públicas para o sitemap: só o que um visitante enxerga (lançado/publicado, com ao menos uma história lançada). */
export type SitemapEntries = {
  stories: { slug: string; updatedAt: string }[];
  categories: { slug: string; updatedAt: string }[];
  series: { slug: string; updatedAt: string }[];
  characters: { slug: string; updatedAt: string }[];
};

/**
 * Lê como VISITANTE (papel anon: o RLS já esconde rascunho, agendada e o que não está publicado) e ainda filtra de forma
 * explícita. Independe de sessão e de cookies, então serve ao robô que monta o sitemap.
 */
export async function getSitemapEntries(): Promise<SitemapEntries> {
  const nowIso = new Date().toISOString();
  return withViewer(null, async (tx) => {
    const storyRows = await tx
      .select({ slug: story_catalog.slug, updated_at: story_catalog.updated_at })
      .from(story_catalog)
      .where(and(eq(story_catalog.status, "published"), lte(story_catalog.publish_at, nowIso)))
      .orderBy(desc(story_catalog.publish_at));
    const categoryRows = await tx
      .select({ slug: category_catalog.slug, updated_at: category_catalog.updated_at })
      .from(category_catalog)
      .where(and(eq(category_catalog.published, true), gt(category_catalog.published_stories, 0)))
      .orderBy(asc(category_catalog.sort_order));
    const seriesRows = await tx
      .select({ slug: series_catalog.slug, updated_at: series_catalog.updated_at })
      .from(series_catalog)
      .where(and(eq(series_catalog.published, true), gt(series_catalog.published_stories, 0)))
      .orderBy(asc(series_catalog.sort_order));
    const characterRows = await tx
      .select({ slug: character_catalog.slug, updated_at: character_catalog.updated_at })
      .from(character_catalog)
      .where(and(eq(character_catalog.status, "published"), gt(character_catalog.published_stories, 0)))
      .orderBy(asc(character_catalog.sort_order));
    const map = (rows: { slug: string; updated_at: string }[]) => rows.map((r) => ({ slug: r.slug, updatedAt: r.updated_at }));
    return { stories: map(storyRows), categories: map(categoryRows), series: map(seriesRows), characters: map(characterRows) };
  });
}

// --- Admin ----------------------------------------------------------------------------

/** Todas as personagens (inclui rascunhos) com contagens, para as telas de admin. */
export async function getAdminCharacters() {
  const admin = await requireAdmin();
  return withViewer(admin.id, (tx) => tx.select().from(character_catalog).orderBy(asc(character_catalog.sort_order), asc(character_catalog.name)));
}

/** Uma personagem para edição: linha completa, ids dos membros (casal) e das histórias ligadas. */
export async function getAdminCharacter(id: string) {
  const admin = await requireAdmin();
  return withViewer(admin.id, async (tx) => {
    const [character] = await tx.select().from(character_catalog).where(eq(character_catalog.id, id)).limit(1);
    if (!character) return null;
    const members = await tx.select({ member_id: character_members.member_id }).from(character_members).where(eq(character_members.couple_id, id));
    const links = await tx.select({ story_id: story_characters.story_id, role: story_characters.role }).from(story_characters).where(eq(story_characters.character_id, id));
    return { character, memberIds: members.map((m) => m.member_id), stories: links };
  });
}

async function loadStoryCast(tx: Tx, storyId: string) {
  const data = await tx
    .select({ character_id: story_characters.character_id, role: story_characters.role })
    .from(story_characters)
    .where(eq(story_characters.story_id, storyId));
  return data.map((l) => ({ characterId: l.character_id, role: l.role }));
}

/** Elenco de uma história (inclui rascunhos), para o formulário do admin: [{ characterId, role }]. */
export async function getStoryCastAdmin(storyId: string) {
  const admin = await requireAdmin();
  return withViewer(admin.id, (tx) => loadStoryCast(tx, storyId));
}

/** /admin/categorias: todas as categorias (inclui não publicadas), na ordem do admin, com `published_stories` (só lançadas). */
export async function getAdminCategories() {
  const admin = await requireAdmin();
  return withViewer(admin.id, (tx) => tx.select().from(category_catalog).orderBy(asc(category_catalog.sort_order), asc(category_catalog.name)));
}

/** Uma categoria para edição: linha completa (com briefing) e as histórias ligadas (inclui rascunhos/agendadas). null se não existir. */
export async function getAdminCategory(id: string) {
  const admin = await requireAdmin();
  if (!UUID_RE.test(id)) return null;
  return withViewer(admin.id, async (tx) => {
    const [category] = await tx.select().from(category_catalog).where(eq(category_catalog.id, id)).limit(1);
    if (!category) return null;
    const linked = await tx
      .select({ id: stories.id, slug: stories.slug, title: stories.title, status: stories.status, publish_at: stories.publish_at })
      .from(story_categories)
      .innerJoin(stories, eq(stories.id, story_categories.story_id))
      .where(eq(story_categories.category_id, id))
      .orderBy(asc(stories.title));
    return { category, stories: linked };
  });
}

/** /admin/series: todas as séries (inclui não publicadas), com `published_stories` (lançadas), `total_stories` (todas) e o dono. */
export async function getAdminSeries() {
  const admin = await requireAdmin();
  return withViewer(admin.id, async (tx) => {
    const rows = await tx.select().from(series_catalog).orderBy(asc(series_catalog.sort_order), asc(series_catalog.title));
    const totals = await tx
      .select({ series_id: series_stories.series_id, total: sql<number>`count(*)::int` })
      .from(series_stories)
      .groupBy(series_stories.series_id);
    const byId = new Map(totals.map((t) => [t.series_id, Number(t.total)]));
    return rows.map((r) => ({ ...r, total_stories: byId.get(r.id) ?? 0 }));
  });
}

/**
 * Uma série para edição: linha completa, as histórias dela em ordem (`stories`, com `position`) e as histórias que
 * ainda não estão em nenhuma série (`availableStories`; uma história só pode estar em uma série). null se não existir.
 */
export async function getAdminSeriesDetail(id: string) {
  const admin = await requireAdmin();
  if (!UUID_RE.test(id)) return null;
  return withViewer(admin.id, async (tx) => {
    const [series] = await tx.select().from(series_catalog).where(eq(series_catalog.id, id)).limit(1);
    if (!series) return null;
    const linked = await tx
      .select({
        story_id: series_stories.story_id,
        position: series_stories.position,
        title: stories.title,
        slug: stories.slug,
        status: stories.status,
        publish_at: stories.publish_at,
        cover_path: stories.cover_path,
      })
      .from(series_stories)
      .innerJoin(stories, eq(stories.id, series_stories.story_id))
      .where(eq(series_stories.series_id, id))
      .orderBy(asc(series_stories.position));
    const availableStories = await tx
      .select({ id: stories.id, slug: stories.slug, title: stories.title, status: stories.status, publish_at: stories.publish_at })
      .from(stories)
      .where(sql`not exists (select 1 from public.series_stories ss where ss.story_id = ${stories.id})`)
      .orderBy(asc(stories.title));
    return { series, stories: linked, availableStories };
  });
}

/** A história está salva na biblioteca da pessoa? */
export async function getLibraryEntry(viewerId: string, storyId: string): Promise<boolean> {
  const [row] = await withViewer(viewerId, (tx) =>
    tx
      .select({ story_id: library_entries.story_id })
      .from(library_entries)
      .where(and(eq(library_entries.user_id, viewerId), eq(library_entries.story_id, storyId)))
      .limit(1),
  );
  return Boolean(row);
}

export type StoryProgress = {
  /** Fração do texto COMPLETO (0–1). Portável entre idiomas (os blocos são alinhados 1:1). */
  position: number;
  /** Segundos na narração de `audioLanguage`. Com `audioLang` diferente de `audioLanguage`, vem 0: reconverta pela fração (`position`). */
  audioSeconds: number;
  /** Idioma da narração a que o valor GRAVADO de audioSeconds se refere (o original da história quando nunca ouviu em outro). */
  audioLanguage: string;
  updatedAt: string;
};

/**
 * Onde a pessoa parou: `position` = fração do texto COMPLETO (0–1), vale em qualquer idioma; `audioSeconds` só vale na
 * narração do mesmo idioma. Passe `audioLang` (o idioma da narração que vai tocar): se for outro, `audioSeconds` vem 0.
 */
export async function getProgress(viewerId: string, storyId: string, audioLang?: string): Promise<StoryProgress | null> {
  const [data] = await withViewer(viewerId, (tx) =>
    tx
      .select({
        position: reading_progress.position,
        audio_seconds: reading_progress.audio_seconds,
        audio_language: reading_progress.audio_language,
        updated_at: reading_progress.updated_at,
        original_language: stories.original_language,
      })
      .from(reading_progress)
      .innerJoin(stories, eq(stories.id, reading_progress.story_id))
      .where(and(eq(reading_progress.user_id, viewerId), eq(reading_progress.story_id, storyId)))
      .limit(1),
  );
  if (!data) return null;
  const audioLanguage = data.audio_language ?? data.original_language;
  return {
    position: Number(data.position),
    audioSeconds: audioLang && audioLang !== audioLanguage ? 0 : Number(data.audio_seconds),
    audioLanguage,
    updatedAt: data.updated_at,
  };
}

/**
 * Biblioteca: histórias salvas + as que a pessoa começou a ler/ouvir, com o acesso atual de cada uma. Com `lang`, os
 * textos vêm no idioma (cada item cai no original se não tem texto nele: a biblioteca não esconde o que a pessoa salvou).
 */
export async function getLibrary(viewer: Viewer, lang?: string) {
  return withViewer(viewer.id, async (tx) => {
    const entries = await tx
      .select({ story_id: library_entries.story_id, followed_at: library_entries.followed_at })
      .from(library_entries)
      .where(eq(library_entries.user_id, viewer.id));
    const progress = await tx
      .select({
        story_id: reading_progress.story_id,
        position: reading_progress.position,
        audio_seconds: reading_progress.audio_seconds,
        audio_language: reading_progress.audio_language,
        updated_at: reading_progress.updated_at,
      })
      .from(reading_progress)
      .where(eq(reading_progress.user_id, viewer.id))
      .orderBy(desc(reading_progress.updated_at));

    const ids = [...new Set([...entries.map((e) => e.story_id), ...progress.map((p) => p.story_id)])];
    if (!ids.length) return [];

    const rows = await tx.select().from(story_catalog).where(inArray(story_catalog.id, ids));
    // Mesmo formato do getCatalog: story.tags = [{ slug, name, kind }] (estrelinhas de intensidade nos cards).
    const tagMap = await tagsByStory(tx, ids, lang);
    const items = (await localizeStories(tx, rows, lang)).map((r) => {
      const story = { ...r, tags: tagMap.get(r.id) ?? [] };
      return { story, access: accessFor(viewer, story) };
    });

    // Fração da amostra só para quem está na amostra: uma chamada para todas (mesma conta de story_sample).
    const sampleIds = items.filter((i) => i.access.level === "sample").map((i) => i.story.id);
    const ratios = new Map<string, number>();
    if (sampleIds.length) {
      const { rows: ratioRows } = await tx.execute<{ story_id: string; sample_ratio: number }>(
        sql`select story_id, sample_ratio from public.story_sample_ratios(array[${sql.join(sampleIds.map((id) => sql`${id}`), sql`, `)}]::uuid[], ${lang ?? null}::text)`,
      );
      for (const row of ratioRows) if (Number(row.sample_ratio) > 0) ratios.set(row.story_id, Number(row.sample_ratio));
    }

    return items
      .map(({ story, access }) => {
        const entry = entries.find((e) => e.story_id === story.id) ?? null;
        const prog = progress.find((p) => p.story_id === story.id) ?? null;
        return {
          story,
          saved: Boolean(entry),
          savedAt: entry?.followed_at ?? null,
          progress: prog
            ? {
                position: Number(prog.position),
                audioSeconds: Number(prog.audio_seconds),
                audioLanguage: prog.audio_language ?? story.original_language,
                updatedAt: prog.updated_at,
              }
            : null,
          access,
          /** Só quando `access.level === "sample"`: fração (0–1) do texto completo coberta pela amostra; senão null. */
          sampleRatio: access.level === "sample" ? (ratios.get(story.id) ?? null) : null,
          lastActivity: prog?.updated_at ?? entry?.followed_at ?? "",
        };
      })
      .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
  });
}

export type LibraryItem = Awaited<ReturnType<typeof getLibrary>>[number];

// --- Admin: histórias ------------------------------------------------------------------

/**
 * Uma história para edição: linha completa, texto, prévia da amostra (espelho do banco), mídias,
 * janelas de grátis do mês (histórico + agendadas) e o elenco.
 */
export async function getAdminStory(id: string) {
  const admin = await requireAdmin();
  const db = await withViewer(admin.id, async (tx) => {
    const [story] = await tx.select().from(stories).where(eq(stories.id, id)).limit(1);
    const [content] = await tx
      .select({ body: story_contents.body, sample: story_contents.sample, updated_at: story_contents.updated_at })
      .from(story_contents)
      .where(eq(story_contents.story_id, id))
      .limit(1);
    const assets = await tx.select().from(story_assets).where(eq(story_assets.story_id, id)).orderBy(asc(story_assets.created_at));
    const windows = await tx.select().from(monthly_free_stories).where(eq(monthly_free_stories.story_id, id)).orderBy(desc(monthly_free_stories.starts_at));
    const tagLinks = await tx.select({ tag_id: story_tags.tag_id }).from(story_tags).where(eq(story_tags.story_id, id));
    const categoryLinks = await tx.select({ category_id: story_categories.category_id }).from(story_categories).where(eq(story_categories.story_id, id));
    const [seriesLink] = await tx.select({ series_id: series_stories.series_id, position: series_stories.position }).from(series_stories).where(eq(series_stories.story_id, id)).limit(1);
    const cast = await loadStoryCast(tx, id);
    const { rows: hashRows } = await tx.execute<{ h: string | null }>(sql`select md5(body) as h from public.story_contents where story_id = ${id}::uuid`);
    const translations = await tx.select().from(story_translations).where(eq(story_translations.story_id, id)).orderBy(asc(story_translations.language));
    return { story, content, assets, windows, tagLinks, categoryLinks, seriesLink: seriesLink ?? null, cast, sourceHash: hashRows[0]?.h ?? null, translations };
  });
  const { story, content, assets, windows, tagLinks, categoryLinks, seriesLink, cast, sourceHash, translations } = db;
  if (!story) return null;
  const body = content?.body ?? "";
  // URLs assinadas (1 h) das mídias da história e das narrações (original e traduções), para prévia e players do admin (admin tem acesso completo).
  const paths = [...assets.map((a) => a.path), ...(story.narration_path ? [story.narration_path] : []), ...translations.flatMap((t) => (t.narration_path ? [t.narration_path] : []))];
  const mediaUrls: Record<string, string> = Object.fromEntries(await signStoryMedia(paths));
  return {
    story,
    /** "story" ou "anonymous"; pessoa do texto; assinatura (só no anônimo) e a personagem que narra (para o formulário do admin). */
    format: story.format as "story" | "anonymous",
    pointOfView: story.point_of_view as "third" | "first",
    /** Época do cenário (lib/eras.ts) e público-alvo (30 | 40 | 50 | null) para o formulário do admin (campos `era` e `audience_min_age`). */
    era: normalizeEra(story.era),
    audienceMinAge: parseAudienceMinAge(story.audience_min_age),
    signature: storySignature(story),
    narratorCharacterId: story.narrator_character_id,
    tagIds: tagLinks.map((t) => t.tag_id),
    /** Ids das categorias da história (checkboxes do formulário). */
    categoryIds: categoryLinks.map((c) => c.category_id),
    /** Série da história (id e posição) ou null. */
    seriesLink,
    body,
    /** Amostra calculada pelo banco (a que a leitora grátis recebe). */
    sample: content?.sample ?? "",
    sampleRatio: sampleCut(body).ratio,
    textUpdatedAt: content?.updated_at ?? null,
    assets,
    /** path no Storage → URL assinada (assets e narração). */
    mediaUrls,
    freeWindows: windows,
    cast,
    /** md5 do texto original agora (compare com `translations[].source_hash`). */
    sourceHash,
    /**
     * Traduções da história (metadados, sem o corpo; ver `getAdminStoryTranslation`), por idioma: texto pronto
     * (`text_ready`), narração (`narration_path` + URL assinada em `mediaUrls`) e `outdated` = o original mudou depois
     * da tradução (source_hash diferente do md5 do original atual).
     */
    translations: translations.map((t) => ({ ...t, outdated: Boolean(t.source_hash && sourceHash && t.source_hash !== sourceHash) })),
  };
}

/** Admin: uma tradução da história para revisar/editar: metadados, corpo, amostra do idioma e tempos da narração. null se não existe. */
export async function getAdminStoryTranslation(storyId: string, language: string) {
  const admin = await requireAdmin();
  if (!UUID_RE.test(storyId)) return null;
  const data = await withViewer(admin.id, async (tx) => {
    const [meta] = await tx
      .select()
      .from(story_translations)
      .where(and(eq(story_translations.story_id, storyId), eq(story_translations.language, language)))
      .limit(1);
    if (!meta) return null;
    const [content] = await tx
      .select({ body: story_translation_contents.body, sample: story_translation_contents.sample, paragraph_seconds: story_translation_contents.paragraph_seconds, updated_at: story_translation_contents.updated_at })
      .from(story_translation_contents)
      .where(and(eq(story_translation_contents.story_id, storyId), eq(story_translation_contents.language, language)))
      .limit(1);
    const { rows } = await tx.execute<{ h: string | null }>(sql`select md5(body) as h from public.story_contents where story_id = ${storyId}::uuid`);
    return { meta, content: content ?? null, sourceHash: rows[0]?.h ?? null };
  });
  if (!data) return null;
  const narrationUrl = data.meta.narration_path ? ((await signStoryMedia([data.meta.narration_path])).get(data.meta.narration_path) ?? null) : null;
  return {
    meta: data.meta,
    body: data.content?.body ?? "",
    /** Amostra calculada pelo banco sobre o texto traduzido (a que a leitora grátis recebe neste idioma). */
    sample: data.content?.sample ?? "",
    paragraphSeconds: data.content?.paragraph_seconds ?? null,
    textUpdatedAt: data.content?.updated_at ?? null,
    narrationUrl,
    outdated: Boolean(data.meta.source_hash && data.sourceHash && data.meta.source_hash !== data.sourceHash),
  };
}

/** Admin: traduções de uma categoria, série, personagem ou tag (todas as línguas), para a tela de "Traduções". */
export async function getAdminTaxonomyTranslations(kind: "category" | "series" | "character" | "tag", id: string) {
  const admin = await requireAdmin();
  if (!UUID_RE.test(id)) return [];
  return withViewer(admin.id, async (tx) => {
    switch (kind) {
      case "category":
        return tx.select().from(category_translations).where(eq(category_translations.category_id, id)).orderBy(asc(category_translations.language));
      case "series":
        return tx.select().from(series_translations).where(eq(series_translations.series_id, id)).orderBy(asc(series_translations.language));
      case "character":
        return tx.select().from(character_translations).where(eq(character_translations.character_id, id)).orderBy(asc(character_translations.language));
      case "tag":
        return tx.select().from(tag_translations).where(eq(tag_translations.tag_id, id)).orderBy(asc(tag_translations.language));
    }
  });
}

/** Janelas de grátis do mês (todas as histórias), mais recentes primeiro, com o título. */
export async function getFreeMonthWindows() {
  const admin = await requireAdmin();
  const rows = await withViewer(admin.id, (tx) =>
    tx
      .select({
        id: monthly_free_stories.id,
        story_id: monthly_free_stories.story_id,
        starts_at: monthly_free_stories.starts_at,
        ends_at: monthly_free_stories.ends_at,
        created_at: monthly_free_stories.created_at,
        title: stories.title,
        slug: stories.slug,
      })
      .from(monthly_free_stories)
      .leftJoin(stories, eq(stories.id, monthly_free_stories.story_id))
      .orderBy(desc(monthly_free_stories.starts_at)),
  );
  return rows.map(({ title, slug, ...w }) => ({ ...w, stories: title !== null && slug !== null ? { title, slug } : null }));
}

// --- Admin: leituras das telas (sem escrita; escrita/geração é lib/actions/*) ------------------

/** /admin: todas as histórias (rascunhos e agendadas inclusive), mais recentes primeiro. */
export async function getAdminStoryList() {
  return withSessionDb(async (tx) => {
    const rows = await tx.select().from(story_catalog).orderBy(desc(story_catalog.created_at));
    const tagMap = await tagsByStory(
      tx,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({ ...r, tags: tagMap.get(r.id) ?? [] }));
  });
}

/** /admin/gerar: tags escolhíveis no formulário e as últimas 10 gerações (com o título da história). */
export async function getGenerationOverview(tagKinds: readonly TagRow["kind"][]) {
  return withSessionDb(async (tx) => {
    const tagRows = await tx
      .select({ slug: tags.slug, name: tags.name, kind: tags.kind })
      .from(tags)
      .where(inArray(tags.kind, [...tagKinds]))
      .orderBy(asc(tags.sort_order));
    const jobRows = await tx
      .select({
        id: generation_jobs.id,
        theme: generation_jobs.theme,
        status: generation_jobs.status,
        created_at: generation_jobs.created_at,
        cost_usd: generation_jobs.cost_usd,
        settings: generation_jobs.settings,
        title: stories.title,
      })
      .from(generation_jobs)
      .leftJoin(stories, eq(stories.id, generation_jobs.story_id))
      .orderBy(desc(generation_jobs.created_at))
      .limit(10);
    return { tagRows, jobs: jobRows.map(({ title, ...j }) => ({ ...j, stories: title !== null ? { title } : null })) };
  });
}

/** /admin/gerar/[id]: a geração (com a história), as etapas e o elenco ligado à história. null se não existir/visível. */
export async function getGenerationJob(id: string) {
  return withSessionDb(async (tx) => {
    const [row] = await tx
      .select({
        job: generation_jobs,
        story: {
          id: stories.id,
          slug: stories.slug,
          title: stories.title,
          tagline: stories.tagline,
          cover_path: stories.cover_path,
          cover_alt: stories.cover_alt,
          status: stories.status,
        },
      })
      .from(generation_jobs)
      .leftJoin(stories, eq(stories.id, generation_jobs.story_id))
      .where(eq(generation_jobs.id, id))
      .limit(1);
    if (!row) return null;
    const steps = await tx.select().from(generation_steps).where(eq(generation_steps.job_id, id)).orderBy(asc(generation_steps.position));
    const links = row.job.story_id
      ? await tx
          .select({
            role: story_characters.role,
            id: characters.id,
            name: characters.name,
            slug: characters.slug,
            status: characters.status,
            kind: characters.kind,
          })
          .from(story_characters)
          .innerJoin(characters, eq(characters.id, story_characters.character_id))
          .where(eq(story_characters.story_id, row.job.story_id))
      : [];
    return {
      job: { ...row.job, stories: row.story && row.story.id ? row.story : null },
      steps,
      castLinks: links.map(({ role, ...c }) => ({ role, characters: c })),
    };
  });
}

/** Títulos de histórias por id (ex.: histórias ligadas a uma personagem no admin). */
export async function getStoryTitles(ids: string[]) {
  if (!ids.length) return [];
  return withSessionDb((tx) => tx.select({ id: stories.id, title: stories.title }).from(stories).where(inArray(stories.id, ids)));
}

/**
 * Imagens do modo ouvir de uma história (cena, íntimas e extras) em ordem de aparição, para o admin editar. Sem
 * assinar nada: devolve o arquivo (`path`, interno) e a posição. Roda como o admin (RLS).
 */
export async function loadListenImageLayout(tx: Tx, storyId: string) {
  const [content] = await tx.select({ body: story_contents.body, listen_plan: story_contents.listen_plan }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
  if (!content) return [];
  const assets = await tx
    .select({ id: story_assets.id, kind: story_assets.kind, path: story_assets.path })
    .from(story_assets)
    .where(and(eq(story_assets.story_id, storyId), inArray(story_assets.kind, ["image", "intimate_image", "listen_image"])));
  return layoutListenImages(content.body ?? "", assets, parseListenPlan(content.listen_plan)?.images ?? []);
}

/**
 * Admin: as imagens do modo ouvir da história com URL assinada (1 h), em ordem de aparição, cada uma com o parágrafo
 * que ilustra. A assinatura passa por `signStoryMediaFor` (checa `readable_story_media` no banco como o admin);
 * imagem sem URL liberada fica de fora.
 */
export async function getListenImagesForAdmin(storyId: string): Promise<AdminListenImage[]> {
  const admin = await requireAdmin();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storyId)) return [];
  const layout = await withViewer(admin.id, (tx) => loadListenImageLayout(tx, storyId));
  if (!layout.length) return [];
  const urls = await signStoryMediaFor(admin.id, layout.map((i) => i.path));
  return layout.flatMap(({ path, ...image }) => {
    const url = urls.get(path);
    return url ? [{ ...image, url }] : [];
  });
}

/** Um trecho do ambiente como o admin o vê (painel de som ambiente). */
export type AdminAmbientTrack = {
  assetId: string;
  label: string;
  /** Prompt enviado ao modelo de som (inglês). */
  prompt: string;
  /** Parágrafos na numeração de storyParagraphs (ambos inclusive), já relocalizados no texto atual. */
  startParagraph: number;
  endParagraph: number;
  /** Segundos da narração atual (null sem narração); `estimated` = proporcionais ao texto. */
  startSeconds: number | null;
  endSeconds: number | null;
  estimated: boolean;
  /** URL assinada (1 h) da faixa; null se o arquivo não pôde ser assinado. */
  url: string | null;
};

/** Ambiente da história para o admin: por trecho (`tracks`) e/ou a faixa única de antes/upload manual (`legacyUrl`). */
export type AdminAmbient = {
  /** Trechos em ordem; null = a história não tem plano por trecho. */
  tracks: AdminAmbientTrack[] | null;
  /** Faixa única (kind 'ambient', histórias antigas e upload manual), com URL assinada; null se não há. */
  legacyUrl: string | null;
  /** Parágrafos do texto atual. */
  paragraphs: number;
};

/**
 * Admin: o som ambiente da história — trechos do plano (rótulo, parágrafos, segundos, prompt e URL assinada de
 * cada faixa) e a faixa única legada. A assinatura passa por `signStoryMediaFor` (checa `readable_story_media` no
 * banco como o admin). Roda como o admin (RLS).
 */
export async function getAmbientForAdmin(storyId: string): Promise<AdminAmbient> {
  const admin = await requireAdmin();
  const empty: AdminAmbient = { tracks: null, legacyUrl: null, paragraphs: 0 };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storyId)) return empty;
  const data = await withViewer(admin.id, async (tx) => {
    const [content] = await tx
      .select({ body: story_contents.body, listen_plan: story_contents.listen_plan, ambient_plan: story_contents.ambient_plan })
      .from(story_contents)
      .where(eq(story_contents.story_id, storyId))
      .limit(1);
    const assets = await tx
      .select({ id: story_assets.id, kind: story_assets.kind, path: story_assets.path, created_at: story_assets.created_at })
      .from(story_assets)
      .where(and(eq(story_assets.story_id, storyId), inArray(story_assets.kind, ["ambient", "ambient_scene"])));
    const [story] = await tx.select({ narration_path: stories.narration_path, narration_seconds: stories.narration_seconds }).from(stories).where(eq(stories.id, storyId)).limit(1);
    return { content, assets, story };
  });
  if (!data.content) return empty;
  const urls = await signStoryMediaFor(admin.id, data.assets.map((a) => a.path));
  const byId = new Map(data.assets.filter((a) => a.kind === "ambient_scene").map((a) => [a.id.toLowerCase(), a.path] as const));
  const paragraphs = storyParagraphs(data.content.body);
  const resolved = resolveAmbientTracks(data.content.ambient_plan, paragraphs, {
    listenPlan: data.content.listen_plan,
    narrationSeconds: data.story?.narration_path ? (data.story.narration_seconds ?? null) : null,
    isAvailable: (id) => byId.has(id),
  });
  const legacy = data.assets.filter((a) => a.kind === "ambient").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    tracks: resolved?.map((t) => ({ ...t, url: urls.get(byId.get(t.assetId.toLowerCase())!) ?? null })) ?? null,
    legacyUrl: legacy ? (urls.get(legacy.path) ?? null) : null,
    paragraphs: paragraphs.length,
  };
}

/** Admin: modelos da Venice que servem para "Editar imagem" (cache de 10 min; lista fixa se a API falhar). */
export async function getImageEditModelsForAdmin(): Promise<ImageEditModel[]> {
  await requireAdmin();
  return getImageEditModels();
}

/** Uma imagem de referência de pose de um ato, como o admin a vê. */
export type ActReferenceView = {
  id: string;
  /** URL assinada (1 h) do arquivo privado; só existe depois de checar admin. */
  url: string;
  /** ISO 8601. */
  createdAt: string;
};

/** Um ato da cena íntima com as suas imagens de referência (até MAX_ACT_REFERENCES). */
export type ActWithReferences = {
  id: string;
  label: string;
  group: ActGroup;
  references: ActReferenceView[];
};

/**
 * Admin: todos os atos (ordem do catálogo `ACTS`), cada um com as imagens de referência de pose (da mais antiga para a
 * mais nova), com URL assinada de 1 h. Referência sem URL (arquivo sumiu do Storage) fica de fora da lista.
 */
export async function getActReferencesForAdmin(): Promise<ActWithReferences[]> {
  const admin = await requireAdmin();
  const rows = await withViewer(admin.id, (tx) =>
    tx.select({ id: act_references.id, act_id: act_references.act_id, path: act_references.path, created_at: act_references.created_at }).from(act_references).orderBy(asc(act_references.position), asc(act_references.created_at)),
  );
  const urls = rows.length ? await storage("act-references").signedUrls(rows.map((r) => r.path), SIGNED_URL_TTL_SECONDS) : new Map<string, string>();
  return ACTS.map((act) => ({
    id: act.id,
    label: act.label,
    group: act.group,
    references: rows.flatMap((r) => {
      const url = urls.get(r.path);
      return r.act_id === act.id && url ? [{ id: r.id, url, createdAt: r.created_at }] : [];
    }),
  }));
}

// --- Prazer Guiado ---------------------------------------------------------------------------
//
// Leitura com o papel da pessoa (RLS). Login obrigatório (visitante nunca lê nada do Prazer Guiado). Premium/admin e a conta
// grátis com a sessão grátis disponível leem o catálogo completo; quem já usou a sessão grátis só vê a narradora, os atos
// publicados (nome, móveis), os títulos das músicas e as introduções. Os arquivos (imagens, áudios, músicas) só saem por URL
// assinada (lib/guided-media.ts) e quem monta a sessão é startGuidedSession (lib/actions/guided.ts).

export type GuidedNarratorView = { id: string; name: string; description: string; avatarUrl: string | null; avatarAlt: string | null; isDefault: boolean };

/**
 * Estado de acesso ao Prazer Guiado de quem olha (`viewer` nulo = visitante). Só lê o banco quando há conta.
 */
export async function getGuidedAccess(): Promise<{ access: GuidedAccess }> {
  const viewer = await getViewer();
  if (!viewer) return { access: "signed_out" };
  const state = await withViewer(viewer.id, async (tx) => {
    const { rows } = await tx.execute<{ access: string }>(sql`select public.guided_access() as access`);
    return { access: guidedAccessFromDb(rows[0]?.access) };
  });
  // Sem idade confirmada ('none'): nada liberado; a tela pede a confirmação (isAdult) e trata como conta grátis sem cota.
  return { access: state.access === "none" ? "free_used" : state.access };
}

/**
 * Dados da tela de escolha do Prazer Guiado (/prazer-guiado; login obrigatório). `guidedAccess`: "premium" (ilimitado) |
 * "free_available" (conta grátis que ainda não usou a sua única sessão completa: mostrar "1 sessão grátis" e o formulário) |
 * "free_used" (já usou: mostrar o convite para /assinatura em vez do formulário;, sem retomada) | "signed_out" (só se `getGuidedAccess` for usado sem conta).
 * `locked` (obsoleto) = `guidedAccess === "free_used"`. `available.furniture[id]` = quantos atos publicados com
 * ilustração cabem naquele móvel (0 = pode esconder/desabilitar). `music.ready` = tem áudio. `isAdult` false: a tela
 * deve pedir a confirmação de idade (startGuidedSession recusa). `narrators` traz SÓ a narradora padrão publicada (as falas
 * são gravadas na voz dela; escolher outra narradora não existe ainda).
 */
export async function getGuidedSetup() {
  const viewer = await requireViewer();
  const data = await withViewer(viewer.id, async (tx) => {
    const { rows } = await tx.execute<{ access: string }>(sql`select public.guided_access() as access`);
    const narrators = await loadGuidedNarrators(tx);
    const acts = await tx.select().from(guided_acts).where(eq(guided_acts.published, true));
    const music = await tx
      .select({ id: guided_music.id, title: guided_music.title, audio: guided_music.audio_path })
      .from(guided_music)
      .where(eq(guided_music.published, true))
      .orderBy(asc(guided_music.position));
    return { dbAccess: guidedAccessFromDb(rows[0]?.access), narrators, acts, music };
  });
  const guidedAccess: GuidedAccess = data.dbAccess === "none" ? "free_used" : data.dbAccess;
  const ready = data.acts.filter((a) => a.phase === "ato" && a.image_path).map(toCatalogAct);
  const countFor = (furniture: string) => ready.filter((a) => actFits(a, { furniture: [furniture] as never, exclude: [], toys: [] })).length;
  return {
    guidedAccess,
    /** Obsoleto: use `guidedAccess`. */
    locked: guidedAccess === "free_used",
    isAdult: viewer.isAdult,
    isPremium: viewer.hasPremium,
    // Só uma voz narra as falas (a da narradora padrão): até haver falas por narradora, a tela recebe só ela.
    narrators: (data.narrators.filter((n) => n.is_default).length ? data.narrators.filter((n) => n.is_default) : data.narrators.slice(0, 1)).map(
      (n): GuidedNarratorView => ({ id: n.id, name: n.name, description: n.description, avatarUrl: characterAvatarUrl(n.avatar_path), avatarAlt: n.avatar_alt, isDefault: n.is_default }),
    ),
    /** Sempre false por ora (uma só voz de narração); `narrators` tem no máximo 1. */
    canChooseNarrator: false as boolean,
    couples: GUIDED_COUPLES,
    furniture: GUIDED_FURNITURE.map((f) => ({ ...f, acts: countFor(f.id) })),
    restrictions: GUIDED_RESTRICTIONS,
    toys: GUIDED_TOYS,
    levels: GUIDED_LEVELS,
    durations: GUIDED_DURATIONS,
    music: data.music.map((m) => ({ id: m.id, title: m.title, ready: Boolean(m.audio) })),
    actsReady: ready.length,
    defaults: DEFAULT_GUIDED_OPTIONS,
  };
}

export type GuidedAdminLine = {
  id: string;
  actId: string | null;
  kind: InferSelectModel<typeof guided_lines>["kind"];
  level: GuidedLevel;
  toy: string | null;
  text: string;
  published: boolean;
  position: number;
  /** Áudio para o admin escutar: o da fala inteira ou, com marca de música, o da 1ª parte falada. */
  audioUrl: string | null;
  /** Duração total (soma das partes faladas). */
  audioSeconds: number | null;
  /** Fala dividida por [playmusic]/[pausemusic]: uma entrada por parte (URL assinada); null = um arquivo só. */
  audioParts: { audioUrl: string | null; seconds: number; music: "play" | "pause" | null; text: string }[] | null;
  voice: string | null;
  /** Áudio gravado com outra voz que não a da narradora padrão atual. */
  staleVoice: boolean;
  /** Como o TTS entrega a fala: "auto" (pelo tipo), "soft" ou "plain". */
  delivery: "auto" | "soft" | "plain";
  /** Versão do estilo do texto: 1 = antes do estilo de conversa natural (regerar), 2 = atual (GUIDED_STYLE_VERSION). */
  styleVersion: number;
};

async function adminLines(adminId: string, rows: InferSelectModel<typeof guided_lines>[], narratorVoice: string | null): Promise<GuidedAdminLine[]> {
  const partsOf = (r: InferSelectModel<typeof guided_lines>) => parseAudioParts(r.audio_parts);
  const urls = await signGuidedMediaFor(
    adminId,
    rows.flatMap((r) => [...(r.audio_path ? [r.audio_path] : []), ...(partsOf(r)?.flatMap((p) => (p.path ? [p.path] : [])) ?? [])]),
  );
  return rows.map((r) => ({
    id: r.id,
    actId: r.act_id,
    kind: r.kind,
    level: r.level,
    toy: r.toy,
    text: r.text,
    published: r.published,
    position: r.position,
    audioUrl: r.audio_path ? (urls.get(r.audio_path) ?? null) : null,
    audioSeconds: r.audio_seconds === null ? null : Number(r.audio_seconds),
    audioParts: partsOf(r)?.map((p) => ({ audioUrl: p.path ? (urls.get(p.path) ?? null) : null, seconds: p.seconds, music: p.music, text: p.text })) ?? null,
    voice: r.voice,
    staleVoice: Boolean(r.audio_path && narratorVoice && r.voice !== narratorVoice),
    delivery: r.delivery,
    styleVersion: r.style_version,
  }));
}

/**
 * /admin/prazer-guiado: passos de aquecimento e atos (em ordem, com status por nível), resumo do banco geral, músicas e
 * narradoras. `levels[n]`: `total` falas, `withAudio`, `published`, `ready` (entra na sessão: imagem + instrução e, nos
 * atos, incentivo com áudio; ainda depende de publicar ato e falas).
 */
export async function getGuidedAdminOverview() {
  const admin = await requireAdmin();
  const data = await withViewer(admin.id, async (tx) => ({
    acts: await tx.select().from(guided_acts).orderBy(asc(guided_acts.position), asc(guided_acts.name)),
    lines: await tx.select().from(guided_lines),
    music: await tx.select().from(guided_music).orderBy(asc(guided_music.position)),
    narrators: await tx.select().from(guided_narrators).orderBy(asc(guided_narrators.sort_order), asc(guided_narrators.name)),
    narrator: await loadDefaultNarrator(tx),
  }));
  // Falas gerais `final` antigas ficam no banco, mas o plano não as usa mais: não entram nas contagens.
  data.lines = data.lines.filter((l) => l.act_id || l.kind !== "final");
  const lines = data.lines.map(toCatalogLine);
  const urls = await signGuidedMediaFor(admin.id, [
    ...data.acts.flatMap((a) => (a.image_path ? [a.image_path] : [])),
    ...data.music.flatMap((m) => (m.audio_path ? [m.audio_path] : [])),
  ]);
  const levelStatus = (act: InferSelectModel<typeof guided_acts>, level: GuidedLevel) => {
    const r = actReadiness(toCatalogAct(act), lines, level);
    const published = data.lines.filter((l) => l.act_id === act.id && l.level === level && l.published).length;
    // Falas do ato geradas antes do estilo de conversa natural (o admin as regera com "Gerar falas", substituindo).
    const oldStyle = data.lines.filter((l) => l.act_id === act.id && l.level === level && l.style_version < GUIDED_STYLE_VERSION).length;
    return { ...r, published, oldStyle };
  };
  const poolStatus = (level: GuidedLevel) =>
    Object.fromEntries(
      GUIDED_POOL_KINDS.map((kind) => {
        const mine = data.lines.filter((l) => !l.act_id && l.level === level && l.kind === kind);
        return [
          kind,
          {
            total: mine.length,
            withAudio: mine.filter((l) => l.audio_path).length,
            published: mine.filter((l) => l.published).length,
            oldStyle: mine.filter((l) => l.style_version < GUIDED_STYLE_VERSION).length,
          },
        ];
      }),
    ) as Record<GuidedPoolKind, { total: number; withAudio: number; published: number; oldStyle: number }>;
  const voice = data.narrator?.voice ?? null;
  return {
    acts: data.acts.map((a) => ({
      id: a.id,
      slug: a.slug,
      name: a.name,
      phase: a.phase,
      category: a.category,
      published: a.published,
      position: a.position,
      furniture: a.furniture,
      tags: a.tags,
      toys: a.toys,
      imageUrl: a.image_path ? (urls.get(a.image_path) ?? null) : null,
      levels: { 1: levelStatus(a, 1), 2: levelStatus(a, 2) },
    })),
    pool: { 1: poolStatus(1), 2: poolStatus(2) },
    music: data.music.map((m) => ({
      id: m.id,
      title: m.title,
      prompt: m.prompt,
      model: m.model,
      seconds: m.seconds,
      published: m.published,
      position: m.position,
      /** Pedido na fila da Venice (a tela retoma o polling com checkGuidedMusic). */
      generating: Boolean(m.queue_id),
      audioUrl: m.audio_path ? (urls.get(m.audio_path) ?? null) : null,
    })),
    narrators: data.narrators.map((n) => ({ ...n, speed: Number(n.speed), avatarUrl: characterAvatarUrl(n.avatar_path) })),
    linesWithoutAudio: data.lines.filter((l) => !l.audio_path).length,
    linesWithStaleVoice: data.lines.filter((l) => l.audio_path && voice && l.voice !== voice).length,
    /** Falas geradas antes do estilo de conversa natural (style_version < GUIDED_STYLE_VERSION): vale regerar. */
    linesOldStyle: data.lines.filter((l) => l.style_version < GUIDED_STYLE_VERSION).length,
    styleVersion: GUIDED_STYLE_VERSION,
  };
}

/** /admin/prazer-guiado/[id]: o ato completo, as falas dos dois níveis (com áudio assinado) e a ilustração. null se não existir. */
export async function getGuidedAdminAct(id: string) {
  const admin = await requireAdmin();
  if (!UUID_RE.test(id)) return null;
  const data = await withViewer(admin.id, async (tx) => {
    const [act] = await tx.select().from(guided_acts).where(eq(guided_acts.id, id)).limit(1);
    if (!act) return null;
    const lines = await tx.select().from(guided_lines).where(eq(guided_lines.act_id, id)).orderBy(asc(guided_lines.level), asc(guided_lines.kind), asc(guided_lines.position));
    return { act, lines, narrator: await loadDefaultNarrator(tx) };
  });
  if (!data) return null;
  const urls = await signGuidedMediaFor(admin.id, data.act.image_path ? [data.act.image_path] : []);
  const lines = await adminLines(admin.id, data.lines, data.narrator?.voice ?? null);
  return {
    act: { ...data.act, imageUrl: data.act.image_path ? (urls.get(data.act.image_path) ?? null) : null },
    lines: { 1: lines.filter((l) => l.level === 1), 2: lines.filter((l) => l.level === 2) },
  };
}

/** Aba "Falas gerais": introduções, transições, falas de brinquedo, preenchimento e pular, por nível (sem as `final` antigas). */
export async function getGuidedAdminPool() {
  const admin = await requireAdmin();
  const data = await withViewer(admin.id, async (tx) => ({
    lines: await tx.select().from(guided_lines).where(sql`${guided_lines.act_id} is null and ${guided_lines.kind} <> 'final'`).orderBy(asc(guided_lines.kind), asc(guided_lines.position)),
    narrator: await loadDefaultNarrator(tx),
  }));
  const lines = await adminLines(admin.id, data.lines, data.narrator?.voice ?? null);
  return { 1: lines.filter((l) => l.level === 1), 2: lines.filter((l) => l.level === 2) };
}
