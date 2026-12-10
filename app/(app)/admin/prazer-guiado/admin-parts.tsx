"use client";

import { useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { buttonStyles, cx, FormMessage } from "@/components/ui";

// Um só fluxo de geração por vez em cada tela: enquanto um CostAction roda, os outros ficam travados.
let running = 0;
const listeners = new Set<() => void>();
const setRunning = (delta: 1 | -1) => {
  running += delta;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export function useGenerationBusy() {
  return useSyncExternalStore(subscribe, () => running > 0, () => false);
}

export function usd(value: number) {
  return `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 })}`;
}

/** Complemento da mensagem de "Gerar falas": quantas a IA devolveu mas foram descartadas pelos filtros (variedade e nível). */
export function rejectedNote(r: { rejected?: number; rejectedVariety?: number }): string {
  const parts: string[] = [];
  const variety = r.rejectedVariety ?? 0;
  const level = r.rejected ?? 0;
  if (variety) parts.push(`${variety} ${variety === 1 ? "fala descartada" : "falas descartadas"} pelo filtro de variedade (repetiam outra do lote)`);
  if (level) parts.push(`${level} ${level === 1 ? "fala descartada" : "falas descartadas"} pelo filtro de nível (baixo calão ou termo cru no nível 1)`);
  return parts.length ? ` ${parts.join("; ")}. Gere de novo se faltar.` : "";
}

export type Estimate = { ok: true; costUsd: number; detail?: ReactNode } | { ok: false; error: string };
export type RunResult = { ok: true; message?: string } | { ok: false; error: string };

/**
 * Botão de geração com custo: ao clicar, calcula a estimativa (não chama a IA), mostra o valor e só gera depois da
 * confirmação. `run` recebe `progress` para mostrar andamento (lotes, passos).
 */
export function CostAction({
  label,
  hint,
  estimate,
  run,
  disabled,
  variant = "outline",
  confirmLabel = "Confirmar e gerar",
  onDone,
}: {
  label: string;
  hint?: string;
  estimate: () => Promise<Estimate>;
  run: (progress: (text: string) => void) => Promise<RunResult>;
  disabled?: boolean;
  variant?: "primary" | "outline";
  confirmLabel?: string;
  onDone?: () => void;
}) {
  const [phase, setPhase] = useState<"idle" | "estimating" | "confirm" | "running">("idle");
  const [quote, setQuote] = useState<Extract<Estimate, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [, start] = useTransition();
  const busy = useGenerationBusy();

  const ask = () => {
    setError(null);
    setDone(null);
    setPhase("estimating");
    start(async () => {
      const e = await estimate().catch(() => ({ ok: false as const, error: "Não foi possível calcular o custo." }));
      if (!e.ok) {
        setError(e.error);
        setPhase("idle");
        return;
      }
      setQuote(e);
      setPhase("confirm");
    });
  };

  const go = () => {
    if (running > 0) return;
    setRunning(1);
    setPhase("running");
    setProgress(null);
    start(async () => {
      let r: RunResult;
      try {
        r = await run(setProgress);
      } catch {
        r = { ok: false, error: "A geração falhou no meio do caminho. Confira o estado e tente de novo." };
      }
      if (r.ok) setDone(r.message ?? "Pronto.");
      else setError(r.error);
      setRunning(-1);
      setPhase("idle");
      setProgress(null);
      onDone?.();
    });
  };

  return (
    <div className="space-y-2">
      {phase === "confirm" && quote ? (
        <div className="space-y-3 rounded-lg border border-amber/40 bg-amber/10 p-3 text-sm" role="group" aria-label={`Confirmar: ${label}`}>
          <p className="text-cream">
            <strong>{label}</strong>: custo estimado <strong className="text-amber">{usd(quote.costUsd)}</strong>.
          </p>
          {quote.detail && <div className="text-xs text-muted">{quote.detail}</div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={go} disabled={busy} className={buttonStyles.primary}>
              {confirmLabel}
            </button>
            <button type="button" onClick={() => setPhase("idle")} className={buttonStyles.ghost}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={ask}
          disabled={disabled || busy || phase === "estimating" || phase === "running"}
          className={cx(variant === "primary" ? buttonStyles.primary : buttonStyles.outline)}
        >
          {phase === "estimating" ? "Calculando custo…" : phase === "running" ? "Gerando…" : label}
        </button>
      )}
      {hint && phase === "idle" && <p className="text-xs text-muted">{hint}</p>}
      {phase === "running" && (
        <p role="status" className="text-sm text-muted">
          {progress ?? "Gerando… não feche esta página."}
        </p>
      )}
      <FormMessage error={error} success={done} />
    </div>
  );
}

/** Área de seção do admin. */
export function Panel({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="space-y-1">
        <h2 className="font-serif text-2xl text-cream">{title}</h2>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export const checkboxCls = "size-4 accent-rose";
export const labelCls = "text-sm font-medium text-cream";
