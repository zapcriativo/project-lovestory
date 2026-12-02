"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveProgress } from "@/lib/actions/library";

const SAVE_DELAY_MS = 1500;

/** Barra de "% lido" + salvamento da posição (debounce) e retomada ao abrir. */
export function ReaderProgress({
  storyId,
  chapterId,
  chapterNumber,
  totalChapters,
  initialPosition,
  header,
}: {
  storyId: string;
  chapterId: string;
  chapterNumber: number;
  totalChapters: number;
  initialPosition: number;
  header: ReactNode;
}) {
  const [position, setPosition] = useState(initialPosition);
  const lastSaved = useRef(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const body = document.querySelector<HTMLElement>("[data-reader-body]");
    if (!body) return;

    const measure = () => {
      const rect = body.getBoundingClientRect();
      const viewport = window.innerHeight;
      const scrollable = rect.height - viewport * 0.6;
      if (scrollable <= 0) return 1;
      return Math.min(1, Math.max(0, (viewport * 0.4 - rect.top) / scrollable));
    };

    const flush = (value: number) => {
      if (Math.abs(value - lastSaved.current) < 0.01) return;
      lastSaved.current = value;
      saveProgress({ storyId, chapterId, position: value }).catch(() => {});
    };

    // Retoma de onde parou.
    if (initialPosition > 0.02 && initialPosition < 0.98) {
      const rect = body.getBoundingClientRect();
      const scrollable = rect.height - window.innerHeight * 0.6;
      const target = window.scrollY + rect.top - window.innerHeight * 0.4 + initialPosition * scrollable;
      window.scrollTo({ top: target, behavior: "instant" as ScrollBehavior });
    } else {
      // Abrir o capítulo já conta como "lendo este capítulo".
      flush(Math.max(initialPosition, 0.001));
    }

    const onScroll = () => {
      const value = measure();
      setPosition(value);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => flush(value), SAVE_DELAY_MS);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush(measure());
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onHide);
      // Sem flush aqui: ao ir para o próximo capítulo, um save atrasado do anterior
      // poderia chegar depois e "voltar" o progresso.
      if (timer.current) clearTimeout(timer.current);
    };
  }, [storyId, chapterId, initialPosition]);

  const overall = Math.round((((chapterNumber - 1) + position) / Math.max(1, totalChapters)) * 100);

  return (
    <div className="sticky top-16 z-20 -mx-4 flex items-center gap-6 border-b border-line/50 bg-night/90 px-4 py-3 backdrop-blur md:mx-0 md:px-0">
      <div className="min-w-0 flex-1">{header}</div>
      <div className="w-36 shrink-0 space-y-1.5 md:w-56">
        <p className="text-right text-xs text-muted">{overall}% lido</p>
        <div className="h-1.5 overflow-hidden rounded-full bg-wine-soft" role="progressbar" aria-valuenow={overall} aria-valuemin={0} aria-valuemax={100} aria-label="Progresso na novelinha">
          <div className="h-full rounded-full bg-rose transition-[width] duration-300" style={{ width: `${overall}%` }} />
        </div>
      </div>
    </div>
  );
}
