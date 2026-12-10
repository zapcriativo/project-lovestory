"use client";
/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GuidedSession, GuidedSessionCue } from "@/lib/actions/guided";
import { SceneMusic } from "@/components/scene-music";
import { Layer } from "@/components/image-layer";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { formatDuration } from "@/lib/format";

/** Volume da música (0–1): normal e abaixada enquanto a narradora fala. */
const MUSIC_VOLUME = 0.4;
const MUSIC_DUCKED = 0.12;
/** Fala que já passou há mais que isso (ex.: depois de pular) não é tocada. */
const LATE_CUE_SECONDS = 4;
/** Aviso de URL expirando: quando faltar menos que isso, paramos e pedimos para reiniciar. */
const EXPIRY_MARGIN_MS = 30_000;

/** WAV de silêncio: tocá-lo dentro do clique libera o <audio> no iOS para as falas que vêm depois. */
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

/** Recursos de áudio que precisam nascer dentro do clique em Iniciar (regra do iOS/Safari). */
export type GuidedAudioKit = { ctx: AudioContext | null; voice: HTMLAudioElement };

/** Cria e destrava o AudioContext e o <audio> das falas. Chame SÍNCRONO no handler do clique, antes de qualquer await. */
export function createGuidedAudioKit(): GuidedAudioKit {
  let ctx: AudioContext | null = null;
  try {
    const AC = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) {
      ctx = new AC();
      ctx.resume().catch(() => {});
    }
  } catch {
    ctx = null;
  }
  const voice = new Audio();
  voice.preload = "auto";
  voice.src = SILENT_WAV;
  voice.play().catch(() => {});
  return { ctx, voice };
}

/** Libera os recursos do kit (usado quando a sessão não abre ou é encerrada). */
export function disposeGuidedAudioKit(kit: GuidedAudioKit) {
  kit.voice.pause();
  kit.voice.removeAttribute("src");
  kit.voice.load();
  kit.ctx?.close().catch(() => {});
}

/** Tira as marcas de narração ([breath], [pause]…) e etiquetas da fala para mostrar como legenda. */
export function cleanCaption(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?…])/g, "$1")
    .trim();
}

type WakeLockLike = { release: () => Promise<void> };

/**
 * Sessão do Prazer Guiado em tela cheia. Relógio próprio: pausar congela tudo (relógio, fala e música). Cada segmento
 * tem uma ilustração e falas disparadas em `cue.at`; entre elas só toca a música. Quem decide o que a conta pode ouvir é
 * o servidor (conta grátis chega só com a introdução): aqui só se mostra o convite ao fim.
 */
export function GuidedPlayer({ session, kit, onExit }: { session: GuidedSession; kit: GuidedAudioKit; onExit: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { segments, locked } = session;

  const starts = useMemo(() => {
    const out: number[] = [];
    let acc = 0;
    for (const s of segments) {
      out.push(acc);
      acc += s.seconds;
    }
    return out;
  }, [segments]);
  const total = useMemo(() => segments.reduce((sum, s) => sum + s.seconds, 0), [segments]);

  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(total > 0);
  const [finished, setFinished] = useState(total === 0);
  const [expired, setExpired] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [musicOn, setMusicOn] = useState(true);
  const [voiceActive, setVoiceActive] = useState(false);
  const [caption, setCaption] = useState<{ key: string; text: string } | null>(null);

  const elapsedRef = useRef(0);
  const playingRef = useRef(total > 0);
  const firedRef = useRef(new Set<string>());
  const voiceRef = useRef(kit.voice);
  const exitedRef = useRef(false);
  const playBtnRef = useRef<HTMLButtonElement>(null);
  const musicRef = useRef<SceneMusic | null>(null);
  const captionUntilRef = useRef(0);

  const segIndexAt = useCallback(
    (t: number) => {
      let idx = 0;
      for (let i = 0; i < starts.length; i++) if (starts[i] <= t) idx = i;
      return idx;
    },
    [starts],
  );

  const setPlay = useCallback((v: boolean) => {
    playingRef.current = v;
    setPlaying(v);
  }, []);

  const finish = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    setFinished(true);
  }, []);

  const playCue = useCallback(
    (cue: GuidedSessionCue, key: string) => {
      const el = voiceRef.current;
      el.src = cue.audioUrl;
      el.play().catch(() => {});
      setCaption({ key, text: cleanCaption(cue.text) });
      captionUntilRef.current = elapsedRef.current + cue.seconds + 1.2;
    },
    [],
  );

  // Diálogo nativo: showModal na entrada (trava de foco, fundo inerte). Esc pede confirmação em vez de fechar.
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    playBtnRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Estado da voz (para abaixar a música).
  useEffect(() => {
    const el = voiceRef.current;
    const on = () => setVoiceActive(true);
    const off = () => setVoiceActive(false);
    el.addEventListener("playing", on);
    el.addEventListener("pause", off);
    el.addEventListener("ended", off);
    el.addEventListener("error", off);
    return () => {
      el.removeEventListener("playing", on);
      el.removeEventListener("pause", off);
      el.removeEventListener("ended", off);
      el.removeEventListener("error", off);
      el.pause();
    };
  }, []);

  // Música em loop (AudioContext criado no clique).
  useEffect(() => {
    if (!session.music || !kit.ctx) return;
    const music = new SceneMusic(session.music.url, kit.ctx);
    music.unlock();
    musicRef.current = music;
    return () => {
      music.dispose();
      musicRef.current = null;
    };
  }, [session.music, kit.ctx]);

  // Volume da música: ligada, tocando e (abaixada se houver fala).
  useEffect(() => {
    const m = musicRef.current;
    if (!m) return;
    if (!musicOn || !playing || finished) m.set(0, finished ? 4 : 0.6);
    else m.set(voiceActive ? MUSIC_DUCKED : MUSIC_VOLUME, voiceActive ? 0.4 : 1.5);
  }, [musicOn, playing, finished, voiceActive]);

  // Pausa/retomada da voz junto com o relógio.
  useEffect(() => {
    const el = voiceRef.current;
    if (!playing) el.pause();
    else if (el.currentTime > 0 && !el.ended && el.src && !el.src.startsWith("data:")) el.play().catch(() => {});
  }, [playing]);

  // Relógio da sessão e disparo das falas.
  useEffect(() => {
    if (total === 0) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      if (!playingRef.current) return;
      if (Date.parse(session.expiresAt) - Date.now() < EXPIRY_MARGIN_MS) {
        setExpired(true);
        playingRef.current = false;
        setPlaying(false);
        return;
      }
      const t = Math.min(total, elapsedRef.current + Math.min(dt, 1));
      elapsedRef.current = t;
      setElapsed(t);
      const si = segIndexAt(t);
      const local = t - starts[si];
      segments[si].cues.forEach((cue, ci) => {
        const key = `${si}:${ci}`;
        if (firedRef.current.has(key) || cue.at > local) return;
        firedRef.current.add(key);
        if (local - cue.at <= LATE_CUE_SECONDS) playCue(cue, key);
      });
      if (captionUntilRef.current && t > captionUntilRef.current) {
        captionUntilRef.current = 0;
        setCaption(null);
      }
      if (t >= total) finish();
    }, 200);
    return () => window.clearInterval(id);
  }, [total, segments, starts, segIndexAt, playCue, finish, session.expiresAt]);

  // Tela acesa enquanto toca (reobtém ao voltar para a aba).
  useEffect(() => {
    if (!playing) return;
    let lock: WakeLockLike | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockLike> } }).wakeLock;
        if (!wl || document.visibilityState !== "visible") return;
        const got = await wl.request("screen");
        if (cancelled) got.release().catch(() => {});
        else lock = got;
      } catch {
        // sem Wake Lock (ou bateria fraca): a sessão segue normalmente
      }
    };
    void request();
    const onVisible = () => {
      if (document.visibilityState === "visible") void request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, [playing]);

  const segIdx = segments.length ? segIndexAt(elapsed) : 0;
  const seg = segments[segIdx];
  const hasNext = segIdx < segments.length - 1;

  const skip = useCallback(() => {
    if (!segments.length) return;
    const next = segIndexAt(elapsedRef.current) + 1;
    voiceRef.current.pause();
    voiceRef.current.currentTime = 0;
    setCaption(null);
    captionUntilRef.current = 0;
    if (next >= segments.length) {
      elapsedRef.current = total;
      setElapsed(total);
      finish();
      return;
    }
    elapsedRef.current = starts[next];
    setElapsed(starts[next]);
  }, [segments.length, segIndexAt, total, starts, finish]);

  // Tela de bloqueio / fones: Media Session.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: "Prazer Guiado",
        artist: session.narrator?.name ?? "Entrelinhas",
        artwork: session.narrator?.avatarUrl ? [{ src: session.narrator.avatarUrl, sizes: "512x512" }] : [],
      });
      ms.setActionHandler("play", () => setPlay(true));
      ms.setActionHandler("pause", () => setPlay(false));
      ms.setActionHandler("nexttrack", skip);
    } catch {
      // navegador sem suporte a alguma ação
    }
    return () => {
      try {
        ms.metadata = null;
        ms.setActionHandler("play", null);
        ms.setActionHandler("pause", null);
        ms.setActionHandler("nexttrack", null);
      } catch {
        // ignora
      }
    };
  }, [session.narrator, setPlay, skip]);

  // Imagens: a atual, a anterior (durante o fade) e a próxima (pré-carregada).
  const [prevIdx, setPrevIdx] = useState(segIdx);
  const [lastIdx, setLastIdx] = useState(segIdx);
  if (lastIdx !== segIdx) {
    setPrevIdx(lastIdx);
    setLastIdx(segIdx);
  }
  const visible = new Set([segIdx, prevIdx, segIdx + 1].filter((i) => i >= 0 && i < segments.length));
  const showAvatar = !finished && seg && !seg.imageUrl;

  const requestClose = () => {
    setConfirmEnd(true);
  };
  // Único caminho de saída: também vale quando o navegador fecha o <dialog> sozinho (2º Esc no Chrome).
  const exit = () => {
    if (exitedRef.current) return;
    exitedRef.current = true;
    ref.current?.close();
    onExit();
  };

  const ctrl =
    "inline-flex size-12 items-center justify-center rounded-full bg-night/60 text-cream ring-1 ring-line transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:opacity-40";
  const pct = total ? Math.min(100, Math.round((elapsed / total) * 100)) : 100;
  const narratorName = session.narrator?.name ?? "A narradora";

  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label="Sessão do Prazer Guiado"
      onClose={exit}
      onCancel={(e) => {
        e.preventDefault();
        if (finished || expired) exit();
        else requestClose();
      }}
      className="m-0 h-dvh max-h-none w-dvw max-w-none overflow-hidden border-0 bg-night p-0 text-cream backdrop:bg-black"
    >
      <div className="relative flex h-dvh flex-col overflow-hidden bg-gradient-to-b from-wine via-plum to-night">
        {/* Ilustrações em tela cheia */}
        <div className="absolute inset-0" aria-hidden={!seg?.imageUrl}>
          {segments.map(
            (s, i) => s.imageUrl && visible.has(i) && <Layer key={i} src={s.imageUrl} active={i === segIdx && !finished} alt={s.name} />,
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-night/70 via-transparent to-night/90" />
        </div>

        {/* Topo */}
        <div className="relative flex items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
          {session.narrator?.avatarUrl ? (
            <img src={session.narrator.avatarUrl} alt={session.narrator.avatarAlt ?? narratorName} className="size-11 rounded-full object-cover ring-2 ring-rose/60" />
          ) : (
            <span className="inline-flex size-11 items-center justify-center rounded-full bg-wine ring-2 ring-rose/60">
              <Icon name="mic" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-muted">{narratorName}</p>
            <h2 className="truncate font-serif text-xl leading-tight text-cream">{finished ? "Sessão encerrada" : (seg?.name ?? "Prazer Guiado")}</h2>
          </div>
          <button type="button" onClick={finished || expired ? exit : requestClose} aria-label="Encerrar sessão" className={ctrl}>
            <Icon name="x" className="size-6" />
          </button>
        </div>

        {/* Centro: narradora (introdução/final) ou espaço para a ilustração */}
        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          {showAvatar &&
            (session.narrator?.avatarUrl ? (
              <img
                src={session.narrator.avatarUrl}
                alt=""
                className="size-40 rounded-full object-cover shadow-2xl shadow-black/60 ring-2 ring-rose/50 md:size-56"
              />
            ) : (
              <span className="inline-flex size-32 items-center justify-center rounded-full bg-wine ring-2 ring-rose/50">
                <Icon name="heart-flame" className="size-14 text-rose" />
              </span>
            ))}

          {finished && !expired && (
            <div className="relative max-w-md space-y-4 rounded-2xl border border-line/60 bg-night/80 p-6 backdrop-blur">
              {locked ? (
                <>
                  <h3 className="font-serif text-2xl text-cream">Quer continuar?</h3>
                  <p className="text-sm text-muted">
                    Você ouviu a introdução. A sessão completa, com atos guiados, ilustrações e música, é exclusiva para assinantes Premium.
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
                    <Link href="/assinatura" className={buttonStyles.primary}>
                      Conhecer o Premium
                    </Link>
                    <button type="button" onClick={exit} className={buttonStyles.ghost}>
                      Voltar
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h3 className="font-serif text-2xl text-cream">Foi um prazer guiar vocês</h3>
                  <p className="text-sm text-muted">Quando quiserem, montem outra sessão com escolhas diferentes.</p>
                  <button type="button" onClick={exit} className={buttonStyles.primary} autoFocus>
                    Voltar
                  </button>
                </>
              )}
            </div>
          )}

          {expired && !finished && (
            <div role="alert" className="relative max-w-md space-y-3 rounded-2xl border border-amber/40 bg-night/85 p-6 backdrop-blur">
              <h3 className="font-serif text-2xl text-cream">A sessão expirou</h3>
              <p className="text-sm text-muted">Os arquivos desta sessão só ficam disponíveis por algumas horas. Inicie uma nova sessão para continuar.</p>
              <button type="button" onClick={exit} className={buttonStyles.primary} autoFocus>
                Voltar e iniciar de novo
              </button>
            </div>
          )}
        </div>

        {/* Legenda da fala atual (leitoras de tela anunciam com educação) */}
        <div className="relative px-6 pb-3 text-center" aria-live="polite" aria-atomic="true">
          {caption && !finished && (
            <p key={caption.key} className="mx-auto max-w-xl text-balance font-serif text-lg italic leading-snug text-cream drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)] md:text-xl">
              {caption.text}
            </p>
          )}
        </div>

        {/* Controles */}
        <div className="relative space-y-3 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="space-y-1">
            <div
              role="progressbar"
              aria-label="Progresso da sessão"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-valuetext={`${formatDuration(elapsed)} de ${formatDuration(total)}`}
              className="h-1.5 w-full overflow-hidden rounded-full bg-night/70 ring-1 ring-line/60"
            >
              <div className="h-full rounded-full bg-rose transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </div>
            <div className="flex justify-between text-xs tabular-nums text-muted">
              <span>{formatDuration(elapsed)}</span>
              <span>{formatDuration(total)}</span>
            </div>
          </div>

          {!finished && !expired && (
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => setMusicOn((v) => !v)}
                aria-pressed={musicOn}
                aria-label={musicOn ? "Desligar a música" : "Ligar a música"}
                disabled={!session.music}
                className={cx(ctrl, "relative", !musicOn && "text-muted")}
              >
                <Icon name="music" className="size-5" />
                {!musicOn && <span aria-hidden className="absolute h-0.5 w-7 rotate-45 rounded bg-current" />}
              </button>
              <button
                type="button"
                onClick={() => setPlay(!playing)}
                aria-label={playing ? "Pausar" : "Retomar"}
                ref={playBtnRef}
                className="flex size-20 shrink-0 items-center justify-center rounded-full bg-rose text-night shadow-lg shadow-rose/25 transition hover:bg-rose-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
              >
                <Icon name={playing ? "pause" : "play"} className="size-9" />
              </button>
              <button type="button" onClick={skip} disabled={!hasNext && segments.length <= 1} aria-label={hasNext ? "Pular para o próximo passo" : "Ir para o fim"} className={ctrl}>
                <Icon name="arrow-right" className="size-5" />
              </button>
            </div>
          )}
        </div>

        {/* Confirmação de encerramento */}
        {confirmEnd && !finished && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/70 px-6" role="alertdialog" aria-labelledby="guided-end-title">
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-plum p-6">
              <h3 id="guided-end-title" className="font-serif text-2xl text-cream">
                Encerrar a sessão?
              </h3>
              <p className="text-sm text-muted">Ao sair, a sessão não pode ser retomada de onde parou.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setConfirmEnd(false)} autoFocus className={cx(buttonStyles.primary, "flex-1")}>
                  Continuar
                </button>
                <button type="button" onClick={exit} className={cx(buttonStyles.outline, "flex-1")}>
                  Encerrar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
