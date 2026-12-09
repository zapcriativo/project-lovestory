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
  ilike,
  inArray,
  lte,
  or,
  sql,
  type InferSelectModel,
  type InferSelectViewModel,
  type SQL,
} from "drizzle-orm";
import { SIGNED_URL_TTL_SECONDS, signStoryMediaFor } from "@/lib/story-media";
import { getSession, getSessionUserId, hasSessionCookie, userIdFromSession } from "@/lib/auth-session";
import { stripControlChars } from "@/lib/sanitize";
import { storyAccess, type StoryAccess } from "@/lib/access";
import { ACTS, type ActGroup } from "@/lib/ai/acts";
import { storage } from "@/lib/storage";
import { withViewer, type Tx } from "@/lib/db/client";
import {
  act_references,
  categories,
  category_catalog,
  character_catalog,
  character_follows,
  character_members,
  characters,
  generation_jobs,
  generation_steps,
  library_entries,
  monthly_free_stories,
  profiles,
  reading_progress,
  series_catalog,
  series_stories,
  stories,
  story_assets,
  story_catalog,
  story_categories,
  story_characters,
  story_contents,
  story_tags,
  subscriptions,
  tags,
} from "@/lib/db/schema";
import { orderIntimateImages, sampleCut, storyParagraphs, type ReaderIntimateImage } from "@/lib/story-text";
import { resolveMainScene, type ReaderMainScene } from "@/lib/ai/intimate";
import { resolveAmbientTracks, type ReaderAmbientTrack } from "@/lib/ai/ambient";
import { buildListenReading, parseListenPlan, type ListenReading } from "@/lib/ai/listen";
import { layoutListenImages, type AdminListenImage } from "@/lib/ai/edit-image";

export type { ReaderIntimateImage };
import { couplesOfMembers, storyIdsByCharacter } from "@/lib/character-stories";
import { locateInSeries, numberVisibleParts } from "@/lib/series";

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

/** Quem está lendo, com tudo que a interface precisa para decidir cadeados. Cacheado por request. */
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

export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) {
    // Há token mas não há perfil/usuário (sessão órfã, ex.: conta apagada ou db:reset): o proxy acharia que
    // há sessão e devolveria /entrar para cá. /auth/sair limpa os cookies e leva a /entrar uma vez só.
    redirect((await getSessionUserId()) || hasSessionCookie(await headers()) ? "/auth/sair" : "/entrar");
  }
  return viewer;
}

export async function requireAdmin(): Promise<Viewer> {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect("/descobrir");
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

async function loadTags(tx: Tx) {
  return tx.select().from(tags).orderBy(asc(tags.sort_order));
}

/** Visitante (anon) não tem permissão de leitura em nenhuma tabela de conteúdo: as leituras devolvem vazio/null sem ir ao banco. */
export const getTags = cache(async () => ((await getSessionUserId()) ? withSessionDb(loadTags) : []));

type TagLite = Pick<TagRow, "slug" | "name" | "kind">;

/** Tags de cada história (substitui o embed `story_tags(tags(...))` do PostgREST). */
async function tagsByStory(tx: Tx, storyIds: string[]) {
  const map = new Map<string, TagLite[]>();
  if (!storyIds.length) return map;
  const rows = await tx
    .select({ story_id: story_tags.story_id, slug: tags.slug, name: tags.name, kind: tags.kind })
    .from(story_tags)
    .innerJoin(tags, eq(tags.id, story_tags.tag_id))
    .where(inArray(story_tags.story_id, storyIds))
    .orderBy(asc(tags.sort_order), asc(tags.slug));
  for (const { story_id, ...tag } of rows) map.set(story_id, [...(map.get(story_id) ?? []), tag]);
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

/** Resumos visíveis (publicadas com ao menos uma história lançada) entre os ids dados, já ordenados como os círculos. */
async function visibleSummaries(tx: Tx, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx
    .select(summaryColumns)
    .from(character_catalog)
    .where(and(inArray(character_catalog.id, ids), eq(character_catalog.status, "published"), gt(character_catalog.published_stories, 0)));
  return sortCircles(rows);
}

async function loadCharacters(tx: Tx, { origin, protagonistsOnly = false }: { origin?: string; protagonistsOnly?: boolean }) {
  const conditions: (SQL | undefined)[] = [eq(character_catalog.status, "published"), gt(character_catalog.published_stories, 0)];
  if (protagonistsOnly) conditions.push(gt(character_catalog.protagonist_stories, 0));
  if (origin) conditions.push(arrayContains(character_catalog.origins, [origin.toUpperCase()]));
  const rows = await tx.select(summaryColumns).from(character_catalog).where(and(...conditions));
  return sortCircles(rows).map(toSummary);
}

/**
 * Personagens que as leitoras veem: publicadas e com ao menos uma história lançada.
 * `protagonistsOnly` (círculos do /descobrir): só quem é protagonista em ao menos uma
 * história lançada (coluna protagonist_stories da view, que filtra a visibilidade
 * explicitamente, então admin não vê protagonistas de rascunho/agendada).
 */
export async function getCharacters(opts: { origin?: string; protagonistsOnly?: boolean } = {}): Promise<CharacterSummary[]> {
  if (!(await getSessionUserId())) return [];
  return withSessionDb((tx) => loadCharacters(tx, opts));
}

/**
 * Origens das personagens visíveis, com quantas personagens (círculos) há em cada uma. Mais comuns primeiro.
 * Com `protagonistsOnly` (/descobrir) conta só os mesmos círculos de getCharacters({ protagonistsOnly: true }).
 */
export async function getOrigins({ protagonistsOnly = false }: { protagonistsOnly?: boolean } = {}): Promise<
  { code: string; count: number }[]
> {
  const characters = await getCharacters({ protagonistsOnly });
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
};

/** Personagens do elenco de cada história (só as visíveis), protagonistas primeiro. */
async function castByStory(tx: Tx, storyIds: string[]) {
  const result = new Map<string, StoryCastMember[]>();
  if (!storyIds.length) return result;
  const links = await tx
    .select({ story_id: story_characters.story_id, character_id: story_characters.character_id, role: story_characters.role })
    .from(story_characters)
    .where(inArray(story_characters.story_id, storyIds));
  const charIds = [...new Set(links.map((l) => l.character_id))];
  const rows = await visibleSummaries(tx, charIds);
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

/** Interseção de dois filtros de ids; null = "sem filtro" (não restringe). */
function intersectIds(a: Set<string> | null, b: Set<string> | null) {
  if (a && b) return new Set([...a].filter((id) => b.has(id)));
  return a ?? b;
}

async function loadCatalog(tx: Tx, viewer: Viewer | null, filters: CatalogFilters, only?: { storyIds: string[] }) {
  const conditions: (SQL | undefined)[] = [eq(story_catalog.status, "published"), lte(story_catalog.publish_at, new Date().toISOString())];
  if (filters.freeNow) conditions.push(eq(story_catalog.is_free_now, true));
  if (filters.alwaysFree) conditions.push(eq(story_catalog.always_free, true));
  if (filters.q) {
    const term = stripControlChars(filters.q).replace(/[%_,()\\]/g, " ").trim();
    if (term) {
      const pattern = `%${term}%`;
      conditions.push(or(ilike(story_catalog.title, pattern), ilike(story_catalog.synopsis, pattern), ilike(story_catalog.tagline, pattern)));
    }
  }

  let restrict = intersectIds(await storyIdsForCharacterFilters(tx, filters), await storyIdsForCategories(tx, filters.categories));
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

  const tagMap = await tagsByStory(tx, rows.map((r) => r.id));
  let list = rows.map((story) => ({ ...story, tags: tagMap.get(story.id) ?? [] }));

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

  const cast = await castByStory(tx, list.map((s) => s.id));
  return list.map((s) => ({ ...s, cast: (cast.get(s.id) ?? []) as CharacterSummary[], access: accessFor(viewer, s) }));
}

/**
 * Catálogo lançado (publicada e publish_at <= agora) com tags, elenco e o acesso da pessoa (`access`).
 * Filtros por tag são "E" entre tipos diferentes e "OU" dentro do mesmo tipo. Admin também só vê lançadas aqui.
 */
export async function getCatalog(filters: CatalogFilters = {}, only?: { storyIds: string[] }) {
  const viewer = await getViewer();
  if (!viewer) return [];
  return withViewer(viewer.id, (tx) => loadCatalog(tx, viewer, filters, only));
}

export type CatalogStory = Awaited<ReturnType<typeof loadCatalog>>[number];

/**
 * Página da história: metadados, tags, elenco e o acesso da pessoa. null quando ela não enxerga
 * (rascunho/agendada para leitoras; admin vê tudo). O texto vem de getStoryReading.
 * Cacheado por request (a página e o generateMetadata chamam os dois).
 */
export const getStoryBySlug = cache(async (rawSlug: string) => {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  if (!viewer) return null;
  return withViewer(viewer.id, async (tx) => {
    const [story] = await tx.select().from(story_catalog).where(eq(story_catalog.slug, slug)).limit(1);
    if (!story) return null;

    const cast = await castByStory(tx, [story.id]);
    const tagMap = await tagsByStory(tx, [story.id]);
    const kindOrder = { representation: 0, style: 1, intensity: 2 } as const;
    const access = accessFor(viewer, story);
    // Fração do texto completo que a amostra cobre (para mostrar o progresso relativo à amostra).
    let sampleRatio: number | null = null;
    if (access.level === "sample") {
      const ratio = Number((await tx.execute<{ sample_ratio: number }>(sql`select sample_ratio from public.story_sample(${story.id}::uuid)`)).rows[0]?.sample_ratio ?? 0);
      sampleRatio = ratio > 0 ? ratio : null;
    }
    return {
      story,
      tags: (tagMap.get(story.id) ?? []).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]),
      cast: cast.get(story.id) ?? [],
      access,
      /** Só quando `access.level === "sample"`: fração (0–1) do texto completo coberta pela amostra; senão null. */
      sampleRatio,
    };
  });
});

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

/** O que o banco entrega para a pessoa sobre o texto de uma história (antes de assinar URLs de mídia). */
export type StoryTextFromDb =
  | {
      mode: "full";
      content: { body: string; main_scene: unknown; listen_plan: unknown; ambient_plan: unknown };
      assets: StoryAssetRow[];
      story: { narration_path: string | null; narration_seconds: number | null } | null;
      inline: InlineImageRow[];
    }
  | { mode: "sample"; sample: string; ratio: number; inline: InlineImageRow[] };

/** Imagens no meio do texto que o banco libera para a pessoa da transação (RLS/papel dela). */
async function readInlineImages(tx: Tx, storyId: string): Promise<InlineImageRow[]> {
  const { rows } = await tx.execute<InlineImageRow>(
    sql`select asset_id, source, paragraph, intimate, path, locked from public.story_inline_images(${storyId}::uuid)`,
  );
  return rows.map((r) => ({ ...r, asset_id: String(r.asset_id).toLowerCase(), paragraph: Number(r.paragraph) }));
}

/**
 * Lê do banco, sob o RLS de `userId`, o texto que a pessoa pode ver: completo (RLS de story_contents) ou, se não,
 * a amostra (função story_sample). null = nada (visitante, não lançada). Separado de getStoryReading para
 * que a regra de acesso seja testável sem Storage.
 */
export async function readStoryTextFromDb(tx: Tx, storyId: string): Promise<StoryTextFromDb | null> {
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
    return { mode: "full", content, assets, story: story ?? null, inline: await readInlineImages(tx, storyId) };
  }
  const { rows } = await tx.execute<{ sample: string | null; sample_ratio: number }>(
    sql`select sample, sample_ratio from public.story_sample(${storyId}::uuid)`,
  );
  const row = rows[0];
  if (!row) return null;
  return { mode: "sample", sample: row.sample ?? "", ratio: Number(row.sample_ratio ?? 0), inline: await readInlineImages(tx, storyId) };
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
 * (`can_read_story_media` sob o papel dela; ver `lib/story-media.ts`): sem acesso completo, nada é devolvido.
 */
async function signStoryMedia(paths: string[], ttl = SIGNED_URL_TTL_SECONDS): Promise<Map<string, string>> {
  if (!paths.length) return new Map();
  return signStoryMediaFor(await getSessionUserId(), paths, ttl);
}

/**
 * O que a pessoa pode ler/ouvir agora. O banco decide (RLS em story_contents + story_sample + Storage):
 *  - "full": texto completo, mídias (URLs assinadas por 1h), narração, som ambiente, música da cena e onde a
 *    cena íntima principal começa/termina (parágrafos e segundos da narração);
 *  - "sample": amostra (~25%, sem áudio) e `ratio` = fração do texto completo que ela cobre; só as imagens comuns
 *    (não íntimas) que caem dentro dela, em `inlineImages`;
 *  - null: não pode ler nada (não lançada, sem conta).
 * Se a interface achava "full" mas o banco negou (ex.: grátis do mês acabou agora), cai para a amostra.
 */
export async function getStoryReading(storyId: string): Promise<StoryReading | null> {
  if (!(await getSessionUserId())) return null;
  const fromDb = await withSessionDb((tx) => readStoryTextFromDb(tx, storyId));
  if (!fromDb) return null;
  if (fromDb.mode === "sample") {
    // Amostra: só as imagens comuns dentro dela ganham URL (o banco confere de novo ao assinar); íntimas vêm trancadas.
    const signedSample = await signStoryMedia(fromDb.inline.flatMap((r) => (r.path && !r.locked ? [r.path] : [])));
    return { mode: "sample", body: fromDb.sample, ratio: fromDb.ratio, inlineImages: toInlineImages(fromDb.inline, signedSample) };
  }

  const { content, assets, story } = fromDb;
  const signed = await signStoryMedia([...assets.map((a) => a.path), ...(story?.narration_path ? [story.narration_path] : [])]);
  const urlFor = (path: string) => signed.get(path) ?? null;

  const resolved: Record<string, ResolvedStoryAsset> = {};
  for (const a of assets) {
    const url = urlFor(a.path);
    // Música da cena não tem marcador no texto (vai em `musicUrl`); imagem do modo ouvir também não (vai em `listen`);
    // faixas do ambiente por trecho vão em `ambientTracks`.
    if (url && a.kind !== "music" && a.kind !== "listen_image" && a.kind !== "ambient_scene") resolved[a.id] = { kind: readerAssetKind(a.kind), url, caption: a.caption, ...(a.kind === "intimate_image" ? { intimate: true } : {}) };
  }
  const ambient = assets.find((a) => a.kind === "ambient");
  const ambientTracks = readerAmbientTracks({
    plan: content.ambient_plan,
    body: content.body,
    listenPlan: content.listen_plan,
    narrationSeconds: story?.narration_path ? (story.narration_seconds ?? null) : null,
    sceneUrls: new Map(assets.flatMap((a) => (a.kind === "ambient_scene" && urlFor(a.path) ? [[a.id.toLowerCase(), urlFor(a.path)!] as const] : []))),
  });
  const music = assets.filter((a) => a.kind === "music").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    mode: "full",
    body: content.body,
    assets: resolved,
    intimateImages: orderIntimateImages(content.body, resolved),
    narrationUrl: story?.narration_path ? urlFor(story.narration_path) : null,
    narrationSeconds: story?.narration_seconds ?? null,
    ambientUrl: ambient ? urlFor(ambient.path) : null,
    ambientTracks,
    musicUrl: music ? urlFor(music.path) : null,
    mainScene: resolveMainScene(content.main_scene, storyParagraphs(content.body), story?.narration_path),
    listen: buildListenReading({
      body: content.body,
      assets: new Map(assets.flatMap((a) => (urlFor(a.path) ? [[a.id.toLowerCase(), { url: urlFor(a.path)!, kind: a.kind }] as const] : []))),
      listenPlan: content.listen_plan,
      narrationSeconds: story?.narration_path ? (story.narration_seconds ?? null) : null,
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
      body: string;
      assets: Record<string, ResolvedStoryAsset>;
      /** Imagens íntimas na ordem do texto (as mesmas de `assets` com intimate: true), com a posição. */
      intimateImages: ReaderIntimateImage[];
      narrationUrl: string | null;
      narrationSeconds: number | null;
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
      body: string;
      ratio: number;
      /** Imagens dentro da amostra: comuns com URL; íntimas trancadas (url null, locked true). Ver InlineImage. */
      inlineImages: InlineImage[];
    };

/** Grátis do mês vigente (com tags e elenco), ou null. */
export async function getCurrentFreeStory(): Promise<CatalogStory | null> {
  const [story] = await getCatalog({ freeNow: true });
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
export async function getCharacterBySlug(rawSlug: string) {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  if (!viewer) return null;
  return withViewer(viewer.id, async (tx) => {
    const [row] = await tx.select().from(character_catalog).where(eq(character_catalog.slug, slug)).limit(1);
    if (!row) return null;
    if (!viewer.isAdmin && (row.status !== "published" || !(row.published_stories! > 0))) return null;

    const character: CharacterDetail = {
      ...toSummary(row),
      origin_country: row.origin_country,
      age: row.age,
      bio: row.bio ?? "",
    };

    const memberLinks = await tx.select({ member_id: character_members.member_id }).from(character_members).where(eq(character_members.couple_id, row.id));
    const coupleLinks = await tx.select({ couple_id: character_members.couple_id }).from(character_members).where(eq(character_members.member_id, row.id));
    const relatedIds = [...memberLinks.map((m) => m.member_id), ...coupleLinks.map((m) => m.couple_id)];
    const related = new Map((await visibleSummaries(tx, relatedIds)).map((r) => [r.id, toSummary(r)]));

    const storyIds = [...((await storyIdsByCharacter(tx, [row.id])).get(row.id) ?? [])];
    const list = (await loadCatalog(tx, viewer, {}, { storyIds })).sort((a, b) => (a.publish_at ?? "").localeCompare(b.publish_at ?? ""));

    const [follow] = await tx
      .select({ character_id: character_follows.character_id })
      .from(character_follows)
      .where(and(eq(character_follows.user_id, viewer.id), eq(character_follows.character_id, row.id)))
      .limit(1);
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

async function loadFollowedCharacters(tx: Tx, userId: string): Promise<CharacterSummary[]> {
  const follows = await tx
    .select({ character_id: character_follows.character_id, created_at: character_follows.created_at })
    .from(character_follows)
    .where(eq(character_follows.user_id, userId))
    .orderBy(desc(character_follows.created_at));
  const ids = follows.map((f) => f.character_id);
  if (!ids.length) return [];
  const byId = new Map((await visibleSummaries(tx, ids)).map((r) => [r.id, toSummary(r)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Personagens que a pessoa segue (só as ainda visíveis), mais recentes primeiro. */
export async function getFollowedCharacters(): Promise<CharacterSummary[]> {
  const viewer = await getViewer();
  if (!viewer) return [];
  return withViewer(viewer.id, (tx) => loadFollowedCharacters(tx, viewer.id));
}

export const NEWS_WINDOW_DAYS = 14;

/**
 * Novidades de quem a pessoa segue: histórias dessas personagens (e dos casais delas) lançadas nos
 * últimos 14 dias (agendadas não aparecem). Mais recentes primeiro; `because` diz quais seguidas explicam a história.
 */
export async function getFollowedCharactersNews(now = new Date()): Promise<{ story: CatalogStory; because: CharacterSummary[] }[]> {
  const viewer = await getViewer();
  if (!viewer) return [];
  return withViewer(viewer.id, async (tx) => {
    const followed = await loadFollowedCharacters(tx, viewer.id);
    if (!followed.length) return [];
    const byCharacter = await storyIdsByCharacter(tx, followed.map((c) => c.id));
    const allIds = [...new Set([...byCharacter.values()].flatMap((set) => [...set]))];
    const since = now.getTime() - NEWS_WINDOW_DAYS * 24 * 3600_000;
    const list = (await loadCatalog(tx, viewer, {}, { storyIds: allIds })).filter((s) => s.publish_at && new Date(s.publish_at).getTime() >= since);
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

/**
 * Categorias que as leitoras veem (prateleira "Explorar por tema"): publicadas e com ao menos uma história lançada,
 * na ordem do admin (sort_order, depois nome). Visitante sem login: [].
 */
export async function getCategories(): Promise<CategorySummary[]> {
  if (!(await getSessionUserId())) return [];
  const rows = await withSessionDb((tx) =>
    tx
      .select()
      .from(category_catalog)
      .where(and(eq(category_catalog.published, true), gt(category_catalog.published_stories, 0)))
      .orderBy(asc(category_catalog.sort_order), asc(category_catalog.name)),
  );
  return rows.map(toCategorySummary);
}

/**
 * Página da categoria: a categoria e as histórias LANÇADAS dela, no mesmo formato do catálogo (`CatalogStory`, com
 * `access`, tags e elenco; mais em destaque/recentes primeiro). null quando a leitora não pode ver (não publicada ou
 * sem história lançada); admin enxerga também rascunhos (mas as histórias seguem só as lançadas).
 */
export async function getCategoryBySlug(rawSlug: string): Promise<{ category: CategoryDetail; stories: CatalogStory[] } | null> {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  if (!viewer) return null;
  return withViewer(viewer.id, async (tx) => {
    const [row] = await tx.select().from(category_catalog).where(eq(category_catalog.slug, slug)).limit(1);
    if (!row) return null;
    if (!viewer.isAdmin && (!row.published || !((row.published_stories ?? 0) > 0))) return null;
    const links = await tx.select({ story_id: story_categories.story_id }).from(story_categories).where(eq(story_categories.category_id, row.id));
    const list = await loadCatalog(tx, viewer, {}, { storyIds: links.map((l) => l.story_id) });
    return { category: { ...toCategorySummary(row), published: row.published }, stories: list };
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

async function toSeriesSummaries(tx: Tx, rows: SeriesCatalogRow[]): Promise<SeriesSummary[]> {
  const ownerIds = [...new Set(rows.flatMap((r) => (r.character_id ? [r.character_id] : [])))];
  const owners = new Map((await visibleSummaries(tx, ownerIds)).map((r) => [r.id, toSummary(r)]));
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    synopsis: r.synopsis,
    cover_path: r.cover_path ?? null,
    cover_alt: r.cover_alt ?? null,
    published_stories: r.published_stories ?? 0,
    owner: r.character_id ? (owners.get(r.character_id) ?? null) : null,
  }));
}

/**
 * Página da série: dados da série e as partes LANÇADAS em ordem (`part` = 1, 2, 3... entre as lançadas, não a posição
 * gravada), cada uma com a história no formato do catálogo (com o `access` da pessoa; o acesso continua por história).
 * null quando a leitora não pode ver (não publicada ou sem história lançada); admin enxerga também rascunhos
 * (mas as partes seguem só as lançadas).
 */
export async function getSeriesBySlug(
  rawSlug: string,
): Promise<{ series: SeriesSummary & { published: boolean }; parts: { part: number; story: CatalogStory }[]; total: number } | null> {
  const slug = stripControlChars(rawSlug);
  const viewer = await getViewer();
  if (!viewer) return null;
  return withViewer(viewer.id, async (tx) => {
    const [row] = await tx.select().from(series_catalog).where(eq(series_catalog.slug, slug)).limit(1);
    if (!row) return null;
    if (!viewer.isAdmin && (!row.published || !((row.published_stories ?? 0) > 0))) return null;
    const links = await tx
      .select({ story_id: series_stories.story_id })
      .from(series_stories)
      .where(eq(series_stories.series_id, row.id))
      .orderBy(asc(series_stories.position));
    const catalog = await loadCatalog(tx, viewer, {}, { storyIds: links.map((l) => l.story_id) });
    const byId = new Map(catalog.map((s) => [s.id, s]));
    const parts = numberVisibleParts(
      links.flatMap((l) => byId.get(l.story_id) ?? []),
      new Set(byId.keys()),
    ).map(({ part, item }) => ({ part, story: item }));
    const [summary] = await toSeriesSummaries(tx, [row]);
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
export async function getSeriesForStory(storyId: string): Promise<StorySeries | null> {
  if (!UUID_RE.test(storyId)) return null;
  const viewer = await getViewer();
  if (!viewer) return null;
  return withViewer(viewer.id, async (tx) => {
    const [link] = await tx.select({ series_id: series_stories.series_id }).from(series_stories).where(eq(series_stories.story_id, storyId)).limit(1);
    if (!link) return null;
    const [row] = await tx.select().from(series_catalog).where(eq(series_catalog.id, link.series_id)).limit(1);
    if (!row || (!viewer.isAdmin && !row.published)) return null;

    const siblings = await tx
      .select({ story_id: series_stories.story_id })
      .from(series_stories)
      .where(eq(series_stories.series_id, row.id))
      .orderBy(asc(series_stories.position));
    const released = await tx
      .select({ id: story_catalog.id, slug: story_catalog.slug, title: story_catalog.title, cover_path: story_catalog.cover_path, cover_alt: story_catalog.cover_alt })
      .from(story_catalog)
      .where(and(inArray(story_catalog.id, siblings.map((s) => s.story_id)), eq(story_catalog.status, "published"), lte(story_catalog.publish_at, new Date().toISOString())));
    const byId = new Map(released.map((s) => [s.id, s]));
    // A história atual sempre conta (a leitora só chega a uma lançada; o admin pode abrir uma ainda em rascunho).
    const place = locateInSeries(siblings.map((s) => s.story_id), new Set(byId.keys()), storyId);
    if (!place) return null;
    const neighbor = (id: string | null, part: number | null): SeriesNeighbor | null => {
      const s = id ? byId.get(id) : undefined;
      return s && part ? { id: s.id, slug: s.slug, title: s.title, cover_path: s.cover_path ?? null, cover_alt: s.cover_alt ?? null, part } : null;
    };
    const [summary] = await toSeriesSummaries(tx, [row]);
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
export async function getSeriesByCharacter(characterId: string): Promise<SeriesSummary[]> {
  if (!UUID_RE.test(characterId)) return [];
  const viewer = await getViewer();
  if (!viewer) return [];
  return withViewer(viewer.id, async (tx) => {
    const couples = (await couplesOfMembers(tx, [characterId])).get(characterId) ?? [];
    const rows = await tx
      .select()
      .from(series_catalog)
      .where(and(inArray(series_catalog.character_id, [characterId, ...couples]), eq(series_catalog.published, true), gt(series_catalog.published_stories, 0)))
      .orderBy(asc(series_catalog.sort_order), asc(series_catalog.title));
    return toSeriesSummaries(tx, rows);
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

export type StoryProgress = { position: number; audioSeconds: number; updatedAt: string };

/** Onde a pessoa parou: `position` = fração do texto COMPLETO (0–1); `audioSeconds` na narração. */
export async function getProgress(viewerId: string, storyId: string): Promise<StoryProgress | null> {
  const [data] = await withViewer(viewerId, (tx) =>
    tx
      .select({ position: reading_progress.position, audio_seconds: reading_progress.audio_seconds, updated_at: reading_progress.updated_at })
      .from(reading_progress)
      .where(and(eq(reading_progress.user_id, viewerId), eq(reading_progress.story_id, storyId)))
      .limit(1),
  );
  return data ? { position: Number(data.position), audioSeconds: Number(data.audio_seconds), updatedAt: data.updated_at } : null;
}

/** Biblioteca: histórias salvas + as que a pessoa começou a ler/ouvir, com o acesso atual de cada uma. */
export async function getLibrary(viewer: Viewer) {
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
        updated_at: reading_progress.updated_at,
      })
      .from(reading_progress)
      .where(eq(reading_progress.user_id, viewer.id))
      .orderBy(desc(reading_progress.updated_at));

    const ids = [...new Set([...entries.map((e) => e.story_id), ...progress.map((p) => p.story_id)])];
    if (!ids.length) return [];

    const rows = await tx.select().from(story_catalog).where(inArray(story_catalog.id, ids));
    // Mesmo formato do getCatalog: story.tags = [{ slug, name, kind }] (estrelinhas de intensidade nos cards).
    const tagMap = await tagsByStory(tx, ids);
    const items = rows.map((r) => {
      const story = { ...r, tags: tagMap.get(r.id) ?? [] };
      return { story, access: accessFor(viewer, story) };
    });

    // Fração da amostra só para quem está na amostra: uma chamada para todas (mesma conta de story_sample).
    const sampleIds = items.filter((i) => i.access.level === "sample").map((i) => i.story.id);
    const ratios = new Map<string, number>();
    if (sampleIds.length) {
      const { rows: ratioRows } = await tx.execute<{ story_id: string; sample_ratio: number }>(
        sql`select story_id, sample_ratio from public.story_sample_ratios(array[${sql.join(sampleIds.map((id) => sql`${id}`), sql`, `)}]::uuid[])`,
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
          progress: prog ? { position: Number(prog.position), audioSeconds: Number(prog.audio_seconds), updatedAt: prog.updated_at } : null,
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
    return { story, content, assets, windows, tagLinks, categoryLinks, seriesLink: seriesLink ?? null, cast };
  });
  const { story, content, assets, windows, tagLinks, categoryLinks, seriesLink, cast } = db;
  if (!story) return null;
  const body = content?.body ?? "";
  // URLs assinadas (1 h) das mídias da história e da narração, para prévia e players do admin (admin tem acesso completo).
  const paths = [...assets.map((a) => a.path), ...(story.narration_path ? [story.narration_path] : [])];
  const mediaUrls: Record<string, string> = Object.fromEntries(await signStoryMedia(paths));
  return {
    story,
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
  };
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
  return withSessionDb((tx) => tx.select().from(story_catalog).orderBy(desc(story_catalog.created_at)));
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
