"use server";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { characterAvatarUrl, getViewer } from "@/lib/data";
import { pgErrorCode, withViewer, type Tx } from "@/lib/db/client";
import { guided_sessions } from "@/lib/db/schema";
import { GUIDED_SIGNED_URL_TTL_SECONDS, signGuidedMediaIn } from "@/lib/guided-media";
import { guidedAccessFromDb, type GuidedErrorCode } from "@/lib/guided/access";
import { loadGuidedCatalog, loadGuidedNarrators } from "@/lib/guided/catalog";
import { DEFAULT_GUIDED_OPTIONS, FURNITURE_IDS, RESTRICTION_IDS, TOY_IDS, type GuidedLineKind, type GuidedOptions } from "@/lib/guided/options";
import { buildGuidedPlan, planMediaPaths, seededRandom, type GuidedSegmentKind } from "@/lib/guided/session";

// Prazer Guiado (leitora): monta a sessão no servidor. Login obrigatório. O acesso vem do banco (`guided_access()`, RLS,
// `readable_guided_media`): Premium/admin ilimitado; conta grátis faz UMA sessão completa, uma única vez, para sempre
// (`guided_sessions.free_trial`, índice único parcial); quem já usou vê o convite (`guided_free_used`).

const ids = (list: readonly string[]) => z.enum(list as [string, ...string[]]);

const optionsSchema = z.object({
  couple: z.literal("hetero").default("hetero"),
  furniture: z.array(ids(FURNITURE_IDS)).max(FURNITURE_IDS.length).default([]),
  // Sem `exclude` informado vale o padrão (anal excluído: opt-in). Lista vazia explícita = aceita tudo.
  exclude: z.array(ids(RESTRICTION_IDS)).max(RESTRICTION_IDS.length).default([...DEFAULT_GUIDED_OPTIONS.exclude]),
  toys: z.array(ids(TOY_IDS)).max(TOY_IDS.length).default([]),
  level: z.union([z.literal(1), z.literal(2)]).default(1),
  minutes: z.union([z.literal(15), z.literal(30), z.literal(45)]).default(15),
  narratorId: z.uuid().nullish(),
  music: z.union([z.literal("random"), z.literal("none"), z.uuid()]).default("random"),
});

export type GuidedSessionInput = z.input<typeof optionsSchema>;

export type GuidedSessionCue = {
  /** Segundo dentro do segmento em que a fala (ou a parte dela) começa. */
  at: number;
  lineId: string;
  kind: GuidedLineKind;
  /** null = parte só com a ação de música (marca no fim da fala): `seconds` é 0 e `text` vazio. */
  audioUrl: string | null;
  /** Duração do áudio (s). */
  seconds: number;
  /** Texto da parte (legenda), SEM as marcas de música mas ainda com [breath]/[sigh]/[moan*]/[pause] (a tela limpa). */
  text: string;
  /**
   * Ação de música no começo deste cue: "play" liga a faixa (ou retoma de onde parou), "pause" pausa com fade. Uma fala com
   * [playmusic]/[pausemusic] no texto vira um cue por parte, em sequência; o cue depois da marca carrega a ação.
   */
  music: "play" | "pause" | null;
};

/** Fala do botão "Vamos para o próximo": a tela sorteia uma e toca antes de avançar. */
export type GuidedSkipLineOut = { lineId: string; audioUrl: string; seconds: number; text: string };

export type GuidedSessionSegment = {
  kind: GuidedSegmentKind;
  actId: string | null;
  name: string;
  /** Ilustração assinada; null na introdução e no final (mostre a narradora). */
  imageUrl: string | null;
  seconds: number;
  cues: GuidedSessionCue[];
};

export type GuidedSession = {
  sessionId: string;
  /** Obsoleto: sempre false (não existe mais o modo "só introdução"). */
  locked: boolean;
  /** true = esta é a sessão grátis da conta (a única; já foi gasta ao iniciar). */
  freeTrial: boolean;
  level: 1 | 2;
  /** Soma dos segmentos (pode ser menor que o pedido se houver poucos atos prontos). */
  totalSeconds: number;
  targetSeconds: number;
  segments: GuidedSessionSegment[];
  /** Primeira faixa (compatibilidade). */
  music: { id: string; title: string; url: string } | null;
  /** Lista na ordem de reprodução (inclui a primeira; até 8). Uma só = loop; várias = em sequência, voltando à primeira. */
  musicTracks: { id: string; title: string; url: string }[];
  /** Falas `pular` do nível, assinadas. */
  skipLines: GuidedSkipLineOut[];
  /**
   * O que ficou de fora por não estar pronto (sem imagem, instrução ou incentivo com áudio), só para aviso do admin/QA:
   * `warmups`/`acts` = quantos passos/atos que caberiam nas escolhas; `short` = a sessão ficou bem menor que o pedido.
   */
  skipped: { warmups: number; acts: number; short: boolean };
  narrator: { id: string; name: string; avatarUrl: string | null; avatarAlt: string | null } | null;
  /** Quando as URLs assinadas expiram (ISO). */
  expiresAt: string;
};

export type GuidedSessionResult =
  | ({ ok: true } & GuidedSession)
  | {
      ok: false;
      /**
       * `not_signed_in` (visitante), `not_adult` (sem idade confirmada), `invalid` (escolhas inválidas), `guided_free_used` (conta grátis
       * que já usou a sessão; mostrar o convite para /assinatura),
       * `no_content` (nada pronto/publicado para essas escolhas; NÃO gasta a sessão grátis), `error` (falha; NÃO gasta a sessão grátis).
       */
      code: GuidedErrorCode;
      error: string;
    };

class GuidedAbort extends Error {
  constructor(readonly result: Extract<GuidedSessionResult, { ok: false }>) {
    super(result.code);
  }
}

const abort = (code: Extract<GuidedSessionResult, { ok: false }>["code"], error: string): never => {
  throw new GuidedAbort({ ok: false, code, error });
};

const FREE_USED_MESSAGE = "Você já usou a sua sessão grátis do Prazer Guiado. Assine o Premium para continuar.";
const NOT_SIGNED_IN_MESSAGE = "Entre na sua conta para usar o Prazer Guiado.";

type Viewer = NonNullable<Awaited<ReturnType<typeof getViewer>>>;

/**
 * Monta o roteiro (sorteio aleatório), registra a sessão e assina os arquivos, TUDO na mesma transação:
 * se qualquer passo antes de entregar falhar (catálogo, sem conteúdo, assinatura), nada fica registrado e a sessão grátis
 * NÃO é gasta. Registrar vem antes de assinar porque a regra de arquivos no banco (readable_guided_media) só libera os
 * arquivos completos de conta grátis nesta MESMA transação, depois que a linha da sessão grátis existe (`guided_free_delivering()`):
 * numa chamada posterior a conta grátis só consegue o áudio das introduções.
 */
async function assembleSession(
  tx: Tx,
  viewer: Viewer,
  options: GuidedOptions,
  freeTrial: boolean,
): Promise<GuidedSession> {
  const catalog = await loadGuidedCatalog(tx);
  const narrators = await loadGuidedNarrators(tx);
  const plan = buildGuidedPlan(catalog, options, seededRandom(Math.floor(Math.random() * 2 ** 31)));
  if (!plan.segments.some((s) => s.kind === "ato" || s.kind === "aquecimento")) {
    return abort("no_content", "Ainda não há atos prontos para essas escolhas. Tente outros móveis ou restrições.");
  }
  const narratorRow = narrators.find((n) => n.id === options.narratorId) ?? narrators[0] ?? null;

  let sessionId: string;
  try {
    const [row] = await tx
      .insert(guided_sessions)
      .values({
        user_id: viewer.id,
        options: { ...options, narratorId: narratorRow?.id ?? null },
        planned_seconds: plan.totalSeconds,
        free_trial: freeTrial,
      })
      .returning({ id: guided_sessions.id });
    sessionId = row.id;
  } catch (e) {
    // Outra aba gastou a sessão grátis no mesmo instante (índice único 23505) ou a política recusou (42501).
    const code = pgErrorCode(e);
    if (freeTrial && (code === "23505" || code === "42501")) return abort("guided_free_used", FREE_USED_MESSAGE);
    throw e;
  }

  const urls = await signGuidedMediaIn(tx, planMediaPaths(plan), GUIDED_SIGNED_URL_TTL_SECONDS);
  const segments: GuidedSessionSegment[] = plan.segments.map((s) => ({
    kind: s.kind,
    actId: s.actId,
    name: s.name,
    imageUrl: s.imagePath ? (urls.get(s.imagePath) ?? null) : null,
    seconds: s.seconds,
    cues: s.cues.flatMap((c): GuidedSessionCue[] => {
      // Parte só com a ação de música (sem arquivo) segue; parte com arquivo sem URL assinada é descartada.
      const audioUrl = c.audioPath ? (urls.get(c.audioPath) ?? null) : null;
      if (c.audioPath && !audioUrl) return [];
      return [{ at: c.at, lineId: c.lineId, kind: c.kind, audioUrl, seconds: c.seconds, text: c.text, music: c.music }];
    }),
  }));
  // Nada de áudio assinado nos atos/aquecimentos = falha de áudio/storage: desfaz tudo (a cota não é gasta).
  const audible = segments.some((s) => (s.kind === "ato" || s.kind === "aquecimento") && s.cues.some((c) => c.audioUrl));
  if (!audible) return abort("error", "Não foi possível preparar a sessão. Tente de novo.");

  const skipLines: GuidedSkipLineOut[] = plan.skipLines.flatMap((l) => {
    const audioUrl = urls.get(l.audioPath);
    return audioUrl ? [{ lineId: l.lineId, audioUrl, seconds: l.seconds, text: l.text }] : [];
  });
  const skipped = { warmups: plan.skipped.warmups.length, acts: plan.skipped.acts.length, short: plan.totalSeconds < plan.targetSeconds * 0.7 };
  if (skipped.warmups || skipped.acts || skipped.short) {
    console.warn(`[guided] sessão com conteúdo faltando: ${skipped.warmups} passos e ${skipped.acts} atos fora (${plan.skipped.warmups.concat(plan.skipped.acts).map((x) => `${x.name}:${x.reason}`).join(", ")}); ${plan.totalSeconds}s de ${plan.targetSeconds}s`);
  }
  const musicTracks = plan.musicTracks.flatMap((m) => {
    const url = m.audioPath ? urls.get(m.audioPath) : undefined;
    return url ? [{ id: m.id, title: m.title, url }] : [];
  });

  return {
    sessionId,
    locked: false,
    freeTrial,
    level: plan.level,
    totalSeconds: plan.totalSeconds,
    targetSeconds: plan.targetSeconds,
    segments,
    music: musicTracks[0] ?? null,
    musicTracks,
    skipLines,
    skipped,
    narrator: narratorRow
      ? { id: narratorRow.id, name: narratorRow.name, avatarUrl: characterAvatarUrl(narratorRow.avatar_path), avatarAlt: narratorRow.avatar_alt }
      : null,
    expiresAt: new Date(Date.now() + GUIDED_SIGNED_URL_TTL_SECONDS * 1000).toISOString(),
  };
}

async function guardViewer(): Promise<{ ok: true; viewer: Viewer } | { ok: false; result: Extract<GuidedSessionResult, { ok: false }> }> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, result: { ok: false, code: "not_signed_in", error: NOT_SIGNED_IN_MESSAGE } };
  if (!viewer.isAdult) return { ok: false, result: { ok: false, code: "not_adult", error: "Confirme sua idade para usar o Prazer Guiado." } };
  return { ok: true, viewer };
}

function failure(e: unknown, tag: string): Extract<GuidedSessionResult, { ok: false }> {
  if (e instanceof GuidedAbort) return e.result;
  console.error(`[guided] ${tag}`, e);
  return { ok: false, code: "error", error: "Não foi possível preparar a sessão. Tente de novo." };
}

/**
 * Inicia uma sessão (login obrigatório). Entrada: as escolhas da tela (ver `GuidedSessionInput`; tudo tem padrão). Saída: o
 * roteiro completo com URLs assinadas (TTL 3 h). Regra de acesso (decidida no banco, `guided_access()`):
 *  - Premium/admin: ilimitado; registra uma sessão normal.
 *  - Conta grátis com a sessão disponível: recebe a sessão COMPLETA e a cota é gasta ao iniciar (`freeTrial: true`), mas só se o
 *    roteiro chegar assinado: erro antes disso desfaz o registro e NÃO gasta. Duas abas ao mesmo tempo: só uma ganha.
 *  - Conta grátis que já usou: `guided_free_used` (sem conteúdo). Não existe retomada: sair ou recarregar perde a sessão.
 * Erros: `not_signed_in`, `not_adult`, `invalid`, `guided_free_used`, `no_content`, `error`.
 */
export async function startGuidedSession(input: GuidedSessionInput): Promise<GuidedSessionResult> {
  const guard = await guardViewer();
  if (!guard.ok) return guard.result;
  const { viewer } = guard;
  const parsed = optionsSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, code: "invalid", error: "Confira as escolhas." };
  const options: GuidedOptions = {
    ...parsed.data,
    furniture: [...new Set(parsed.data.furniture)] as GuidedOptions["furniture"],
    exclude: [...new Set(parsed.data.exclude)] as GuidedOptions["exclude"],
    toys: [...new Set(parsed.data.toys)] as GuidedOptions["toys"],
    narratorId: parsed.data.narratorId ?? null,
  };

  try {
    const session = await withViewer(viewer.id, async (tx) => {
      const { rows } = await tx.execute<{ access: string }>(sql`select public.guided_access() as access`);
      const access = guidedAccessFromDb(rows[0]?.access);
      if (access === "none") return abort("not_adult", "Confirme sua idade para usar o Prazer Guiado.");
      if (access === "free_used") return abort("guided_free_used", FREE_USED_MESSAGE);
      return assembleSession(tx, viewer, options, access === "free_available");
    });
    return { ok: true, ...session };
  } catch (e) {
    return failure(e, "início da sessão");
  }
}
