"use server";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { characterAvatarUrl, requireViewer } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { guided_sessions } from "@/lib/db/schema";
import { GUIDED_SIGNED_URL_TTL_SECONDS, signGuidedMediaFor } from "@/lib/guided-media";
import { loadGuidedCatalog, loadGuidedNarrators } from "@/lib/guided/catalog";
import { DEFAULT_GUIDED_OPTIONS, FURNITURE_IDS, RESTRICTION_IDS, TOY_IDS, type GuidedLineKind, type GuidedOptions } from "@/lib/guided/options";
import { buildGuidedPlan, planMediaPaths, type GuidedSegmentKind } from "@/lib/guided/session";

// Prazer Guiado (leitora): monta a sessão no servidor. O acesso vem do banco (RLS + can_use_guided +
// readable_guided_media): sem Premium o catálogo só traz as introduções, e a sessão volta com `locked: true`.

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
  /** true = conta sem Premium: só a introdução; depois, mostrar o convite para /assinatura. */
  locked: boolean;
  level: 1 | 2;
  /** Soma dos segmentos (pode ser menor que o pedido se houver poucos atos prontos). */
  totalSeconds: number;
  targetSeconds: number;
  segments: GuidedSessionSegment[];
  /** Primeira faixa (compatibilidade). */
  music: { id: string; title: string; url: string } | null;
  /** Lista na ordem de reprodução (inclui a primeira; até 8). Uma só = loop; várias = em sequência, voltando à primeira. */
  musicTracks: { id: string; title: string; url: string }[];
  /** Falas `pular` do nível, assinadas. Conta grátis: []. */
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
  | { ok: false; code: "invalid" | "not_adult" | "no_content" | "error"; error: string };

/**
 * Inicia uma sessão. Entrada: as escolhas da tela (ver `GuidedSessionInput`; tudo tem padrão). Saída: o roteiro com URLs
 * assinadas (TTL 3 h) e o registro em guided_sessions. Conta sem Premium: `locked: true` e só o segmento de introdução
 * (ou nenhum, se não houver introdução pronta). Erros: `invalid` (escolhas inválidas), `not_adult` (conta sem idade
 * confirmada), `no_content` (Premium, mas nada pronto/publicado para essas escolhas), `error` (falha inesperada).
 */
export async function startGuidedSession(input: GuidedSessionInput): Promise<GuidedSessionResult> {
  const viewer = await requireViewer();
  if (!viewer.isAdult) return { ok: false, code: "not_adult", error: "Confirme sua idade para usar o Prazer Guiado." };
  const parsed = optionsSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, code: "invalid", error: "Confira as escolhas." };
  const options: GuidedOptions = {
    ...parsed.data,
    furniture: [...new Set(parsed.data.furniture)] as GuidedOptions["furniture"],
    exclude: [...new Set(parsed.data.exclude)] as GuidedOptions["exclude"],
    toys: [...new Set(parsed.data.toys)] as GuidedOptions["toys"],
    narratorId: parsed.data.narratorId ?? null,
  };

  let loaded;
  try {
    loaded = await withViewer(viewer.id, async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(sql`select public.can_use_guided() as ok`);
      const catalog = await loadGuidedCatalog(tx);
      const narrators = await loadGuidedNarrators(tx);
      return { canUse: Boolean(rows[0]?.ok), catalog, narrators };
    });
  } catch (e) {
    console.error("[guided] catálogo", e);
    return { ok: false, code: "error", error: "Não foi possível preparar a sessão. Tente de novo." };
  }

  const locked = !loaded.canUse;
  const plan = buildGuidedPlan(loaded.catalog, options, Math.random, { introOnly: locked });
  if (!locked && !plan.segments.some((s) => s.kind === "ato" || s.kind === "aquecimento")) {
    return { ok: false, code: "no_content", error: "Ainda não há atos prontos para essas escolhas. Tente outros móveis ou restrições." };
  }

  const urls = await signGuidedMediaFor(viewer.id, planMediaPaths(plan), GUIDED_SIGNED_URL_TTL_SECONDS);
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
  const skipLines: GuidedSkipLineOut[] = locked
    ? []
    : plan.skipLines.flatMap((l) => {
        const audioUrl = urls.get(l.audioPath);
        return audioUrl ? [{ lineId: l.lineId, audioUrl, seconds: l.seconds, text: l.text }] : [];
      });
  const skipped = { warmups: plan.skipped.warmups.length, acts: plan.skipped.acts.length, short: !locked && plan.totalSeconds < plan.targetSeconds * 0.7 };
  if (!locked && (skipped.warmups || skipped.acts || skipped.short)) {
    console.warn(`[guided] sessão com conteúdo faltando: ${skipped.warmups} passos e ${skipped.acts} atos fora (${plan.skipped.warmups.concat(plan.skipped.acts).map((x) => `${x.name}:${x.reason}`).join(", ")}); ${plan.totalSeconds}s de ${plan.targetSeconds}s`);
  }
  const musicTracks = plan.musicTracks.flatMap((m) => {
    const url = m.audioPath ? urls.get(m.audioPath) : undefined;
    return url ? [{ id: m.id, title: m.title, url }] : [];
  });
  const narratorRow = loaded.narrators.find((n) => n.id === options.narratorId) ?? loaded.narrators[0] ?? null;

  let sessionId: string;
  try {
    sessionId = await withViewer(viewer.id, async (tx) => {
      const [row] = await tx
        .insert(guided_sessions)
        .values({ user_id: viewer.id, options: { ...options, narratorId: narratorRow?.id ?? null }, planned_seconds: plan.totalSeconds, locked })
        .returning({ id: guided_sessions.id });
      return row.id;
    });
  } catch (e) {
    console.error("[guided] registro da sessão", e);
    return { ok: false, code: "error", error: "Não foi possível iniciar a sessão. Tente de novo." };
  }

  return {
    ok: true,
    sessionId,
    locked,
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
