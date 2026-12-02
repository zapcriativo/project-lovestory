// Espelho, para a interface, da função SQL public.can_read_chapter.
// A decisão que vale é a do banco (RLS); isto só escolhe o que mostrar.

export type Tier = "free" | "premium";
export type LibraryVia = "free_slot" | "premium";

export type ChapterState =
  | "readable"
  | "upcoming" // ainda não publicado
  | "needs_follow" // grátis em publicação: precisa ocupar uma vaga
  | "slots_full" // grátis em publicação, mas as 2 vagas estão ocupadas
  | "premium_locked"; // precisa de assinatura

export interface AccessContext {
  tier: Tier;
  isComplete: boolean;
  hasPremium: boolean;
  followedVia: LibraryVia | null;
  freeSlotsUsed: number;
  freeSlotLimit: number;
  isAdmin?: boolean;
}

export function chapterState(
  chapter: { number: number; publish_at: string | null },
  ctx: AccessContext,
  now: Date = new Date(),
): ChapterState {
  if (ctx.isAdmin) return "readable";
  if (!chapter.publish_at || new Date(chapter.publish_at) > now) return "upcoming";
  if (chapter.number === 1) return "readable";
  if (ctx.hasPremium) return "readable";
  if (ctx.tier === "premium") return "premium_locked";
  if (ctx.isComplete || ctx.followedVia === "free_slot") return "readable";
  return ctx.freeSlotsUsed >= ctx.freeSlotLimit ? "slots_full" : "needs_follow";
}

/** Na biblioteca: a novelinha está com cadeado para esta pessoa? */
export function isLockedInLibrary(ctx: AccessContext): boolean {
  if (ctx.isAdmin || ctx.hasPremium) return false;
  if (ctx.tier === "premium") return true;
  return !(ctx.isComplete || ctx.followedVia === "free_slot");
}
