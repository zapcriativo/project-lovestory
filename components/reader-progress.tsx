"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { saveProgress } from "@/lib/actions/library";
import { fullPositionToSample, samplePositionToFull } from "@/lib/access";
import { redirectIfSessionExpired } from "@/components/session-expired";
import { useT } from "@/lib/i18n/client";

const SAVE_DELAY_MS = 1500;

/**
 * Barra de "% lido" + salvamento da posição (debounce) e retomada ao abrir.
 * A posição salva é sempre sobre o TEXTO COMPLETO (0–1). Na amostra (`sampleRatio` informado), a rolagem
 * vai de 0 a 1 dentro da amostra e é convertida — assim o progresso vale quando o acesso completo voltar.
 */
export function ReaderProgress({
  storyId,
  initialPosition,
  sampleRatio,
  header,
  saveProgress: canSave = true,
}: {
  storyId: string;
  /** Posição salva (fração do texto completo). */
  initialPosition: number;
  /** Só na amostra: fração do texto completo que ela cobre (story_sample.sample_ratio). */
  sampleRatio?: number;
  header: ReactNode;
  /** Visitante (sem conta): a barra acompanha a rolagem, mas nada é salvo. */
  saveProgress?: boolean;
}) {
  const t = useT();
  const toFull = (local: number) => (sampleRatio === undefined ? local : samplePositionToFull(local, sampleRatio));
  const startLocal = sampleRatio === undefined ? initialPosition : fullPositionToSample(initialPosition, sampleRatio);
  const [position, setPosition] = useState(startLocal);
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
    // Linha de leitura (40% da tela) ainda acima do texto: a pessoa está no cabeçalho/player, não lendo.
    // Ex.: "Ouvir" rola até o player, ou ela sobe para dar play. Não salva nada aí, senão o progresso vira 0.
    const aboveText = () => body.getBoundingClientRect().top > window.innerHeight * 0.4;

    const flush = (value: number) => {
      if (!canSave) return;
      if (Math.abs(value - lastSaved.current) < 0.01) return;
      lastSaved.current = value;
      const full = sampleRatio === undefined ? value : samplePositionToFull(value, sampleRatio);
      // Na amostra, nunca "volta" um progresso maior já salvo (ex.: leu mais quando era grátis do mês).
      if (sampleRatio !== undefined && full < initialPosition) return;
      saveProgress({ storyId, position: full })
        .then(redirectIfSessionExpired)
        .catch(() => {});
    };

    // Retoma de onde parou.
    const start = sampleRatio === undefined ? initialPosition : fullPositionToSample(initialPosition, sampleRatio);
    if (start > 0.02 && start < 0.98) {
      const rect = body.getBoundingClientRect();
      const scrollable = rect.height - window.innerHeight * 0.6;
      const target = window.scrollY + rect.top - window.innerHeight * 0.4 + start * scrollable;
      window.scrollTo({ top: target, behavior: "instant" as ScrollBehavior });
    } else {
      // Abrir a história já conta como "começou a ler".
      if (initialPosition === 0) flush(0.001);
    }

    const onScroll = () => {
      // Acima do texto, a barra mantém o último ponto lido (é o que está salvo).
      if (timer.current) clearTimeout(timer.current);
      if (aboveText()) return;
      const value = measure();
      setPosition(value);
      timer.current = setTimeout(() => flush(value), SAVE_DELAY_MS);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden" && !aboveText()) flush(measure());
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onHide);
      // Sem flush aqui: um save atrasado poderia chegar depois de outro e "voltar" o progresso.
      if (timer.current) clearTimeout(timer.current);
    };
  }, [storyId, initialPosition, sampleRatio, canSave]);

  // Na amostra, a barra mostra quanto da AMOSTRA foi lido (o salvo continua sendo sobre o texto completo).
  const overall = Math.round((sampleRatio === undefined ? toFull(position) : position) * 100);
  const label = sampleRatio === undefined ? t("readerProgress.percentRead", { pct: overall }) : t("readerProgress.percentSample", { pct: overall });

  return (
    <div className="sticky top-16 z-20 -mx-4 flex items-center gap-4 border-b border-line/50 bg-night/90 px-4 py-3 backdrop-blur md:mx-0 md:px-0">
      <div className="min-w-0 flex-1">{header}</div>
      <div className="w-28 shrink-0 space-y-1.5 sm:w-40 md:w-56">
        <p className="text-right text-xs tabular-nums text-muted">{label}</p>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-wine-soft"
          role="progressbar"
          aria-valuenow={overall}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={sampleRatio === undefined ? t("readerProgress.progressStory") : t("readerProgress.progressSample")}
        >
          <div className="h-full rounded-full bg-rose transition-[width] duration-300" style={{ width: `${overall}%` }} />
        </div>
      </div>
    </div>
  );
}
