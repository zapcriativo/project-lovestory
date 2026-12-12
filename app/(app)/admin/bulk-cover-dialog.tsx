"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/modal";
import { buttonStyles, FormMessage } from "@/components/ui";
import { estimateRegenerateCover, regenerateStoryCover } from "@/lib/actions/cover-regenerate";

const usd = (value: number) => `US$ ${value.toFixed(2).replace(".", ",")}`;

type Style = "auto" | "romantic" | "sensual";
const STYLE_OPTIONS: { value: Style; label: string }[] = [
  { value: "romantic", label: "Romântica" },
  { value: "sensual", label: "Sensual" },
  { value: "auto", label: "Automático (mantém o atual)" },
];

type Phase = "estimating" | "ready" | "running" | "done";
type Item = { id: string; title: string };
type Est = { costUsd: number } | { error: string };
type Result = { id: string; title: string; ok: boolean; error?: string; url?: string | null; fallback?: boolean };

/**
 * "Refazer capa" em lote (admin): estima o custo de cada história sem gastar, mostra o TOTAL e só gera depois de
 * "Confirmar e gerar", uma história por vez, em sequência. `<Modal portal>`: sem o portal o modal ficaria dentro do
 * `#app-shell` (inert) e nada responderia.
 */
export function BulkCoverDialog({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const router = useRouter();
  const titleId = useId();
  const [style, setStyle] = useState<Style>("romantic");
  const [phase, setPhase] = useState<Phase>("estimating");
  const [estimates, setEstimates] = useState<Record<string, Est>>({});
  const [current, setCurrent] = useState(0);
  const [results, setResults] = useState<Result[]>([]);
  const [spent, setSpent] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stopRequested = useRef(false);
  const generated = useRef(false);
  // Congela a lista no momento da abertura (a seleção da tabela pode mudar por trás).
  const [queueItems] = useState(items);

  // Estimativas uma a uma (nenhuma chamada à Venice), sem travar a tela.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const it of queueItems) {
        let est: Est;
        try {
          const r = await estimateRegenerateCover(it.id);
          est = r.ok ? { costUsd: r.costUsd } : { error: r.error };
        } catch {
          est = { error: "Não foi possível calcular o custo." };
        }
        if (cancelled) return;
        setEstimates((prev) => ({ ...prev, [it.id]: est }));
      }
      if (!cancelled) setPhase("ready");
    })();
    return () => {
      cancelled = true;
    };
  }, [queueItems]);

  const ok = queueItems.filter((i) => "costUsd" in (estimates[i.id] ?? {}));
  const total = ok.reduce((sum, i) => sum + (estimates[i.id] as { costUsd: number }).costUsd, 0);
  const running = phase === "running";

  const run = async () => {
    if (!ok.length) return;
    setPhase("running");
    setError(null);
    setResults([]);
    setSpent(0);
    setCurrent(0);
    setStopped(false);
    stopRequested.current = false;
    generated.current = true;
    for (let i = 0; i < ok.length; i++) {
      if (stopRequested.current) {
        setStopped(true);
        break;
      }
      const it = ok[i];
      setCurrent(i);
      try {
        const r = await regenerateStoryCover({ storyId: it.id, coverStyle: style, confirmedCostUsd: (estimates[it.id] as { costUsd: number }).costUsd });
        if (r.ok) {
          setResults((prev) => [...prev, { id: it.id, title: it.title, ok: true, url: r.url, fallback: r.fallback }]);
          setSpent((prev) => prev + r.costUsd);
        } else {
          setResults((prev) => [...prev, { id: it.id, title: it.title, ok: false, error: r.error }]);
        }
      } catch {
        setResults((prev) => [...prev, { id: it.id, title: it.title, ok: false, error: "Interrompida (tempo esgotado ou erro do servidor)." }]);
      }
    }
    setPhase("done");
    router.refresh();
  };

  const close = () => {
    if (generated.current) router.refresh();
    onClose();
  };
  const failed = results.filter((r) => !r.ok).length;

  return (
    <Modal labelledBy={titleId} onClose={running ? undefined : close} panelClassName="max-w-lg" portal>
      <div className="space-y-4 p-5 md:p-6">
        <div className="space-y-1">
          <h2 id={titleId} className="font-serif text-2xl text-cream">
            Refazer capa
          </h2>
          <p className="text-sm text-muted">
            Gera uma capa nova para {queueItems.length === 1 ? "a história selecionada" : `cada uma das ${queueItems.length} histórias selecionadas`}, uma por vez. Nada é gerado antes da sua confirmação.
          </p>
        </div>

        {phase !== "running" && phase !== "done" && (
          <div className="space-y-1">
            <label htmlFor={`${titleId}-style`} className="text-sm font-medium text-cream">
              Estilo da capa
            </label>
            <select
              id={`${titleId}-style`}
              value={style}
              onChange={(e) => setStyle(e.target.value as Style)}
              className="w-full rounded-lg border border-line bg-plum px-3 py-2 text-sm text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
            >
              {STYLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {(phase === "estimating" || phase === "ready") && (
          <div className="space-y-2 rounded-xl border border-line/60 bg-night/40 p-4 text-sm" role="status">
            <ul className="max-h-40 space-y-1 overflow-y-auto">
              {queueItems.map((i) => {
                const e = estimates[i.id];
                return (
                  <li key={i.id} className="flex items-start justify-between gap-3">
                    <span className="min-w-0 truncate text-cream">{i.title}</span>
                    <span className={e && "error" in e ? "shrink-0 text-rose" : "shrink-0 text-muted"}>
                      {!e ? "calculando…" : "error" in e ? e.error : usd(e.costUsd)}
                    </span>
                  </li>
                );
              })}
            </ul>
            {phase === "estimating" ? (
              <p className="text-muted">Calculando o custo…</p>
            ) : (
              <>
                <p className="flex justify-between border-t border-line/50 pt-2 font-semibold text-cream">
                  <span>Total ({ok.length} {ok.length === 1 ? "capa" : "capas"})</span>
                  <span className="text-base text-amber">{usd(total)}</span>
                </p>
                <p className="text-xs text-muted">Se o modelo principal falhar, a reserva (Qwen) também cobra: o custo pode chegar a cerca de 2x por capa ({usd(total * 2)} no total).</p>
              </>
            )}
          </div>
        )}

        {running && (
          <div className="space-y-2" role="status" aria-live="polite">
            <p className="text-sm text-cream">
              Gerando {Math.min(current + 1, ok.length)} de {ok.length}: {ok[current]?.title}…
            </p>
            <div
              role="progressbar"
              aria-label="Progresso da geração"
              aria-valuemin={0}
              aria-valuemax={ok.length}
              aria-valuenow={results.length}
              className="h-2 w-full overflow-hidden rounded-full bg-night/60"
            >
              <div className="h-full bg-rose transition-all" style={{ width: `${(results.length / Math.max(ok.length, 1)) * 100}%` }} />
            </div>
            <p className="text-xs text-muted">
              {results.length} de {ok.length} processadas · custo até agora {usd(spent)}
            </p>
          </div>
        )}

        <FormMessage error={error} />

        {results.length > 0 && (
          <div className="space-y-2">
            {phase === "done" && (
              <p className="text-sm text-cream" role="status">
                {results.length - failed} de {results.length} geradas{failed > 0 ? `, ${failed} com erro` : ""}
                {stopped ? " (interrompida)" : ""} · custo real {usd(spent)}
              </p>
            )}
            <ul className="max-h-56 space-y-2 overflow-y-auto rounded-xl border border-line/60 bg-night/40 p-3 text-sm">
              {results.map((r) => (
                <li key={r.id} className="flex items-center gap-3">
                  {r.ok && r.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.url} alt={`Nova capa de ${r.title}`} className="h-12 w-9 shrink-0 rounded object-cover" />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate text-cream">{r.title}</span>
                  <span className={r.ok ? "shrink-0 text-amber" : "shrink-0 text-right text-rose"}>
                    {r.ok ? (r.fallback ? "ok (reserva)" : "ok") : r.error || "erro"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {phase !== "done" ? (
            <>
              {running ? (
                <button
                  type="button"
                  onClick={() => {
                    stopRequested.current = true;
                  }}
                  className={buttonStyles.ghost}
                >
                  Parar
                </button>
              ) : (
                <button type="button" onClick={close} className={buttonStyles.ghost}>
                  Cancelar
                </button>
              )}
              <button type="button" onClick={run} disabled={running || phase === "estimating" || ok.length === 0} data-autofocus className={buttonStyles.primary}>
                {ok.length > 0 && phase === "ready" ? `Confirmar e gerar (${usd(total)})` : "Confirmar e gerar"}
              </button>
            </>
          ) : (
            <button type="button" onClick={close} data-autofocus className={buttonStyles.primary}>
              Fechar
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
