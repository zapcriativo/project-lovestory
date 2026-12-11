"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { saveProgress } from "@/lib/actions/library";
import { formatDuration } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatNumber } from "@/lib/i18n/format";
import { cx, Icon } from "@/components/ui";
import { redirectIfSessionExpired } from "@/components/session-expired";
import { SceneMusic } from "@/components/scene-music";
import { AmbientTracks, pickTrackByParagraph, pickTrackBySeconds } from "@/components/ambient-tracks";
import { ListenMode } from "@/components/listen-mode";
import type { ListenReading } from "@/lib/ai/listen";
import type { ReaderMainScene } from "@/lib/ai/intimate";
import type { ReaderAmbientTrack } from "@/lib/ai/ambient";

// Preferência da leitora: o som ambiente vem LIGADO por padrão e ela pode desligar.
// Fica salva no aparelho e vale para as próximas histórias.
const PREF_KEY = "entrelinhas_ambient_off";
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const readPref = () => {
  try {
    return localStorage.getItem(PREF_KEY) !== "1";
  } catch {
    return true;
  }
};
const serverPref = () => true;
function writePref(on: boolean) {
  try {
    localStorage.setItem(PREF_KEY, on ? "0" : "1");
  } catch {}
  listeners.forEach((l) => l());
}

const VOLUME_WITH_NARRATION = 0.22; // baixo, para a voz continuar clara
const VOLUME_ALONE = 0.4;
const SAVE_EVERY_MS = 10_000; // enquanto toca, salva no máximo a cada 10 s
const SPEEDS = [1, 1.25, 1.5, 0.85] as const;
const SKIP = 15;

// Música da cena: por cima do ambiente, ainda mais baixa com a narração.
const MUSIC_WITH_NARRATION = 0.2;
const MUSIC_READING = 0.25;
/** Rampas (s): entrada/saída natural da cena; `estimated` = segundos aproximados, rampa mais longa. */
const MUSIC_FADE_IN = 3;
const MUSIC_FADE_OUT = 4;
const MUSIC_FADE_ESTIMATED = 6;
/** Pausa, play, pulo (seek) ou liga/desliga: rampa curta, para acompanhar o gesto sem estalo. */
const MUSIC_QUICK_IN = 1.2;
const MUSIC_QUICK_OUT = 0.8;

/** Crossfade (s) entre trechos do ambiente quando a troca é natural; `estimated` usa MUSIC_FADE_ESTIMATED. */
const AMBIENT_CROSSFADE = 3;
/** Linha da tela (fração da altura) que decide o trecho do ambiente quando só se lê. */
const READING_LINE = 0.45;

/**
 * Narração da história (com retomada e salvamento de `audioSeconds`) + som ambiente + música da cena.
 * Com narração, o ambiente toca junto (e pausa junto) enquanto estiver ligado. Sem narração, o botão liga/desliga o ambiente.
 * A música da cena segue o mesmo liga/desliga e só toca dentro da cena principal: pelo tempo da narração
 * (`mainScene.startSeconds`–`endSeconds`) quando ela está tocando, ou pela rolagem do texto (parágrafos) quando
 * não há segundos ou quando só se lê com o ambiente ligado.
 * Ambiente por trecho (`ambientTracks`): uma faixa por trecho da história, com crossfade entre elas. Ouvindo, o trecho
 * vem do tempo da narração; só lendo, do parágrafo na linha de leitura (rolagem). Sem trechos, vale a faixa única
 * `ambientSrc` em loop, como sempre.
 * Quando o player sai da tela tocando, aparece uma barra fixa com play/pausa.
 */
export function StoryAudio({
  storyId,
  title,
  narrationSrc,
  narrationSeconds,
  audioLanguage = null,
  ambientSrc,
  ambientTracks = null,
  musicSrc = null,
  mainScene = null,
  listen = null,
  subtitle = null,
  startAt = 0,
  autoPlay,
  persist = true,
}: {
  /** false = visitante: a escuta não é salva (sem conta não há progresso). */
  persist?: boolean;
  storyId: string;
  title: string;
  narrationSrc: string | null;
  /** Duração conhecida (do banco), para mostrar antes de o áudio carregar. */
  narrationSeconds: number | null;
  /** Idioma da narração que toca (o progresso salvo guarda os segundos junto com ele). Null = não há narração. */
  audioLanguage?: string | null;
  /** Faixa única do ambiente (histórias antigas e upload manual). Com ela, `ambientTracks` não é usado. */
  ambientSrc: string | null;
  /** Ambiente por trecho (só com acesso completo). null/vazio = sem plano: vale `ambientSrc`. */
  ambientTracks?: ReaderAmbientTrack[] | null;
  /** Música instrumental da cena principal (só com acesso completo). Sem ela ou sem `mainScene`, nada muda. */
  musicSrc?: string | null;
  mainScene?: ReaderMainScene | null;
  /** Imagens do modo ouvir (só com acesso completo). Sem imagens ou sem narração, o modo ouvir não existe. */
  listen?: ListenReading | null;
  /** Linha de apoio no modo ouvir (ex.: nomes das personagens). */
  subtitle?: string | null;
  /** Segundos salvos da última escuta. */
  startAt?: number;
  /** Veio de um botão "Ouvir": tenta começar a tocar. */
  autoPlay?: boolean;
}) {
  const t = useT();
  const ambientRef = useRef<HTMLAudioElement>(null);
  const narratingRef = useRef(false);
  const manualRef = useRef(false);
  const [manual, setManual] = useState(false);
  const preferAmbient = useSyncExternalStore(subscribe, readPref, serverPref);

  // --- Ambiente por trecho ---
  const tracks = !ambientSrc && ambientTracks?.length ? ambientTracks : null;
  const hasTracks = tracks !== null;
  const hasAmbient = Boolean(ambientSrc) || hasTracks;
  const tracksRef = useRef<AmbientTracks | null>(null);
  const readingTrackRef = useRef(0); // trecho do parágrafo na linha de leitura

  // --- Música da cena ---
  const hasMusic = Boolean(musicSrc && mainScene);
  const sceneFrom = mainScene?.startParagraph ?? null;
  const sceneTo = mainScene?.endParagraph ?? null;
  const sceneStart = mainScene?.startSeconds ?? null;
  const sceneEnd = mainScene?.endSeconds ?? null;
  const sceneEstimated = mainScene?.estimated ?? false;
  const musicRef = useRef<SceneMusic | null>(null);
  const timeRef = useRef(startAt); // posição atual da narração
  const readingSceneRef = useRef(false); // a cena está na área de leitura (rolagem)

  useEffect(
    () => () => {
      musicRef.current?.dispose();
      musicRef.current = null;
      tracksRef.current?.dispose();
      tracksRef.current = null;
    },
    [],
  );

  /** O som de fundo deve estar tocando agora (mesma regra do ambiente). */
  const soundActive = useCallback(() => (narrationSrc ? narratingRef.current && readPref() : manualRef.current), [narrationSrc]);

  /** Decide se a música entra ou sai. `quick`: veio de pausa/play/pulo/liga-desliga (rampa curta). */
  const applyMusic = useCallback(
    (quick: boolean) => {
      const music = musicRef.current; // só existe depois do primeiro gesto que ligou o som
      if (!music || sceneFrom === null) return;
      const narrating = Boolean(narrationSrc) && narratingRef.current;
      // Com narração e segundos da cena, a posição da narração decide, tocando ou pausada (pausar no meio da cena
      // mantém a música no ponto em que estava; sem isso a pausa contaria como "fora da cena" e a faixa recomeçaria).
      const timed = Boolean(narrationSrc) && sceneStart !== null && sceneEnd !== null;
      const inScene = timed ? timeRef.current >= sceneStart && timeRef.current < sceneEnd : readingSceneRef.current;
      const long = timed && sceneEstimated;
      if (soundActive() && inScene) {
        music.set(narrating ? MUSIC_WITH_NARRATION : MUSIC_READING, quick ? MUSIC_QUICK_IN : long ? MUSIC_FADE_ESTIMATED : MUSIC_FADE_IN);
      } else {
        // Saiu da cena: a próxima entrada recomeça a faixa. Pausa no meio da cena: retoma de onde parou.
        music.set(0, quick ? MUSIC_QUICK_OUT : long ? MUSIC_FADE_ESTIMATED : MUSIC_FADE_OUT, { rewind: !inScene });
      }
    },
    [narrationSrc, sceneFrom, sceneStart, sceneEnd, sceneEstimated, soundActive],
  );

  /** Trecho do ambiente que deve soar: pelo tempo da narração (tocando ou pausada) ou, sem tempo, pelo parágrafo em tela. */
  const pickTrack = useCallback((): number | null => {
    if (!tracks) return null;
    const timed = narrationSrc ? pickTrackBySeconds(tracks, timeRef.current) : null;
    return timed ?? Math.min(readingTrackRef.current, tracks.length - 1);
  }, [tracks, narrationSrc]);

  /** Liga/desliga e troca o trecho do ambiente. `quick`: veio de pausa/play/pulo/liga-desliga (rampa curta). */
  const applyTracks = useCallback(
    (quick: boolean) => {
      const at = tracksRef.current; // só existe depois do primeiro gesto que ligou o som
      if (!at || !tracks) return;
      const volume = soundActive() ? (narrationSrc ? VOLUME_WITH_NARRATION : VOLUME_ALONE) : 0;
      const seconds = quick ? (volume > 0 ? MUSIC_QUICK_IN : MUSIC_QUICK_OUT) : tracks.some((t) => t.estimated) ? MUSIC_FADE_ESTIMATED : AMBIENT_CROSSFADE;
      at.setActive(pickTrack(), volume, seconds);
    },
    [tracks, narrationSrc, soundActive, pickTrack],
  );

  // Tudo em handlers de clique/eventos de mídia: o navegador só libera áudio depois de um gesto da pessoa.
  const applyAmbient = useCallback(() => {
    const want = soundActive();
    const audio = ambientRef.current;
    if (audio && ambientSrc) {
      audio.volume = narrationSrc ? VOLUME_WITH_NARRATION : VOLUME_ALONE;
      if (want) audio.play().catch(() => {});
      else audio.pause();
    }
    if (want && tracks) {
      // Ainda dentro do gesto: cria o AudioContext único das faixas (o <audio data-ambient> só serve de plano B).
      tracksRef.current ??= new AmbientTracks(
        tracks.map((t) => t.url),
        () => ambientRef.current,
      );
      tracksRef.current.unlock();
      if (process.env.NODE_ENV !== "production") (window as unknown as { __ambientTracks?: AmbientTracks }).__ambientTracks = tracksRef.current;
    }
    if (want && hasMusic && musicSrc) {
      // Ainda dentro do gesto (clique no play ou no botão): libera o Web Audio e baixa a faixa.
      musicRef.current ??= new SceneMusic(musicSrc);
      musicRef.current.unlock();
    }
    applyMusic(true);
    applyTracks(true);
  }, [narrationSrc, ambientSrc, soundActive, tracks, hasMusic, musicSrc, applyMusic, applyTracks]);

  const onNarrationPlaying = useCallback(
    (playing: boolean) => {
      narratingRef.current = playing;
      applyAmbient();
    },
    [applyAmbient],
  );

  const onNarrationTime = useCallback(
    (seconds: number, jumped: boolean) => {
      timeRef.current = seconds;
      applyMusic(jumped);
      applyTracks(jumped);
    },
    [applyMusic, applyTracks],
  );

  // Só lendo: o trecho do ambiente é o do parágrafo que cruza a linha de leitura (45% da tela). A cada rolagem
  // (1 por quadro) acha, por busca binária (os parágrafos estão em ordem na página), o último parágrafo cujo topo
  // já passou da linha. Com narração e segundos nos trechos, o tempo da narração é quem manda (ver pickTrack).
  useEffect(() => {
    if (!tracks || tracks.length < 2) return;
    const body = document.querySelector("[data-reader-body]");
    const nodes = Array.from(body?.querySelectorAll<HTMLElement>("[data-paragraph]") ?? []).map((el) => ({ n: Number(el.dataset.paragraph), el }));
    if (!nodes.length) return;
    const check = () => {
      const line = window.innerHeight * READING_LINE;
      let lo = 0;
      let hi = nodes.length - 1;
      let found = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (nodes[mid].el.getBoundingClientRect().top <= line) {
          found = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      const index = pickTrackByParagraph(tracks, nodes[found].n);
      if (index === readingTrackRef.current) return;
      readingTrackRef.current = index;
      applyTracks(false);
    };
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        check();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    check();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [tracks, applyTracks]);

  // Só lendo: a música entra quando o primeiro parágrafo da cena chega à área de leitura e sai quando a
  // leitora passa do último (ou volta para antes da cena). Linha de entrada a 60% da tela; de saída, a 30%.
  useEffect(() => {
    if (!hasMusic || sceneFrom === null || sceneTo === null || typeof IntersectionObserver === "undefined") return;
    const body = document.querySelector("[data-reader-body]");
    const first = body?.querySelector(`[data-paragraph="${sceneFrom}"]`);
    const last = body?.querySelector(`[data-paragraph="${sceneTo}"]`);
    if (!first || !last) return;
    const check = () => {
      const vh = window.innerHeight;
      const inside = first.getBoundingClientRect().top < vh * 0.6 && last.getBoundingClientRect().bottom > vh * 0.3;
      if (inside === readingSceneRef.current) return;
      readingSceneRef.current = inside;
      applyMusic(false);
    };
    // Os observadores só avisam quando um dos parágrafos cruza essas linhas; a posição exata vem do check.
    const enter = new IntersectionObserver(check, { rootMargin: "0px 0px -40% 0px" });
    const exit = new IntersectionObserver(check, { rootMargin: "-30% 0px 0px 0px" });
    enter.observe(first);
    exit.observe(last);
    window.addEventListener("resize", check);
    // Saltos para o meio da cena não cruzam nenhuma linha dos observadores: reavalia também ao rolar (1 por quadro).
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        check();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    check();
    return () => {
      enter.disconnect();
      exit.disconnect();
      window.removeEventListener("resize", check);
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [hasMusic, sceneFrom, sceneTo, applyMusic]);

  const toggleAmbient = () => {
    if (narrationSrc) {
      writePref(!readPref());
    } else {
      manualRef.current = !manualRef.current;
      setManual(manualRef.current);
    }
    applyAmbient();
  };

  const ambientOn = narrationSrc ? preferAmbient : manual;
  // O mesmo botão liga/desliga o ambiente e a música da cena.
  const sound = hasAmbient
    ? hasMusic
      ? { on: t("audio.soundAmbientMusicOn"), off: t("audio.soundAmbientMusicOff"), turnOn: t("audio.soundAmbientMusicTurnOn") }
      : { on: t("audio.soundAmbientOn"), off: t("audio.soundAmbientOff"), turnOn: t("audio.soundAmbientTurnOn") }
    : { on: t("audio.soundMusicOn"), off: t("audio.soundMusicOff"), turnOn: t("audio.soundMusicTurnOn") };
  const soundLabel = ambientOn ? sound.on : narrationSrc ? sound.off : sound.turnOn;
  const soundHint = ambientOn
    ? hasAmbient
      ? [hasTracks ? t("audio.hintTracks") : t("audio.hintSingle"), hasMusic ? t("audio.hintMusicAddon") : null].filter(Boolean).join(" ")
      : t("audio.hintMusicOnly")
    : t("audio.hintOff");

  return (
    <div className="space-y-3">
      {narrationSrc && (
        <NarrationPlayer
          storyId={storyId}
          persist={persist}
          title={title}
          src={narrationSrc}
          knownDuration={narrationSeconds}
          audioLanguage={audioLanguage}
          startAt={startAt}
          autoPlay={autoPlay}
          onPlayingChange={onNarrationPlaying}
          onTimeChange={hasMusic || hasTracks ? onNarrationTime : undefined}
          listenImages={listen?.images.length ? listen.images : null}
          subtitle={subtitle}
          sound={hasAmbient || hasMusic ? { label: soundLabel, on: ambientOn, toggle: toggleAmbient } : null}
        />
      )}
      {ambientSrc && <audio ref={ambientRef} src={ambientSrc} loop preload="none" data-ambient />}
      {/* Com trechos o <audio> não tem src: só entra como plano B (sem Web Audio/CORS), trocando de faixa por corte seco. */}
      {hasTracks && <audio ref={ambientRef} loop preload="none" data-ambient />}
      {(hasAmbient || hasMusic) && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={toggleAmbient}
            aria-pressed={ambientOn}
            className={cx(
              "inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose",
              ambientOn ? "border-rose bg-rose/15 text-rose" : "border-line text-muted hover:border-rose/60 hover:text-cream",
            )}
          >
            <Icon name={hasAmbient ? "sparkle" : "music"} className="size-4" />
            {soundLabel}
          </button>
          {narrationSrc && <span className="text-xs text-muted">{soundHint}</span>}
        </div>
      )}
    </div>
  );
}

function NarrationPlayer({
  persist,
  storyId,
  title,
  src,
  knownDuration,
  audioLanguage,
  startAt,
  autoPlay,
  onPlayingChange,
  onTimeChange,
  listenImages,
  subtitle,
  sound,
}: {
  persist: boolean;
  storyId: string;
  title: string;
  src: string;
  knownDuration: number | null;
  audioLanguage: string | null;
  startAt: number;
  autoPlay?: boolean;
  onPlayingChange: (playing: boolean) => void;
  /** Posição da narração a cada atualização; `jumped` = pulo (seek), não a reprodução andando. */
  onTimeChange?: (seconds: number, jumped: boolean) => void;
  listenImages: ListenReading["images"] | null;
  subtitle: string | null;
  sound: { label: string; on: boolean; toggle: () => void } | null;
}) {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLAudioElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(startAt);
  const [duration, setDuration] = useState(knownDuration ?? 0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [cardVisible, setCardVisible] = useState(true);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Modo ouvir: abre sozinho no "Ouvir" da página da história (?ouvir=1) quando há imagens.
  const [listenOpen, setListenOpen] = useState(Boolean(autoPlay && listenImages));
  const listenTrigger = useRef<HTMLButtonElement>(null);
  const closeListen = useCallback(() => {
    setListenOpen(false);
    // Aberto sem clique (?ouvir=1) não há botão de origem: o foco volta para o play do cartão.
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) listenTrigger.current?.focus();
    });
  }, []);

  const notify = useRef(onPlayingChange);
  const notifyTime = useRef(onTimeChange);
  useEffect(() => {
    notify.current = onPlayingChange;
    notifyTime.current = onTimeChange;
  });

  // --- Salvamento (só o que mudou de verdade; nunca em paralelo fora de ordem) ---
  const lastSaved = useRef(startAt);
  const lastSavedAt = useRef(0);
  const save = useCallback(
    (seconds: number, force = false) => {
      if (!persist || !Number.isFinite(seconds)) return;
      const now = Date.now();
      if (!force && now - lastSavedAt.current < SAVE_EVERY_MS) return;
      if (Math.abs(seconds - lastSaved.current) < 1) return;
      lastSaved.current = seconds;
      lastSavedAt.current = now;
      saveProgress({ storyId, audioSeconds: seconds, ...(audioLanguage ? { audioLanguage } : {}) })
        .then(redirectIfSessionExpired)
        .catch(() => {});
    },
    [storyId, audioLanguage, persist],
  );

  // --- Eventos do <audio> ---
  const resumed = useRef(false);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    const onMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
      if (!resumed.current) {
        resumed.current = true;
        // Retoma de onde parou; se tinha terminado (ou quase), recomeça do início.
        if (startAt > 3 && Number.isFinite(audio.duration) && startAt < audio.duration - 5) audio.currentTime = startAt;
        else setTime(0);
      }
    };
    const onTime = () => {
      setTime(audio.currentTime);
      save(audio.currentTime);
      notifyTime.current?.(audio.currentTime, false);
    };
    const onSeeking = () => notifyTime.current?.(audio.currentTime, true);
    const onPlay = () => {
      setPlaying(true);
      setStarted(true);
      setError(null);
      notify.current(true);
    };
    const onPause = () => {
      setPlaying(false);
      notify.current(false); // pausa pelos controles do sistema também desliga o ambiente
      save(audio.currentTime, true);
    };
    const onEnd = () => {
      setPlaying(false);
      notify.current(false);
      save(audio.duration, true);
    };
    const onError = () => setError(t("audio.loadError"));
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnd);
    audio.addEventListener("error", onError);
    // O <audio> vem do servidor e pode ter carregado os metadados antes da hidratação.
    if (audio.readyState >= 1) onMeta();

    const onHide = () => {
      if (document.visibilityState === "hidden") save(audio.currentTime, true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnd);
      audio.removeEventListener("error", onError);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [save, startAt, t]);

  // Barra fixa quando o player sai da tela.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setCardVisible(entry.isIntersecting), { rootMargin: "-64px 0px 0px 0px" });
    io.observe(card);
    return () => io.disconnect();
  }, []);

  const play = useCallback(() => {
    const audio = ref.current;
    if (!audio) return;
    // Pausa outros áudios da página (cenas), mas não o ambiente.
    document.querySelectorAll("audio:not([data-ambient])").forEach((a) => a !== audio && (a as HTMLAudioElement).pause());
    notify.current(true); // ainda dentro do gesto, para o ambiente também poder tocar
    audio.play().catch(() => notify.current(false));
  }, []);

  // "Ouvir" na página da história: tenta tocar (o navegador pode exigir um toque) e traz o player para a vista.
  useEffect(() => {
    if (!autoPlay) return;
    if (!listenImages) cardRef.current?.scrollIntoView({ block: "center" });
    const t = setTimeout(play, 150);
    return () => clearTimeout(t);
  }, [autoPlay, play, listenImages]);

  const toggle = () => {
    const audio = ref.current;
    if (!audio) return;
    if (audio.paused) play();
    else audio.pause();
  };

  const seek = (to: number) => {
    const audio = ref.current;
    if (!audio) return;
    const max = Number.isFinite(audio.duration) ? audio.duration : duration;
    audio.currentTime = Math.min(Math.max(0, to), max || 0);
    setTime(audio.currentTime);
  };

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (ref.current) ref.current.playbackRate = next;
  };

  const resumeHint = !started && startAt > 3 && (!duration || startAt < duration - 5);
  const pct = duration ? Math.min(100, (time / duration) * 100) : 0;
  const timeText = t("common.timeOf", { current: formatDuration(time), total: formatDuration(duration) });
  const speedText = formatNumber(speed, locale);

  return (
    <>
      <div ref={cardRef} id="ouvir" className="scroll-mt-32 rounded-2xl border border-line/60 bg-plum p-4 md:p-5">
        <audio ref={ref} src={src} preload="metadata" />
        <div className="flex items-center gap-4">
          <button
            type="button"
            ref={listenTrigger}
            onClick={() => {
              // Com imagens, o play do cartão abre o modo ouvir junto (no mesmo gesto, para o navegador deixar tocar).
              if (listenImages && ref.current?.paused) setListenOpen(true);
              toggle();
            }}
            aria-label={playing ? t("audio.pause") : resumeHint ? t("audio.resumeFrom", { time: formatDuration(startAt) }) : t("audio.play")}
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-rose text-night shadow-lg shadow-rose/20 transition hover:bg-rose-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
          >
            <Icon name={playing ? "pause" : "play"} className="size-6" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-medium text-cream">
              <Icon name="headphones" className="size-4 text-rose" />
              {playing ? t("audio.playing") : resumeHint ? t("audio.continueFrom", { time: formatDuration(startAt) }) : t("audio.listenStory")}
            </p>
            <p className="text-xs text-muted">{t("audio.hint")}</p>
          </div>
        </div>

        <div className="mt-4 space-y-1">
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={1}
            value={Math.min(time, duration || time)}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label={t("audio.position")}
            aria-valuetext={timeText}
            className="w-full accent-rose"
          />
          <div className="flex justify-between text-xs tabular-nums text-muted">
            <span>{formatDuration(time)}</span>
            <span>{duration ? `-${formatDuration(Math.max(0, duration - time))}` : "--:--"}</span>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => seek(time - SKIP)}
            aria-label={t("common.skipSeconds", { seconds: SKIP })}
            className="inline-flex size-11 items-center justify-center rounded-full text-cream transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose"
          >
            <Icon name="back-15" className="size-6" />
          </button>
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={t("audio.speed", { speed: speedText })}
            className="inline-flex h-9 min-w-14 items-center justify-center rounded-full border border-line px-3 text-xs font-semibold tabular-nums text-cream transition hover:border-rose/60 focus-visible:outline-2 focus-visible:outline-rose"
          >
            {speedText}×
          </button>
          <button
            type="button"
            onClick={() => seek(time + SKIP)}
            aria-label={t("common.forwardSeconds", { seconds: SKIP })}
            className="inline-flex size-11 items-center justify-center rounded-full text-cream transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose"
          >
            <Icon name="forward-15" className="size-6" />
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-rose">
            {error}
          </p>
        )}
      </div>

      {listenImages && (
        <ListenMode
          open={listenOpen}
          onClose={closeListen}
          title={title}
          subtitle={subtitle}
          images={listenImages}
          time={time}
          duration={duration}
          playing={playing}
          onToggle={toggle}
          onSeek={seek}
          sound={sound}
        />
      )}

      {/* Barra fixa: só quando a narração já começou e o player saiu da tela. */}
      {started && !cardVisible && (
        <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 px-3 md:bottom-4">
          <div className="mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-line/70 bg-wine/95 p-2 pr-4 shadow-2xl shadow-black/50 backdrop-blur">
            <button
              type="button"
              onClick={toggle}
              aria-label={playing ? t("audio.pause") : t("audio.continueNarration")}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-rose text-night focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
            >
              <Icon name={playing ? "pause" : "play"} className="size-5" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-cream">{title}</p>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-night/60" aria-hidden>
                <div className="h-full rounded-full bg-rose" style={{ width: `${pct}%` }} />
              </div>
            </div>
            <span className="shrink-0 text-xs tabular-nums text-muted">{formatDuration(time)}</span>
          </div>
        </div>
      )}
    </>
  );
}
