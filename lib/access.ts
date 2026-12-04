// Espelho, para a interface, da função SQL public.story_access (migration 20261207000000).
// A decisão que vale é a do banco (RLS + story_sample); isto só escolhe o que mostrar.
//
//   Premium (ou cancelada dentro do período) ......... completo (texto + áudio)
//   sempre grátis (stories.always_free) .............. completo (texto + áudio) para qualquer conta logada, sem prazo
//   grátis do mês, com a janela vigente .............. completo (texto + áudio) para qualquer conta logada
//   conta grátis ...................................... amostra (~25% do texto), sem áudio
//   história não lançada / sem conta / sem 18+ ....... nada

export type AccessLevel = "full" | "sample" | "none";
export type AccessReason =
  | "admin"
  | "premium"
  | "always_free" // sempre grátis (sem prazo); vence o grátis do mês quando as duas valem
  | "free_month" // grátis do mês dentro da janela
  | "free_plan" // conta grátis: só a amostra
  | "not_released" // rascunho ou publish_at no futuro
  | "signed_out"; // sem conta, ou conta sem 18+ confirmado

export type StoryAccess = {
  level: AccessLevel;
  reason: AccessReason;
  /** Narração/som ambiente disponíveis (só com acesso completo). */
  audio: boolean;
};

export type FreeWindow = { startsAt: string; endsAt: string };

export interface AccessInput {
  signedIn: boolean;
  /** Conta com 18+ confirmado (profiles.adult_confirmed_at + status). Padrão: true quando há conta. */
  isAdult?: boolean;
  isAdmin?: boolean;
  hasPremium: boolean;
  status: "draft" | "published" | null;
  publishAt: string | null;
  /** Janela da grátis do mês desta história (a vigente, se houver). */
  freeWindow?: FreeWindow | null;
  /** História sempre grátis (stories.always_free / story_catalog.always_free). */
  alwaysFree?: boolean;
}

export function isReleased(story: { status: string | null; publishAt: string | null }, now: Date = new Date()) {
  return story.status === "published" && !!story.publishAt && new Date(story.publishAt) <= now;
}

export function isFreeWindowActive(window: FreeWindow | null | undefined, now: Date = new Date()) {
  return !!window && new Date(window.startsAt) <= now && now < new Date(window.endsAt);
}

const full = (reason: AccessReason): StoryAccess => ({ level: "full", reason, audio: true });

export function storyAccess(input: AccessInput, now: Date = new Date()): StoryAccess {
  if (!input.signedIn) return { level: "none", reason: "signed_out", audio: false };
  if (input.isAdmin) return full("admin");
  if (input.isAdult === false) return { level: "none", reason: "signed_out", audio: false };
  if (!isReleased({ status: input.status, publishAt: input.publishAt }, now)) return { level: "none", reason: "not_released", audio: false };
  if (input.hasPremium) return full("premium");
  if (input.alwaysFree) return full("always_free");
  if (isFreeWindowActive(input.freeWindow, now)) return full("free_month");
  return { level: "sample", reason: "free_plan", audio: false };
}

/** Na biblioteca/cards: mostra cadeado quando a pessoa só tem a amostra. */
export function isLocked(access: StoryAccess): boolean {
  return access.level !== "full";
}

/**
 * Progresso salvo é sempre sobre o TEXTO COMPLETO (0–1). Na amostra, a rolagem vai de 0 a 1 dentro dela:
 * converte com a proporção que a amostra cobre (`sample_ratio` de story_sample).
 */
export function samplePositionToFull(samplePosition: number, sampleRatio: number): number {
  return Math.min(1, Math.max(0, samplePosition) * Math.max(0, sampleRatio));
}

export function fullPositionToSample(fullPosition: number, sampleRatio: number): number {
  if (sampleRatio <= 0) return 0;
  return Math.min(1, Math.max(0, fullPosition) / sampleRatio);
}
