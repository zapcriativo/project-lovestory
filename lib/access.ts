// Espelho, para a interface, da função SQL public.story_access (migration 20261228000000).
// A decisão que vale é a do banco (RLS + story_sample); isto só escolhe o que mostrar.
//
//   Premium (ou cancelada dentro do período) ......... completo (texto + áudio)
//   sempre grátis (stories.always_free) .............. completo (texto + áudio) para qualquer pessoa, com ou sem conta, sem prazo
//   grátis do mês, com a janela vigente .............. completo (texto + áudio) para qualquer pessoa, com ou sem conta
//   conta grátis OU VISITANTE (sem login) ............ amostra (~25% do texto), sem áudio
//   história não lançada / conta sem 18+ ............. nada
//
// O visitante lê exatamente como uma conta grátis; o que a conta acrescenta é progresso, biblioteca, seguir e a
// possibilidade de assinar. Por isso o convite ao fim da amostra muda (`gate`): visitante -> entrar; conta grátis -> Premium.

export type AccessLevel = "full" | "sample" | "none";
export type AccessReason =
  | "admin"
  | "premium"
  | "always_free" // sempre grátis (sem prazo); vence o grátis do mês quando as duas valem
  | "free_month" // grátis do mês dentro da janela
  | "free_plan" // conta grátis ou visitante: só a amostra
  | "not_released" // rascunho ou publish_at no futuro
  | "signed_out"; // conta sem 18+ confirmado (visitante NÃO cai aqui: lê como conta grátis)

/**
 * Convite a mostrar quando o acesso é só a amostra (null com acesso completo ou sem acesso):
 *  - "login": a pessoa é visitante -> "Entre ou crie sua conta para continuar" (depois, Premium);
 *  - "premium": a pessoa tem conta grátis -> "Assine o Premium para ler/ouvir tudo".
 */
export type ReadGate = "login" | "premium" | null;

export type StoryAccess = {
  level: AccessLevel;
  reason: AccessReason;
  /** Narração/som ambiente disponíveis (só com acesso completo). */
  audio: boolean;
  /** Qual convite mostrar ao fim da amostra (ver ReadGate). */
  gate: ReadGate;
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

const full = (reason: AccessReason): StoryAccess => ({ level: "full", reason, audio: true, gate: null });
const none = (reason: AccessReason): StoryAccess => ({ level: "none", reason, audio: false, gate: null });

export function storyAccess(input: AccessInput, now: Date = new Date()): StoryAccess {
  // Visitante (sem conta): Premium, admin e 18+ de perfil não existem para ele; o resto é igual à conta grátis.
  const visitor = !input.signedIn;
  if (!visitor && input.isAdmin) return full("admin");
  if (!visitor && input.isAdult === false) return none("signed_out");
  if (!isReleased({ status: input.status, publishAt: input.publishAt }, now)) return none("not_released");
  if (!visitor && input.hasPremium) return full("premium");
  if (input.alwaysFree) return full("always_free");
  if (isFreeWindowActive(input.freeWindow, now)) return full("free_month");
  return { level: "sample", reason: "free_plan", audio: false, gate: visitor ? "login" : "premium" };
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
