"use client";
/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */

import { useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/format";
import { cx, Icon } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import type { ListenReaderImage } from "@/lib/ai/listen";

const SKIP = 30;

/**
 * Qual imagem está em cena: a última cuja `atSeconds` é <= ao tempo atual (a primeira, antes disso).
 * Imagem sem `atSeconds` entra na sua fatia proporcional da duração (todas sem tempo = distribuição uniforme).
 */
export function listenImageIndex(images: Pick<ListenReaderImage, "atSeconds">[], time: number, duration: number): number {
  let current = 0;
  for (let i = 0; i < images.length; i++) {
    // Sem duração ainda (áudio carregando), só a primeira imagem vale; as demais ficam para depois.
    const at = images[i].atSeconds ?? (duration > 0 ? (i * duration) / images.length : i === 0 ? 0 : Infinity);
    if (at <= time) current = i;
  }
  return current;
}

/** Uma camada da pilha: nasce transparente e sobe para opaca (fade cruzado); o zoom reinicia a cada entrada em cena. */
function Layer({ src, active, alt }: { src: string; active: boolean; alt: string }) {
  const [on, setOn] = useState(false);
  const [zoomKey, setZoomKey] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setOn(active);
      if (active) setZoomKey((k) => k + 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return (
    <div
      aria-hidden={!active}
      className={cx("absolute inset-0 transition-opacity duration-[900ms] ease-in-out motion-reduce:duration-150", on ? "opacity-100" : "opacity-0")}
    >
      <img key={zoomKey} src={src} alt={active ? alt : ""} draggable={false} className={cx("size-full object-cover", zoomKey > 0 && "listen-zoom")} />
    </div>
  );
}

/**
 * Modo ouvir (estilo audiolivro): modal no desktop, tela cheia no celular, com as imagens da história passando
 * sincronizadas com a narração. Não é dono do áudio: recebe tempo/estado e devolve play/pause e seek.
 * Usa `<dialog>` nativo com showModal(): o navegador cuida de trava de foco, Esc, fundo inerte e devolver o foco
 * ao botão que abriu. Fechar não pausa a narração.
 */
export function ListenMode({
  open,
  onClose,
  title,
  subtitle,
  images,
  time,
  duration,
  playing,
  onToggle,
  onSeek,
  sound,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | null;
  images: ListenReaderImage[];
  time: number;
  duration: number;
  playing: boolean;
  onToggle: () => void;
  onSeek: (seconds: number) => void;
  /** Liga/desliga do som ambiente e música (mesmo estado do player da página). */
  sound?: { label: string; on: boolean; toggle: () => void } | null;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const idx = Math.min(listenImageIndex(images, time, duration), Math.max(0, images.length - 1));
  // Imagem anterior fica montada durante o fade; a próxima, pré-carregada (opacidade 0).
  const [prev, setPrev] = useState(idx);
  const [last, setLast] = useState(idx);
  if (last !== idx) {
    setPrev(last);
    setLast(idx);
  }
  const visible = new Set([idx, prev, idx + 1].filter((i) => i >= 0 && i < images.length));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Trava a rolagem do fundo enquanto aberto.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const timeText = t("common.timeOf", { current: formatDuration(time), total: formatDuration(duration) });
  const skipBtn =
    "inline-flex size-14 items-center justify-center rounded-full text-cream transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose";

  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={t("listenMode.aria", { title })}
      onClose={onClose}
      // Clique no fundo escurecido (o próprio <dialog>) fecha.
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-auto w-[min(92vw,30rem)] max-w-none overflow-hidden rounded-3xl border border-line/60 bg-night p-0 text-cream shadow-2xl shadow-black/70 backdrop:bg-black/80 max-md:m-0 max-md:h-dvh max-md:max-h-none max-md:w-dvw max-md:rounded-none max-md:border-0"
    >
      {open && (
        <div className="relative flex max-h-dvh flex-col items-center gap-5 overflow-y-auto bg-gradient-to-b from-wine via-plum to-night px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(4rem,calc(env(safe-area-inset-top)+3.5rem))] max-md:min-h-dvh max-md:justify-center md:pt-16">
          <button
            type="button"
            autoFocus
            onClick={() => ref.current?.close()}
            aria-label={t("listenMode.close")}
            className="absolute right-[max(1rem,env(safe-area-inset-right))] top-[max(1rem,env(safe-area-inset-top))] inline-flex size-11 items-center justify-center rounded-full bg-night/70 text-cream ring-1 ring-line transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
          >
            <Icon name="x" className="size-6" />
          </button>

          <div className="relative aspect-square w-full max-w-[min(100%,24rem,44dvh)] overflow-hidden rounded-2xl bg-wine shadow-2xl shadow-black/60 ring-1 ring-line/60 max-md:max-w-[min(100%,28rem,44dvh)]">
            {images.map(
              (img, i) => visible.has(i) && <Layer key={i} src={img.url} active={i === idx} alt={t("listenMode.illustration", { n: i + 1, total: images.length })} />,
            )}
          </div>

          <div className="w-full text-center">
            <h2 className="font-serif text-2xl leading-tight text-cream">{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          </div>

          <div className="w-full space-y-1">
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={1}
              value={Math.min(time, duration || time)}
              onChange={(e) => onSeek(Number(e.target.value))}
              aria-label={t("audio.position")}
              aria-valuetext={timeText}
              className="w-full accent-rose"
            />
            <div className="flex justify-between text-xs tabular-nums text-muted">
              <span>{formatDuration(time)}</span>
              <span>{duration ? formatDuration(duration) : "--:--"}</span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-4">
            <button type="button" onClick={() => onSeek(time - SKIP)} aria-label={t("common.skipSeconds", { seconds: SKIP })} className={skipBtn}>
              <Icon name="back-30" className="size-8" />
            </button>
            <button
              type="button"
              onClick={onToggle}
              aria-label={playing ? t("listenMode.pause") : t("listenMode.play")}
              className="flex size-20 shrink-0 items-center justify-center rounded-full bg-rose text-night shadow-lg shadow-rose/25 transition hover:bg-rose-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
            >
              <Icon name={playing ? "pause" : "play"} className="size-9" />
            </button>
            <button type="button" onClick={() => onSeek(time + SKIP)} aria-label={t("common.forwardSeconds", { seconds: SKIP })} className={skipBtn}>
              <Icon name="forward-30" className="size-8" />
            </button>
          </div>

          {sound && (
            <button
              type="button"
              onClick={sound.toggle}
              aria-pressed={sound.on}
              className={cx(
                "inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose",
                sound.on ? "border-rose bg-rose/15 text-rose" : "border-line text-muted hover:border-rose/60 hover:text-cream",
              )}
            >
              <Icon name="sparkle" className="size-4" />
              {sound.label}
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}
