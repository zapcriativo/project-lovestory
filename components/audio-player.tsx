"use client";

import { useEffect, useRef, useState } from "react";
import { cx, Icon } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

function fmt(seconds: number) {
  if (!Number.isFinite(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function AudioPlayer({
  src,
  label,
  compact,
  onPlayingChange,
}: {
  src: string;
  label: string;
  compact?: boolean;
  /** Avisa quando começa/pausa/termina (ex.: para o som ambiente acompanhar a narração). */
  onPlayingChange?: (playing: boolean) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  // Sempre a versão mais recente do callback, sem religar os ouvintes do <audio>.
  const notify = useRef(onPlayingChange);
  useEffect(() => {
    notify.current = onPlayingChange;
  });

  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    const onTime = () => setTime(audio.currentTime);
    const onMeta = () => setDuration(audio.duration);
    const onEnd = () => {
      setPlaying(false);
      notify.current?.(false);
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("ended", onEnd);
    // O <audio> vem renderizado do servidor e pode carregar os metadados antes da hidratação.
    if (audio.readyState >= 1) onMeta();
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const audio = ref.current;
    if (!audio) return;
    if (audio.paused) {
      // Pausa outros áudios da página.
      document.querySelectorAll("audio:not([data-ambient])").forEach((a) => a !== audio && (a as HTMLAudioElement).pause());
      onPlayingChange?.(true); // dentro do clique, para o ambiente também poder tocar
      audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => {
          setPlaying(false);
          onPlayingChange?.(false);
        });
    } else {
      audio.pause();
      setPlaying(false);
      onPlayingChange?.(false);
    }
  };

  return (
    <div className={cx("flex items-center gap-3 rounded-xl border border-line/60 bg-plum", compact ? "px-3 py-2" : "px-4 py-3")}>
      <audio ref={ref} src={src} preload="metadata" onPause={() => {
          setPlaying(false);
          notify.current?.(false); // pausa pelos controles do sistema também desliga o ambiente
        }} />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? t("audio.pausePlayer", { label }) : t("audio.playPlayer", { label })}
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rose text-night hover:bg-rose-strong"
      >
        <Icon name={playing ? "pause" : "play"} className="size-4" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm text-cream">
          <Icon name="headphones" className="size-4 text-rose" /> {label}
        </p>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={time}
          onChange={(e) => {
            if (ref.current) ref.current.currentTime = Number(e.target.value);
          }}
          aria-label={t("audio.audioPosition")}
          className="mt-1 w-full accent-rose"
        />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-muted">
        {fmt(time)} / {fmt(duration)}
      </span>
    </div>
  );
}
