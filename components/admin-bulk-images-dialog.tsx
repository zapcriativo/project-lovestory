"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/modal";
import { buttonStyles, FormMessage } from "@/components/ui";

const usd = (value: number) => `US$ ${value.toFixed(2).replace(".", ",")}`;

type Phase = "estimating" | "ready" | "running" | "done";

export type BulkImagesEstimate = {
  model: string;
  perItemUsd: number;
  worstCasePerItemUsd: number;
  /** `blocked` = motivo de a linha não gerar (custo 0). */
  items: { id: string; name: string; costUsd: number; blocked?: string }[];
  count: number;
  totalUsd: number;
};
export type BulkImageResult = { id: string; name: string; ok: boolean; error?: string; costUsd: number };

/**
 * Diálogo genérico de geração de imagens em lote com custo confirmado (admin): estima sem gastar, mostra o TOTAL e só
 * gera depois de "Confirmar e gerar", um item por chamada (`generateOne` recebe o item e o `onlyMissing` da estimativa).
 * Usa `<Modal portal>`: sem o portal o modal ficaria dentro do `#app-shell` (inert) e nenhum clique funcionaria.
 */
export function BulkImagesDialog({
  ids,
  title,
  description,
  scopeLabel,
  nounPlural,
  onlyMissingLabel,
  allowOnlyMissing,
  initialOnlyMissing,
  estimate: estimateFn,
  generateOne,
  onClose,
}: {
  ids: string[] | null;
  title: string;
  description: string;
  scopeLabel: string;
  /** "categorias", "personagens"… (minúsculo). */
  nounPlural: string;
  onlyMissingLabel: string;
  allowOnlyMissing: boolean;
  /** Valor inicial da opção "só sem imagem" (padrão: igual a `allowOnlyMissing`). */
  initialOnlyMissing?: boolean;
  estimate: (ids: string[] | null, onlyMissing: boolean) => Promise<({ ok: true } & BulkImagesEstimate) | { ok: false; error: string }>;
  generateOne: (item: { id: string; name: string; costUsd: number }, onlyMissing: boolean) => Promise<{ results: BulkImageResult[]; totalUsd: number; error?: string }>;
  onClose: () => void;
}) {
  const router = useRouter();
  const titleId = useId();
  const [onlyMissing, setOnlyMissing] = useState(initialOnlyMissing ?? allowOnlyMissing);
  const [phase, setPhase] = useState<Phase>("estimating");
  const [estimate, setEstimate] = useState<BulkImagesEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const [stopped, setStopped] = useState(false);
  const stopRequested = useRef(false);
  const [results, setResults] = useState<BulkImageResult[]>([]);
  const [spent, setSpent] = useState(0);
  const generated = useRef(false);
  const fns = useRef({ estimateFn, generateOne });
  useEffect(() => {
    fns.current = { estimateFn, generateOne };
  });

  // Estimativa sempre que o escopo ou a opção muda (nenhuma chamada à Venice).
  useEffect(() => {
    let cancelled = false;
    fns.current
      .estimateFn(ids, onlyMissing)
      .then((r) => {
        if (cancelled) return;
        if (!r.ok) {
          setEstimate(null);
          setError(r.error);
        } else {
          setEstimate(r);
        }
        setPhase("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setEstimate(null);
        setError("Não foi possível calcular o custo. Tente de novo.");
        setPhase("ready");
      });
    return () => {
      cancelled = true;
    };
  }, [ids, onlyMissing]);

  const run = async () => {
    if (!estimate || estimate.count === 0) return;
    // Só os que geram (os bloqueados ficam de fora). O custo confirmado de cada chamada é o do item.
    const queue = estimate.items.filter((i) => !i.blocked);
    setPhase("running");
    setError(null);
    setResults([]);
    setSpent(0);
    setCurrent(0);
    setStopped(false);
    stopRequested.current = false;
    generated.current = true;
    for (let i = 0; i < queue.length; i++) {
      if (stopRequested.current) {
        setStopped(true);
        break;
      }
      const item = queue[i];
      setCurrent(i);
      try {
        const r = await fns.current.generateOne(item, onlyMissing);
        const own = r.results.length ? r.results : [{ id: item.id, name: item.name, ok: false, error: r.error ?? "Não gerada.", costUsd: 0 }];
        setResults((prev) => [...prev, ...own]);
        setSpent((prev) => prev + r.totalUsd);
        if (r.error && r.results.length === 0) {
          // Erro geral (custo mudou, Venice não configurada): não adianta seguir.
          setError(r.error);
          break;
        }
      } catch {
        setResults((prev) => [...prev, { id: item.id, name: item.name, ok: false, error: "Interrompida (tempo esgotado ou erro do servidor).", costUsd: 0 }]);
      }
    }
    setPhase("done");
    router.refresh();
  };

  const running = phase === "running";
  const close = () => {
    if (generated.current) router.refresh();
    onClose();
  };
  const failed = results.filter((r) => !r.ok).length;
  const queueNames = estimate?.items.filter((i) => !i.blocked) ?? [];
  const blocked = estimate?.items.filter((i) => i.blocked) ?? [];

  return (
    <Modal labelledBy={titleId} onClose={running ? undefined : close} panelClassName="max-w-lg" portal>
      <div className="space-y-4 p-5 md:p-6">
        <div className="space-y-1">
          <h2 id={titleId} className="font-serif text-2xl text-cream">
            {title}
          </h2>
          <p className="text-sm text-muted">
            {description} {scopeLabel}. Nada é gerado antes da sua confirmação.
          </p>
        </div>

        {allowOnlyMissing && phase !== "running" && phase !== "done" && (
          <label className="flex items-center gap-2.5 text-sm text-cream">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => {
                setOnlyMissing(e.target.checked);
                setPhase("estimating");
                setError(null);
              }}
              className="size-4 accent-rose"
            />
            {onlyMissingLabel}
          </label>
        )}

        {phase === "estimating" && (
          <p role="status" className="text-sm text-muted">
            Calculando o custo…
          </p>
        )}

        {phase === "ready" && estimate && (
          <div className="space-y-2 rounded-xl border border-line/60 bg-night/40 p-4 text-sm" role="status">
            {estimate.count === 0 ? (
              <p className="text-muted">Nenhuma {nounPlural.replace(/s$/, "")} para gerar com essa escolha.</p>
            ) : (
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
                <dt className="text-muted capitalize">{nounPlural}</dt>
                <dd className="text-right text-cream">{estimate.count}</dd>
                <dt className="text-muted">Custo por imagem ({estimate.model})</dt>
                <dd className="text-right text-cream">{usd(estimate.perItemUsd)}</dd>
                <dt className="font-semibold text-cream">Total</dt>
                <dd className="text-right text-base font-semibold text-amber">{usd(estimate.totalUsd)}</dd>
              </dl>
            )}
            {estimate.count > 0 && (
              <p className="text-xs text-muted">Se o modelo principal falhar, a reserva pode cobrar até {usd(estimate.worstCasePerItemUsd)} por imagem.</p>
            )}
            {blocked.length > 0 && (
              <div className="border-t border-line/50 pt-2">
                <p className="font-medium text-rose">Ficam de fora ({blocked.length}):</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted">
                  {blocked.map((b) => (
                    <li key={b.id}>
                      <span className="text-cream">{b.name}</span>: {b.blocked}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {running && estimate && (
          <div className="space-y-2" role="status" aria-live="polite">
            <p className="text-sm text-cream">
              Gerando {Math.min(current + 1, queueNames.length)} de {queueNames.length}: {queueNames[current]?.name}…
            </p>
            <div
              role="progressbar"
              aria-label="Progresso da geração"
              aria-valuemin={0}
              aria-valuemax={queueNames.length}
              aria-valuenow={results.length}
              className="h-2 w-full overflow-hidden rounded-full bg-night/60"
            >
              <div className="h-full bg-rose transition-all" style={{ width: `${(results.length / Math.max(queueNames.length, 1)) * 100}%` }} />
            </div>
            <p className="text-xs text-muted">
              {results.length} de {queueNames.length} processadas · custo até agora {usd(spent)}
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
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-line/60 bg-night/40 p-3 text-sm">
              {results.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3">
                  <span className="min-w-0 truncate text-cream">{r.name}</span>
                  <span className={r.ok ? "shrink-0 text-amber" : "shrink-0 text-rose"}>{r.ok ? "ok" : r.error || "erro"}</span>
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
              <button type="button" onClick={run} disabled={running || phase === "estimating" || !estimate || estimate.count === 0} data-autofocus className={buttonStyles.primary}>
                {estimate && estimate.count > 0 ? `Confirmar e gerar (${usd(estimate.totalUsd)})` : "Confirmar e gerar"}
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
