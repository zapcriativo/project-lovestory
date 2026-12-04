import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { storyAccess, type StoryAccess } from "@/lib/access";
import type { Database } from "@/lib/database.types";
import { orderIntimateImages, sampleCut, storyParagraphs, type ReaderIntimateImage } from "@/lib/story-text";
import { resolveMainScene, type ReaderMainScene } from "@/lib/ai/intimate";
import { buildListenReading, type ListenReading } from "@/lib/ai/listen";

export type { ReaderIntimateImage };
import { storyIdsByCharacter } from "@/lib/character-stories";

export type StoryRow = Database["public"]["Views"]["story_catalog"]["Row"];
export type StoryAssetRow = Database["public"]["Tables"]["story_assets"]["Row"];
export type FreeMonthRow = Database["public"]["Tables"]["monthly_free_stories"]["Row"];
export type TagRow = Database["public"]["Tables"]["tags"]["Row"];
export type SubscriptionRow = Database["public"]["Tables"]["subscriptions"]["Row"];

export type CharacterRow = Database["public"]["Tables"]["characters"]["Row"];

export function coverUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/covers/${path}`;
}

export function characterAvatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/character-avatars/${path}`;
}

/** Quem está lendo, com tudo que a interface precisa para decidir cadeados. Cacheado por request. */
export const getViewer = cache(async () => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const [{ data: profile }, { data: subscription }, { data: hasPremium }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).single(),
    supabase.from("subscriptions").select("*").eq("user_id", userId).maybeSingle(),
    supabase.rpc("has_premium"),
  ]);
  if (!profile) return null;

  return {
    id: userId,
    email: (claims?.claims?.email as string | undefined) ?? "",
    profile,
    subscription,
    hasPremium: Boolean(hasPremium),
    isAdult: Boolean(profile.adult_confirmed_at) && ["self_declared", "verified"].includes(profile.age_verification_status),
    isAdmin: profile.role === "admin",
  };
});

export type Viewer = NonNullable<Awaited<ReturnType<typeof getViewer>>>;

export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) {
    // Há token mas não há perfil/usuário (sessão órfã, ex.: conta apagada ou db:reset): o proxy acharia que
    // há sessão e devolveria /entrar para cá. /auth/sair limpa os cookies e leva a /entrar uma vez só.
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    redirect(data?.claims?.sub ? "/auth/sair" : "/entrar");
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

export const getTags = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.from("tags").select("*").order("sort_order");
  return data ?? [];
});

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

type CharacterCatalogRow = Database["public"]["Views"]["character_catalog"]["Row"];

const SUMMARY_COLUMNS = "id, slug, name, kind, origins, avatar_path, avatar_alt, published_stories, sort_order, latest_publish_at";

function toSummary(row: Partial<CharacterCatalogRow>): CharacterSummary {
  return {
    id: row.id!,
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

/**
 * Personagens que as leitoras veem: publicadas e com ao menos uma história lançada.
 * `protagonistsOnly` (círculos do /descobrir): só quem é protagonista em ao menos uma
 * história lançada (coluna protagonist_stories da view, que filtra a visibilidade
 * explicitamente, então admin não vê protagonistas de rascunho/agendada).
 */
export async function getCharacters({
  origin,
  protagonistsOnly = false,
}: { origin?: string; protagonistsOnly?: boolean } = {}): Promise<CharacterSummary[]> {
  const supabase = await createClient();
  let query = supabase.from("character_catalog").select(SUMMARY_COLUMNS).eq("status", "published").gt("published_stories", 0);
  if (protagonistsOnly) query = query.gt("protagonist_stories", 0);
  if (origin) query = query.contains("origins", [origin.toUpperCase()]);
  const { data, error } = await query;
  if (error) throw error;
  return sortCircles((data ?? []) as unknown as (CharacterCatalogRow & { sort_order: number; latest_publish_at: string | null })[]).map(toSummary);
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
};

/** Personagens do elenco de cada história (só as visíveis), protagonistas primeiro. */
async function castByStory(supabase: Awaited<ReturnType<typeof createClient>>, storyIds: string[]) {
  const result = new Map<string, StoryCastMember[]>();
  if (!storyIds.length) return result;
  const { data: links } = await supabase.from("story_characters").select("story_id, character_id, role").in("story_id", storyIds);
  const charIds = [...new Set((links ?? []).map((l) => l.character_id))];
  if (!charIds.length) return result;
  const { data: rows } = await supabase
    .from("character_catalog")
    .select(SUMMARY_COLUMNS)
    .in("id", charIds)
    .eq("status", "published")
    .gt("published_stories", 0);
  const visible = new Map(sortCircles((rows ?? []) as unknown as (CharacterCatalogRow & { sort_order: number; latest_publish_at: string | null })[]).map((r, i) => [r.id!, { row: r, i }]));
  for (const l of links ?? []) {
    const hit = visible.get(l.character_id);
    if (!hit) continue;
    const list = result.get(l.story_id) ?? [];
    list.push({ ...toSummary(hit.row), role: l.role as "protagonist" | "supporting" });
    result.set(l.story_id, list);
  }
  for (const [id, list] of result) {
    const order = (c: StoryCastMember) => (visible.get(c.id)?.i ?? 0) + (c.role === "protagonist" ? 0 : 10_000);
    result.set(id, list.sort((a, b) => order(a) - order(b)));
  }
  return result;
}

/** Ids das histórias que passam nos filtros de personagem/origem (null = sem filtro). */
async function storyIdsForCharacterFilters(supabase: Awaited<ReturnType<typeof createClient>>, filters: CatalogFilters) {
  const slugs = [...new Set([...(filters.character ? [filters.character] : []), ...(filters.characters ?? [])])];
  let byCharacter: Set<string> | null = null;
  let byOrigin: Set<string> | null = null;

  if (slugs.length) {
    const { data: chars } = await supabase.from("characters").select("id").in("slug", slugs);
    const map = await storyIdsByCharacter(supabase, (chars ?? []).map((c) => c.id));
    byCharacter = new Set([...map.values()].flatMap((set) => [...set]));
  }
  if (filters.origin) {
    // Casal herda a origem dos membros, então os vínculos diretos de cada personagem dessa origem bastam.
    const { data: chars } = await supabase
      .from("character_catalog")
      .select("id")
      .eq("status", "published")
      .contains("origins", [filters.origin.toUpperCase()]);
    const ids = (chars ?? []).map((c) => c.id!);
    const { data: links } = ids.length ? await supabase.from("story_characters").select("story_id").in("character_id", ids) : { data: [] };
    byOrigin = new Set((links ?? []).map((l) => l.story_id));
  }
  if (byCharacter && byOrigin) return new Set([...byCharacter].filter((id) => byOrigin.has(id)));
  return byCharacter ?? byOrigin;
}

/**
 * Catálogo lançado (publicada e publish_at <= agora) com tags, elenco e o acesso da pessoa (`access`).
 * Filtros por tag são "E" entre tipos diferentes e "OU" dentro do mesmo tipo. Admin também só vê lançadas aqui.
 */
export async function getCatalog(filters: CatalogFilters = {}, only?: { storyIds: string[] }) {
  const supabase = await createClient();
  const viewer = await getViewer();
  let query = supabase
    .from("story_catalog")
    .select("*, story_tags(tag_id, tags(slug, name, kind))")
    .eq("status", "published")
    .lte("publish_at", new Date().toISOString())
    .order("featured", { ascending: false })
    .order("publish_at", { ascending: false });

  if (filters.freeNow) query = query.eq("is_free_now", true);
  if (filters.alwaysFree) query = query.eq("always_free", true);
  if (filters.q) {
    const term = filters.q.replace(/[%_,()]/g, " ").trim();
    if (term) query = query.or(`title.ilike.%${term}%,synopsis.ilike.%${term}%,tagline.ilike.%${term}%`);
  }

  const characterIds = await storyIdsForCharacterFilters(supabase, filters);
  let restrict = characterIds;
  if (only) restrict = restrict ? new Set(only.storyIds.filter((id) => restrict!.has(id))) : new Set(only.storyIds);
  if (restrict) {
    if (!restrict.size) return [];
    query = query.in("id", [...restrict]);
  }

  const { data, error } = await query;
  if (error) throw error;

  type Joined = StoryRow & { story_tags: { tag_id: string; tags: Pick<TagRow, "slug" | "name" | "kind"> | null }[] };
  let stories = ((data ?? []) as Joined[]).map(({ story_tags, ...story }) => ({
    ...story,
    tags: story_tags.flatMap((st) => (st.tags ? [st.tags] : [])),
  }));

  if (filters.tags?.length) {
    const allTags = await getTags();
    const byKind = new Map<string, Set<string>>();
    for (const slug of filters.tags) {
      const tag = allTags.find((t) => t.slug === slug);
      if (!tag) continue;
      if (!byKind.has(tag.kind)) byKind.set(tag.kind, new Set());
      byKind.get(tag.kind)!.add(slug);
    }
    stories = stories.filter((s) =>
      [...byKind.values()].every((wanted) => s.tags.some((t) => wanted.has(t.slug))),
    );
  }

  const cast = await castByStory(supabase, stories.map((s) => s.id!));
  return stories.map((s) => ({ ...s, cast: (cast.get(s.id!) ?? []) as CharacterSummary[], access: accessFor(viewer, s) }));
}

export type CatalogStory = Awaited<ReturnType<typeof getCatalog>>[number];

/**
 * Página da história: metadados, tags, elenco e o acesso da pessoa. null quando ela não enxerga
 * (rascunho/agendada para leitoras; admin vê tudo). O texto vem de getStoryReading.
 * Cacheado por request (a página e o generateMetadata chamam os dois).
 */
export const getStoryBySlug = cache(async (slug: string) => {
  const supabase = await createClient();
  const viewer = await getViewer();
  const { data: story } = await supabase
    .from("story_catalog")
    .select("*, story_tags(tags(slug, name, kind))")
    .eq("slug", slug)
    .maybeSingle();
  if (!story) return null;

  const cast = await castByStory(supabase, [story.id!]);
  const { story_tags, ...rest } = story as typeof story & {
    story_tags: { tags: Pick<TagRow, "slug" | "name" | "kind"> | null }[];
  };
  const kindOrder = { representation: 0, style: 1, intensity: 2 } as const;
  const access = accessFor(viewer, rest);
  // Fração do texto completo que a amostra cobre (para mostrar o progresso relativo à amostra).
  let sampleRatio: number | null = null;
  if (access.level === "sample") {
    const { data: rows } = await supabase.rpc("story_sample", { p_story: story.id! });
    const ratio = Number(rows?.[0]?.sample_ratio ?? 0);
    sampleRatio = ratio > 0 ? ratio : null;
  }
  return {
    story: rest,
    tags: story_tags.flatMap((st) => (st.tags ? [st.tags] : [])).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]),
    cast: cast.get(story.id!) ?? [],
    access,
    /** Só quando `access.level === "sample"`: fração (0–1) do texto completo coberta pela amostra; senão null. */
    sampleRatio,
  };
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
  return kind === "intimate_image" || kind === "listen_image" ? "image" : kind === "music" ? "ambient" : kind;
}

/**
 * O que a pessoa pode ler/ouvir agora. O banco decide (RLS em story_contents + story_sample + Storage):
 *  - "full": texto completo, mídias (URLs assinadas por 1h), narração, som ambiente, música da cena e onde a
 *    cena íntima principal começa/termina (parágrafos e segundos da narração);
 *  - "sample": amostra (~25%, sem mídia nem áudio) e `ratio` = fração do texto completo que ela cobre;
 *  - null: não pode ler nada (não lançada, sem conta).
 * Se a interface achava "full" mas o banco negou (ex.: grátis do mês acabou agora), cai para a amostra.
 */
export async function getStoryReading(storyId: string): Promise<StoryReading | null> {
  const supabase = await createClient();
  const { data: content } = await supabase.from("story_contents").select("body, main_scene, listen_plan").eq("story_id", storyId).maybeSingle();
  if (content) {
    const [{ data: assets }, { data: story }] = await Promise.all([
      supabase.from("story_assets").select("*").eq("story_id", storyId),
      supabase.from("stories").select("narration_path, narration_seconds").eq("id", storyId).single(),
    ]);
    const media = supabase.storage.from("story-media");
    const paths = [...(assets ?? []).map((a) => a.path), ...(story?.narration_path ? [story.narration_path] : [])];
    const { data: signed } = paths.length ? await media.createSignedUrls(paths, SIGNED_URL_TTL) : { data: [] };
    const urlFor = (path: string) => signed?.find((s) => s.path === path)?.signedUrl ?? null;

    const resolved: Record<string, ResolvedStoryAsset> = {};
    for (const a of assets ?? []) {
      const url = urlFor(a.path);
      // Música da cena não tem marcador no texto (vai em `musicUrl`); imagem do modo ouvir também não (vai em `listen`).
      if (url && a.kind !== "music" && a.kind !== "listen_image") resolved[a.id] = { kind: readerAssetKind(a.kind), url, caption: a.caption, ...(a.kind === "intimate_image" ? { intimate: true } : {}) };
    }
    const ambient = (assets ?? []).find((a) => a.kind === "ambient");
    const music = (assets ?? []).filter((a) => a.kind === "music").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return {
      mode: "full",
      body: content.body,
      assets: resolved,
      intimateImages: orderIntimateImages(content.body, resolved),
      narrationUrl: story?.narration_path ? urlFor(story.narration_path) : null,
      narrationSeconds: story?.narration_seconds ?? null,
      ambientUrl: ambient ? urlFor(ambient.path) : null,
      musicUrl: music ? urlFor(music.path) : null,
      mainScene: resolveMainScene(content.main_scene, storyParagraphs(content.body), story?.narration_path),
      listen: buildListenReading({
        body: content.body,
        assets: new Map((assets ?? []).flatMap((a) => (urlFor(a.path) ? [[a.id.toLowerCase(), { url: urlFor(a.path)!, kind: a.kind }] as const] : []))),
        listenPlan: content.listen_plan,
        narrationSeconds: story?.narration_path ? (story.narration_seconds ?? null) : null,
      }),
    };
  }
  const { data: rows } = await supabase.rpc("story_sample", { p_story: storyId });
  const row = rows?.[0];
  if (!row) return null;
  return { mode: "sample", body: row.sample ?? "", ratio: Number(row.sample_ratio ?? 0) };
}

const SIGNED_URL_TTL = 60 * 60; // 1h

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
    }
  | { mode: "sample"; body: string; ratio: number };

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
export async function getCharacterBySlug(slug: string) {
  const supabase = await createClient();
  const viewer = await getViewer();
  const { data: row } = await supabase.from("character_catalog").select("*").eq("slug", slug).maybeSingle();
  if (!row) return null;
  if (!viewer?.isAdmin && (row.status !== "published" || !(row.published_stories! > 0))) return null;

  const character: CharacterDetail = {
    ...toSummary(row),
    origin_country: row.origin_country,
    age: row.age,
    bio: row.bio ?? "",
  };

  const [{ data: memberLinks }, { data: coupleLinks }] = await Promise.all([
    supabase.from("character_members").select("member_id").eq("couple_id", row.id!),
    supabase.from("character_members").select("couple_id").eq("member_id", row.id!),
  ]);
  const relatedIds = [...(memberLinks ?? []).map((m) => m.member_id), ...(coupleLinks ?? []).map((m) => m.couple_id)];
  const related = new Map<string, CharacterSummary>();
  if (relatedIds.length) {
    const { data: rows } = await supabase
      .from("character_catalog")
      .select(SUMMARY_COLUMNS)
      .in("id", relatedIds)
      .eq("status", "published")
      .gt("published_stories", 0);
    for (const r of sortCircles((rows ?? []) as unknown as (CharacterCatalogRow & { sort_order: number; latest_publish_at: string | null })[])) {
      related.set(r.id!, toSummary(r));
    }
  }

  const storyIds = [...((await storyIdsByCharacter(supabase, [row.id!])).get(row.id!) ?? [])];
  const stories = (await getCatalog({}, { storyIds })).sort((a, b) => (a.publish_at ?? "").localeCompare(b.publish_at ?? ""));

  let isFollowing = false;
  if (viewer) {
    const { data: follow } = await supabase
      .from("character_follows")
      .select("character_id")
      .eq("user_id", viewer.id)
      .eq("character_id", row.id!)
      .maybeSingle();
    isFollowing = Boolean(follow);
  }

  return {
    character,
    members: (memberLinks ?? []).flatMap((m) => related.get(m.member_id) ?? []),
    couples: (coupleLinks ?? []).flatMap((m) => related.get(m.couple_id) ?? []),
    stories,
    isFollowing,
  };
}

/** Personagens que a pessoa segue (só as ainda visíveis), mais recentes primeiro. */
export async function getFollowedCharacters(): Promise<CharacterSummary[]> {
  const viewer = await getViewer();
  if (!viewer) return [];
  const supabase = await createClient();
  const { data: follows } = await supabase
    .from("character_follows")
    .select("character_id, created_at")
    .eq("user_id", viewer.id)
    .order("created_at", { ascending: false });
  const ids = (follows ?? []).map((f) => f.character_id);
  if (!ids.length) return [];
  const { data: rows } = await supabase
    .from("character_catalog")
    .select(SUMMARY_COLUMNS)
    .in("id", ids)
    .eq("status", "published")
    .gt("published_stories", 0);
  const byId = new Map((rows ?? []).map((r) => [r.id!, toSummary(r as unknown as CharacterCatalogRow)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export const NEWS_WINDOW_DAYS = 14;

/**
 * Novidades de quem a pessoa segue: histórias dessas personagens (e dos casais delas) lançadas nos
 * últimos 14 dias (agendadas não aparecem). Mais recentes primeiro; `because` diz quais seguidas explicam a história.
 */
export async function getFollowedCharactersNews(now = new Date()): Promise<{ story: CatalogStory; because: CharacterSummary[] }[]> {
  const followed = await getFollowedCharacters();
  if (!followed.length) return [];
  const supabase = await createClient();
  const byCharacter = await storyIdsByCharacter(supabase, followed.map((c) => c.id));
  const allIds = [...new Set([...byCharacter.values()].flatMap((set) => [...set]))];
  const since = now.getTime() - NEWS_WINDOW_DAYS * 24 * 3600_000;
  const stories = (await getCatalog({}, { storyIds: allIds })).filter((s) => s.publish_at && new Date(s.publish_at).getTime() >= since);
  return stories
    .sort((a, b) => b.publish_at!.localeCompare(a.publish_at!))
    .map((story) => ({ story, because: followed.filter((c) => byCharacter.get(c.id)?.has(story.id!)) }));
}

// --- Admin ----------------------------------------------------------------------------

/** Todas as personagens (inclui rascunhos) com contagens, para as telas de admin. */
export async function getAdminCharacters() {
  await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase.from("character_catalog").select("*").order("sort_order").order("name");
  if (error) throw error;
  return data ?? [];
}

/** Uma personagem para edição: linha completa, ids dos membros (casal) e das histórias ligadas. */
export async function getAdminCharacter(id: string) {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data: character }, { data: members }, { data: links }] = await Promise.all([
    supabase.from("character_catalog").select("*").eq("id", id).maybeSingle(),
    supabase.from("character_members").select("member_id").eq("couple_id", id),
    supabase.from("story_characters").select("story_id, role").eq("character_id", id),
  ]);
  if (!character) return null;
  return { character, memberIds: (members ?? []).map((m) => m.member_id), stories: links ?? [] };
}

/** Elenco de uma história (inclui rascunhos), para o formulário do admin: [{ characterId, role }]. */
export async function getStoryCastAdmin(storyId: string) {
  await requireAdmin();
  const supabase = await createClient();
  const { data } = await supabase.from("story_characters").select("character_id, role").eq("story_id", storyId);
  return (data ?? []).map((l) => ({ characterId: l.character_id, role: l.role as "protagonist" | "supporting" }));
}

/** A história está salva na biblioteca da pessoa? */
export async function getLibraryEntry(viewerId: string, storyId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("library_entries")
    .select("story_id")
    .eq("user_id", viewerId)
    .eq("story_id", storyId)
    .maybeSingle();
  return Boolean(data);
}

export type StoryProgress = { position: number; audioSeconds: number; updatedAt: string };

/** Onde a pessoa parou: `position` = fração do texto COMPLETO (0–1); `audioSeconds` na narração. */
export async function getProgress(viewerId: string, storyId: string): Promise<StoryProgress | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("reading_progress")
    .select("position, audio_seconds, updated_at")
    .eq("user_id", viewerId)
    .eq("story_id", storyId)
    .maybeSingle();
  return data ? { position: Number(data.position), audioSeconds: Number(data.audio_seconds), updatedAt: data.updated_at } : null;
}

/** Biblioteca: histórias salvas + as que a pessoa começou a ler/ouvir, com o acesso atual de cada uma. */
export async function getLibrary(viewer: Viewer) {
  const supabase = await createClient();
  const [{ data: entries }, { data: progress }] = await Promise.all([
    supabase.from("library_entries").select("story_id, followed_at").eq("user_id", viewer.id),
    supabase
      .from("reading_progress")
      .select("story_id, position, audio_seconds, updated_at")
      .eq("user_id", viewer.id)
      .order("updated_at", { ascending: false }),
  ]);

  const ids = [...new Set([...(entries ?? []).map((e) => e.story_id), ...(progress ?? []).map((p) => p.story_id)])];
  if (!ids.length) return [];

  const { data: rows } = await supabase.from("story_catalog").select("*, story_tags(tags(slug, name, kind))").in("id", ids);
  // Mesmo formato do getCatalog: story.tags = [{ slug, name, kind }] (estrelinhas de intensidade nos cards).
  type Joined = NonNullable<typeof rows>[number] & { story_tags: { tags: Pick<TagRow, "slug" | "name" | "kind"> | null }[] };
  const stories = ((rows ?? []) as Joined[]).map(({ story_tags, ...story }) => ({
    ...story,
    tags: (story_tags ?? []).flatMap((st) => (st.tags ? [st.tags] : [])),
  }));
  const items = stories.map((story) => ({ story, access: accessFor(viewer, story) }));

  // Fração da amostra só para quem está na amostra: uma chamada para todas (mesma conta de story_sample).
  const sampleIds = items.filter((i) => i.access.level === "sample").map((i) => i.story.id!);
  const ratios = new Map<string, number>();
  if (sampleIds.length) {
    const { data: rows } = await supabase.rpc("story_sample_ratios", { p_stories: sampleIds });
    for (const row of rows ?? []) if (Number(row.sample_ratio) > 0) ratios.set(row.story_id, Number(row.sample_ratio));
  }

  return items
    .map(({ story, access }) => {
      const entry = entries?.find((e) => e.story_id === story.id) ?? null;
      const prog = progress?.find((p) => p.story_id === story.id) ?? null;
      return {
        story,
        saved: Boolean(entry),
        savedAt: entry?.followed_at ?? null,
        progress: prog ? { position: Number(prog.position), audioSeconds: Number(prog.audio_seconds), updatedAt: prog.updated_at } : null,
        access,
        /** Só quando `access.level === "sample"`: fração (0–1) do texto completo coberta pela amostra; senão null. */
        sampleRatio: access.level === "sample" ? (ratios.get(story.id!) ?? null) : null,
        lastActivity: prog?.updated_at ?? entry?.followed_at ?? "",
      };
    })
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
}

export type LibraryItem = Awaited<ReturnType<typeof getLibrary>>[number];

// --- Admin: histórias ------------------------------------------------------------------

/**
 * Uma história para edição: linha completa, texto, prévia da amostra (espelho do banco), mídias,
 * janelas de grátis do mês (histórico + agendadas) e o elenco.
 */
export async function getAdminStory(id: string) {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data: story }, { data: content }, { data: assets }, { data: windows }, cast] = await Promise.all([
    supabase.from("stories").select("*, story_tags(tag_id)").eq("id", id).maybeSingle(),
    supabase.from("story_contents").select("body, sample, updated_at").eq("story_id", id).maybeSingle(),
    supabase.from("story_assets").select("*").eq("story_id", id).order("created_at"),
    supabase.from("monthly_free_stories").select("*").eq("story_id", id).order("starts_at", { ascending: false }),
    getStoryCastAdmin(id),
  ]);
  if (!story) return null;
  const body = content?.body ?? "";
  const { story_tags, ...row } = story;
  // URLs assinadas (1 h) das mídias da história e da narração, para prévia e players do admin.
  const paths = [...(assets ?? []).map((a) => a.path), ...(story.narration_path ? [story.narration_path] : [])];
  const { data: signed } = paths.length ? await supabase.storage.from("story-media").createSignedUrls(paths, 3600) : { data: [] };
  const mediaUrls: Record<string, string> = {};
  for (const s of signed ?? []) if (s.path && s.signedUrl) mediaUrls[s.path] = s.signedUrl;
  return {
    story: row,
    tagIds: (story_tags ?? []).map((t) => t.tag_id),
    body,
    /** Amostra calculada pelo banco (a que a leitora grátis recebe). */
    sample: content?.sample ?? "",
    sampleRatio: sampleCut(body).ratio,
    textUpdatedAt: content?.updated_at ?? null,
    assets: assets ?? [],
    /** path no Storage → URL assinada (assets e narração). */
    mediaUrls,
    freeWindows: windows ?? [],
    cast,
  };
}

/** Janelas de grátis do mês (todas as histórias), mais recentes primeiro, com o título. */
export async function getFreeMonthWindows() {
  await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("monthly_free_stories")
    .select("id, story_id, starts_at, ends_at, created_at, stories(title, slug)")
    .order("starts_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}
