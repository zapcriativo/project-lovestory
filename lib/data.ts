import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { FREE_SLOT_LIMIT } from "@/lib/constants";
import type { AccessContext, LibraryVia } from "@/lib/access";
import type { Database } from "@/lib/database.types";

export type StoryRow = Database["public"]["Views"]["story_catalog"]["Row"];
export type ChapterRow = Database["public"]["Tables"]["chapters"]["Row"];
export type TagRow = Database["public"]["Tables"]["tags"]["Row"];
export type SubscriptionRow = Database["public"]["Tables"]["subscriptions"]["Row"];

export function coverUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/covers/${path}`;
}

/** Quem está lendo, com tudo que a interface precisa para decidir cadeados. Cacheado por request. */
export const getViewer = cache(async () => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const [{ data: profile }, { data: subscription }, { data: hasPremium }, { data: slotsUsed }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).single(),
    supabase.from("subscriptions").select("*").eq("user_id", userId).maybeSingle(),
    supabase.rpc("has_premium"),
    supabase.rpc("free_slots_used"),
  ]);
  if (!profile) return null;

  return {
    id: userId,
    email: (claims?.claims?.email as string | undefined) ?? "",
    profile,
    subscription,
    hasPremium: Boolean(hasPremium),
    freeSlotsUsed: slotsUsed ?? 0,
    isAdmin: profile.role === "admin",
  };
});

export type Viewer = NonNullable<Awaited<ReturnType<typeof getViewer>>>;

export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/entrar");
  return viewer;
}

export async function requireAdmin(): Promise<Viewer> {
  const viewer = await requireViewer();
  if (!viewer.isAdmin) redirect("/descobrir");
  return viewer;
}

export function accessContext(
  viewer: Viewer,
  story: Pick<StoryRow, "tier" | "is_complete">,
  followedVia: LibraryVia | null,
): AccessContext {
  return {
    tier: story.tier ?? "free",
    isComplete: Boolean(story.is_complete),
    hasPremium: viewer.hasPremium,
    followedVia,
    freeSlotsUsed: viewer.freeSlotsUsed,
    freeSlotLimit: FREE_SLOT_LIMIT,
    isAdmin: viewer.isAdmin,
  };
}

export const getTags = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.from("tags").select("*").order("sort_order");
  return data ?? [];
});

export type CatalogFilters = { q?: string; tags?: string[]; tier?: "free" | "premium"; status?: "ongoing" | "complete" };

/** Catálogo publicado com tags. Filtros por tag são "E" entre tipos diferentes e "OU" dentro do mesmo tipo. */
export async function getCatalog(filters: CatalogFilters = {}) {
  const supabase = await createClient();
  let query = supabase
    .from("story_catalog")
    .select("*, story_tags(tag_id, tags(slug, name, kind))")
    .eq("status", "published")
    .order("featured", { ascending: false })
    .order("premiere_at", { ascending: false });

  if (filters.tier) query = query.eq("tier", filters.tier);
  if (filters.status === "complete") query = query.eq("is_complete", true);
  if (filters.status === "ongoing") query = query.eq("is_complete", false);
  if (filters.q) {
    const term = filters.q.replace(/[%_,()]/g, " ").trim();
    if (term) query = query.or(`title.ilike.%${term}%,synopsis.ilike.%${term}%,tagline.ilike.%${term}%`);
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
  return stories;
}

export type CatalogStory = Awaited<ReturnType<typeof getCatalog>>[number];

export async function getStoryBySlug(slug: string) {
  const supabase = await createClient();
  const { data: story } = await supabase
    .from("story_catalog")
    .select("*, story_tags(tags(slug, name, kind))")
    .eq("slug", slug)
    .maybeSingle();
  if (!story) return null;

  const { data: chapters } = await supabase
    .from("chapters")
    .select("*")
    .eq("story_id", story.id!)
    .order("number");

  const { story_tags, ...rest } = story as typeof story & {
    story_tags: { tags: Pick<TagRow, "slug" | "name" | "kind"> | null }[];
  };
  const kindOrder = { representation: 0, style: 1, intensity: 2 } as const;
  return {
    story: rest,
    tags: story_tags.flatMap((st) => (st.tags ? [st.tags] : [])).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]),
    chapters: chapters ?? [],
  };
}

export async function getLibraryEntry(viewerId: string, storyId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("library_entries")
    .select("via")
    .eq("user_id", viewerId)
    .eq("story_id", storyId)
    .maybeSingle();
  return (data?.via as LibraryVia | undefined) ?? null;
}

export async function getProgress(viewerId: string, storyId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("reading_progress")
    .select("chapter_id, position, updated_at, chapters(number, title)")
    .eq("user_id", viewerId)
    .eq("story_id", storyId)
    .maybeSingle();
  return data;
}

/** Biblioteca: novelinhas seguidas + as que a pessoa começou a ler. */
export async function getLibrary(viewer: Viewer) {
  const supabase = await createClient();
  const [{ data: entries }, { data: progress }] = await Promise.all([
    supabase.from("library_entries").select("story_id, via, followed_at").eq("user_id", viewer.id),
    supabase
      .from("reading_progress")
      .select("story_id, position, updated_at, chapters(number, title)")
      .eq("user_id", viewer.id)
      .order("updated_at", { ascending: false }),
  ]);

  const ids = [...new Set([...(entries ?? []).map((e) => e.story_id), ...(progress ?? []).map((p) => p.story_id)])];
  if (!ids.length) return [];

  const { data: stories } = await supabase.from("story_catalog").select("*").in("id", ids);
  return (stories ?? [])
    .map((story) => {
      const entry = entries?.find((e) => e.story_id === story.id) ?? null;
      const prog = progress?.find((p) => p.story_id === story.id) ?? null;
      return {
        story,
        via: (entry?.via as LibraryVia | undefined) ?? null,
        followedAt: entry?.followed_at ?? null,
        progress: prog,
        lastActivity: prog?.updated_at ?? entry?.followed_at ?? "",
      };
    })
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
}

export type LibraryItem = Awaited<ReturnType<typeof getLibrary>>[number];
