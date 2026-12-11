"use client";
/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GuidedSession, GuidedSessionCue } from "@/lib/actions/guided";
import { MusicPlaylist } from "@/components/music-playlist";
import { Layer } from "@/components/image-layer";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { cleanCaption, GuidedTimeline, pickSkipLine, shortSessionNotice, type MusicAction, type PlayRequest } from "@/components/guided-timeline";
import { formatDuration } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

export { cleanCaption };

/** Volume da música (0–1): normal e abaixada enquanto a narradora fala. */
const MUSIC_VOLUME = 0.4;
const MUSIC_DUCKED = 0.12;
/** Fade da música ao ligar/pausar por marca do roteiro (s). */
const MUSIC_FADE_IN = 3;
const MUSIC_FADE_OUT = 2.5;
/** Fade curto da fala interrompida ao pular (ms). */
const SKIP_FADE_MS = 180;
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

type WakeLockLike = { release: () => Promise<void> };

/**
 * Sessão do Prazer Guiado em tela cheia. Relógio próprio (`GuidedTimeline`, em guided-timeline.ts): pausar congela tudo
 * (relógio, fala e música). Cada segmento tem uma ilustração e falas disparadas em `cue.at`, uma por vez (a seguinte
 * espera na fila); entre elas só toca a música, que liga e desliga pelas marcas `music` dos cues. Quem decide o que a
 * conta pode ouvir é o servidor (conta grátis chega só com a introdução): aqui só se mostra o convite ao fim.
 */
export function GuidedPlayer({ session, kit, onExit }: { session: GuidedSession; kit: GuidedAudioKit; onExit: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { segments } = session;
  const t = useT();
  const skipLines = session.skipLines;

  const timeline = useMemo(() => new GuidedTimeline(segments), [segments]);
  const { total } = timeline;

  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(total > 0);
  const [finished, setFinished] = useState(total === 0);
  const [expired, setExpired] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [musicOn, setMusicOn] = useState(true);
  /** Último comando de música do roteiro. null = ainda não mandaram tocar (música parada). */
  const [musicCmd, setMusicCmd] = useState<MusicAction | null>(() => timeline.initialMusic());
  const [voiceActive, setVoiceActive] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [caption, setCaption] = useState<{ key: string; text: string } | null>(null);

  const playingRef = useRef(total > 0);
  const voiceRef = useRef(kit.voice);
  /** A voz está (ou vai estar, já pedimos o play) falando: o relógio não corta nem atropela. */
  const voiceBusyRef = useRef(false);
  const exitedRef = useRef(false);
  const playBtnRef = useRef<HTMLButtonElement>(null);
  const musicRef = useRef<MusicPlaylist | null>(null);
  const captionUntilRef = useRef(0);
  const lastSkipLineRef = useRef<string | null>(null);
  /** "Vamos para o próximo": fading = a fala corrente sai; line = a fala de pular toca (ao acabar, avança). */
  const skipPhaseRef = useRef<"idle" | "fading" | "line">("idle");
  const fadeTimerRef = useRef<number | null>(null);
  const advanceRef = useRef<() => void>(() => {});

  const setPlay = useCallback((v: boolean) => {
    playingRef.current = v;
    setPlaying(v);
  }, []);

  const finish = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    setFinished(true);
  }, []);

  const startVoice = useCallback((url: string, key: string, text: string, seconds: number) => {
    const el = voiceRef.current;
    voiceBusyRef.current = true;
    el.src = url;
    el.play().catch(() => {
      voiceBusyRef.current = false;
      if (skipPhaseRef.current === "line") advanceRef.current();
    });
    setCaption({ key, text: cleanCaption(text) });
    captionUntilRef.current = timeline.elapsed + seconds + 1.2;
  }, [timeline]);

  const playCue = useCallback(
    (req: PlayRequest<GuidedSessionCue>) => {
      if (!req.cue.audioUrl) return;
      startVoice(req.cue.audioUrl, req.key, req.cue.text, req.cue.seconds);
    },
    [startVoice],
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

  // Estado da voz (para abaixar a música) e fim da fala (libera o relógio e, no "próximo", avança).
  useEffect(() => {
    const el = voiceRef.current;
    const on = () => setVoiceActive(true);
    const off = () => setVoiceActive(false);
    const done = () => {
      voiceBusyRef.current = false;
      setVoiceActive(false);
      if (skipPhaseRef.current === "line") advanceRef.current();
    };
    el.addEventListener("playing", on);
    el.addEventListener("pause", off);
    el.addEventListener("ended", done);
    el.addEventListener("error", done);
    return () => {
      el.removeEventListener("playing", on);
      el.removeEventListener("pause", off);
      el.removeEventListener("ended", done);
      el.removeEventListener("error", done);
      if (fadeTimerRef.current) window.clearInterval(fadeTimerRef.current);
      el.pause();
    };
  }, []);

  // Música em loop (AudioContext criado no clique).
  useEffect(() => {
    const urls = session.musicTracks?.length ? session.musicTracks.map((t) => t.url) : session.music ? [session.music.url] : [];
    if (!urls.length || !kit.ctx) return;
    const music = new MusicPlaylist(urls, kit.ctx);
    music.unlock();
    musicRef.current = music;
    return () => {
      music.dispose();
      musicRef.current = null;
    };
  }, [session.music, session.musicTracks, kit.ctx]);

  const ducked = voiceActive || skipping;
  // Volume da música: só depois de um `play` do roteiro, ligada, com a sessão tocando e abaixada durante a fala.
  // `pause` do roteiro = fade-out e pausa guardando a posição (SceneMusic retoma de onde parou).
  useEffect(() => {
    const m = musicRef.current;
    if (!m) return;
    if (finished) m.set(0, 4);
    else if (!musicOn || !playing) m.set(0, 0.6);
    else if (musicCmd !== "play") m.set(0, MUSIC_FADE_OUT);
    else m.set(ducked ? MUSIC_DUCKED : MUSIC_VOLUME, ducked ? 0.4 : MUSIC_FADE_IN);
  }, [musicOn, playing, finished, ducked, musicCmd]);

  // Pausa/retomada da voz junto com o relógio. Pausar no meio do fade do "próximo" cancela o pulo.
  useEffect(() => {
    const el = voiceRef.current;
    if (!playing && skipPhaseRef.current === "fading") {
      if (fadeTimerRef.current) window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
      el.volume = 1;
      skipPhaseRef.current = "idle";
      setSkipping(false);
    }
    if (!playing) el.pause();
    else if (el.currentTime > 0 && !el.ended && el.src && !el.src.startsWith("data:")) el.play().catch(() => {});
  }, [playing]);

  // Relógio da sessão e disparo das falas (lógica em GuidedTimeline).
  useEffect(() => {
    if (total === 0) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      if (!playingRef.current || skipPhaseRef.current !== "idle") return;
      if (Date.parse(session.expiresAt) - Date.now() < EXPIRY_MARGIN_MS) {
        setExpired(true);
        playingRef.current = false;
        setPlaying(false);
        return;
      }
      const r = timeline.tick(dt, voiceBusyRef.current);
      setElapsed(r.elapsed);
      if (r.music) setMusicCmd(r.music);
      if (r.play) playCue(r.play);
      if (captionUntilRef.current && r.elapsed > captionUntilRef.current) {
        captionUntilRef.current = 0;
        setCaption(null);
      }
      if (r.finished) finish();
    }, 200);
    return () => window.clearInterval(id);
  }, [total, timeline, playCue, finish, session.expiresAt]);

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

  const segIdx = segments.length ? timeline.segmentIndexAt(elapsed) : 0;
  const seg = segments[segIdx];
  const hasNext = segIdx < segments.length - 1;

  /** Vai já para o segmento seguinte (ou para o encerramento), sem fala de pular. */
  const advance = useCallback(() => {
    skipPhaseRef.current = "idle";
    setSkipping(false);
    if (!segments.length) return;
    const next = timeline.segmentIndexAt(timeline.elapsed) + 1;
    const el = voiceRef.current;
    el.pause();
    el.currentTime = 0;
    voiceBusyRef.current = false;
    setCaption(null);
    captionUntilRef.current = 0;
    const music = timeline.skipTo(next);
    if (music) setMusicCmd(music);
    setElapsed(timeline.elapsed);
    if (next >= segments.length) finish();
  }, [segments.length, timeline, finish]);
  useEffect(() => {
    advanceRef.current = advance;
  }, [advance]);

  /**
   * "Vamos para o próximo": a fala corrente sai com um fade curto, a narradora diz uma fala de pular (a música segue,
   * abaixada como nas outras falas) e SÓ QUANDO ela acaba o segmento seguinte começa (o relógio fica parado), para a
   * instrução do próximo ato não atropelar. Sem falas de pular (conta grátis ou nenhuma pronta), avança direto.
   */
  const skip = useCallback(() => {
    if (!segments.length || skipPhaseRef.current !== "idle" || finished) return;
    // No último segmento não há "próximo": vai direto para o encerramento, sem fala de pular (só o fade da fala corrente).
    const isLast = timeline.segmentIndexAt(timeline.elapsed) >= segments.length - 1;
    const line = playingRef.current && !isLast ? pickSkipLine(skipLines, lastSkipLineRef.current) : null;
    const el = voiceRef.current;
    const talking = voiceBusyRef.current && !el.paused;
    if (!line && !talking) {
      advance();
      return;
    }
    if (line) lastSkipLineRef.current = line.lineId;
    skipPhaseRef.current = "fading";
    setSkipping(true);
    const afterFade = () => {
      if (exitedRef.current) return;
      if (!line) {
        advance();
        return;
      }
      skipPhaseRef.current = "line";
      el.volume = 1;
      startVoice(line.audioUrl, `skip:${line.lineId}`, line.text, line.seconds);
    };
    if (!talking) {
      el.pause();
      afterFade();
      return;
    }
    const from = el.volume;
    const started = performance.now();
    if (fadeTimerRef.current) window.clearInterval(fadeTimerRef.current);
    fadeTimerRef.current = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - started) / SKIP_FADE_MS);
      el.volume = Math.max(0, from * (1 - k));
      if (k < 1) return;
      if (fadeTimerRef.current) window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
      el.pause();
      el.volume = from;
      voiceBusyRef.current = false;
      afterFade();
    }, 30);
  }, [segments.length, finished, skipLines, advance, startVoice, timeline]);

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

  // Sessão grátis é única e sem retomada: avisa antes de fechar/recarregar a aba por acidente.
  useEffect(() => {
    if (!session.freeTrial || finished) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [session.freeTrial, finished]);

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
  const shortNotice = shortSessionNotice({ locked: false, totalSeconds: total, targetSeconds: session.targetSeconds, skipped: session.skipped });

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

          {session.freeTrial && !finished && <p className="max-w-md text-center text-xs text-amber">{t("guided.freeLeaveNote")}</p>}

          {finished && !expired && (
            <div className="relative max-w-md space-y-4 rounded-2xl border border-line/60 bg-night/80 p-6 backdrop-blur">
              <h3 className="font-serif text-2xl text-cream">Foi um prazer guiar vocês</h3>
              <p className="text-sm text-muted">Quando quiserem, montem outra sessão com escolhas diferentes.</p>
              {session.freeTrial && (
                <div className="space-y-2 rounded-xl border border-amber/30 bg-amber/10 p-3 text-sm">
                  <p className="font-medium text-cream">{t("guided.endTitle")}</p>
                  <p className="text-muted">{t("guided.endBody")}</p>
                  <Link href="/assinatura" className="font-medium text-amber underline underline-offset-2 hover:text-cream">
                    {t("guided.premiumCta")}
                  </Link>
                </div>
              )}
              <button type="button" onClick={exit} className={buttonStyles.primary} autoFocus>
                Voltar
              </button>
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
            {shortNotice && !finished && <p className="text-center text-xs text-amber">{shortNotice}</p>}
          </div>

          {!finished && !expired && (
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => setMusicOn((v) => !v)}
                aria-pressed={musicOn}
                aria-label={musicOn ? "Desligar a música" : "Ligar a música"}
                disabled={!session.music && !session.musicTracks?.length}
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
              {/* Espaço do tamanho do botão de música: mantém o play no centro. */}
              <span aria-hidden className="size-12" />
            </div>
          )}
          {!finished && !expired && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={skip}
                disabled={skipping || (!hasNext && segments.length <= 1)}
                aria-busy={skipping}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-night/60 px-5 text-sm font-medium text-cream ring-1 ring-line transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:opacity-40"
              >
                {hasNext ? "Vamos para o próximo" : "Ir para o encerramento"}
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
              <p className="text-sm text-muted">{session.freeTrial ? t("guided.freeLeaveConfirm") : "Ao sair, a sessão não pode ser retomada de onde parou."}</p>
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
