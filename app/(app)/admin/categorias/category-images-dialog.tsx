"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  estimateCategoryImages,
  generateCategoryImages,
  type CategoryImageResult,
  type CategoryImagesEstimate,
} from "@/lib/actions/admin-categories";
import { Modal } from "@/components/modal";
import { buttonStyles, FormMessage } from "@/components/ui";

const usd = (value: number) => `US$ ${value.toFixed(2).replace(".", ",")}`;

type Phase = "estimating" | "ready" | "running" | "done";

/**
 * Gerar capas de categoria com IA: estima o custo (sem gastar), mostra o TOTAL e só gera depois do clique em
 * "Confirmar e gerar". Chama `generateCategoryImages` uma vez por lote de `batches`, com `confirmedCostUsd` = total do lote
 * e o mesmo `onlyMissing` da estimativa.
 * `ids`: categorias do escopo (uma linha, ou as selecionadas); `null` = todas. `allowOnlyMissing` esconde a opção em "gerar
 * a desta categoria" (a pessoa pediu essa, tenha capa ou não).
 */
export function CategoryImagesDialog({
  ids,
  scopeLabel,
  allowOnlyMissing,
  onClose,
}: {
  ids: string[] | null;
  scopeLabel: string;
  allowOnlyMissing: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const titleId = useId();
  const [onlyMissing, setOnlyMissing] = useState(allowOnlyMissing);
  const [phase, setPhase] = useState<Phase>("estimating");
  const [estimate, setEstimate] = useState<CategoryImagesEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [batchIndex, setBatchIndex] = useState(0);
  const [results, setResults] = useState<CategoryImageResult[]>([]);
  const [spent, setSpent] = useState(0);
  const generated = useRef(false);

  // Estimativa sempre que o escopo ou a opção muda (nenhuma chamada à Venice).
  useEffect(() => {
    let cancelled = false;
    estimateCategoryImages({ ...(ids ? { categoryIds: ids } : {}), onlyMissing })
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
    setPhase("running");
    setError(null);
    setResults([]);
    setSpent(0);
    generated.current = true;
    // Mesmo `onlyMissing` da estimativa, com o custo do lote como confirmação.
    for (let i = 0; i < estimate.batches.length; i++) {
      const batch = estimate.batches[i];
      setBatchIndex(i);
      try {
        const r = await generateCategoryImages({ categoryIds: batch.ids, onlyMissing, confirmedCostUsd: batch.totalUsd });
        setResults((prev) => [...prev, ...r.results]);
        setSpent((prev) => prev + r.totalUsd);
        if (r.error) {
          setError(r.error);
          break;
        }
      } catch {
        setError("A geração foi interrompida. Confira o resultado e tente de novo.");
        break;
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

  return (
    <Modal labelledBy={titleId} onClose={running ? undefined : close} panelClassName="max-w-lg">
      <div className="space-y-4 p-5 md:p-6">
        <div className="space-y-1">
          <h2 id={titleId} className="font-serif text-2xl text-cream">
            Gerar imagens com IA
          </h2>
          <p className="text-sm text-muted">Capa 3:4 em gouache para: {scopeLabel}. Nada é gerado antes da sua confirmação.</p>
        </div>

        {allowOnlyMissing && phase !== "running" && phase !== "done" && (
          <label className="flex items-center gap-2.5 text-sm text-cream">
            <input type="checkbox" checked={onlyMissing} onChange={(e) => {
                setOnlyMissing(e.target.checked);
                setPhase("estimating");
                setError(null);
              }} className="size-4 accent-rose" />
            Só categorias sem imagem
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
              <p className="text-muted">Nenhuma categoria para gerar com essa escolha.</p>
            ) : (
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
                <dt className="text-muted">Categorias</dt>
                <dd className="text-right text-cream">{estimate.count}</dd>
                <dt className="text-muted">Custo por imagem ({estimate.model})</dt>
                <dd className="text-right text-cream">{usd(estimate.perCategoryUsd)}</dd>
                <dt className="text-muted">Lotes (até {estimate.perCallLimit} por vez)</dt>
                <dd className="text-right text-cream">{estimate.batches.length}</dd>
                <dt className="font-semibold text-cream">Total</dt>
                <dd className="text-right text-base font-semibold text-amber">{usd(estimate.totalUsd)}</dd>
              </dl>
            )}
            {estimate.count > 0 && (
              <p className="text-xs text-muted">
                Se o modelo principal falhar, a reserva pode cobrar até {usd(estimate.worstCasePerCategoryUsd)} por imagem.
              </p>
            )}
          </div>
        )}

        {running && estimate && (
          <div className="space-y-2" role="status" aria-live="polite">
            <p className="text-sm text-cream">
              Gerando lote {batchIndex + 1} de {estimate.batches.length}… não feche esta janela.
            </p>
            <progress
              className="h-2 w-full overflow-hidden rounded-full accent-rose"
              max={estimate.batches.length}
              value={batchIndex}
              aria-label="Progresso dos lotes"
            />
            <p className="text-xs text-muted">
              {results.length} de {estimate.count} categorias processadas · custo até agora {usd(spent)}
            </p>
          </div>
        )}

        <FormMessage error={error} />

        {results.length > 0 && (
          <div className="space-y-2">
            {phase === "done" && (
              <p className="text-sm text-cream" role="status">
                {results.length - failed} de {results.length} geradas{failed > 0 ? `, ${failed} com erro` : ""} · custo real {usd(spent)}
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
              <button type="button" onClick={close} disabled={running} className={buttonStyles.ghost}>
                Cancelar
              </button>
              <button
                type="button"
                onClick={run}
                disabled={running || phase === "estimating" || !estimate || estimate.count === 0}
                data-autofocus
                className={buttonStyles.primary}
              >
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
