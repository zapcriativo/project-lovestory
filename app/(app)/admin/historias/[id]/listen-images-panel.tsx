"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { generateListenImages, type ListenImagesEstimate } from "@/lib/actions/listen";
import { listenTotalsText } from "@/lib/ai/listen";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";

function usd(value: number) {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 });
}

/**
 * "Gerar mais imagens" do modo ouvir: mostra quantas imagens a história tem no modo ouvir (as do texto — cena e
 * íntimas — mais as extras; o mesmo total que a página da geração mostra) e quantas faltam (~1 por minuto), pede a
 * confirmação do custo e leva para a página do job (/admin/gerar/<id>). As novas são acrescentadas às atuais.
 */
export function ListenImagesPanel({
  storyId,
  estimate,
  veniceEnabled,
}: {
  storyId: string;
  estimate: ListenImagesEstimate;
  /** Não usado (o total vem de `estimate`); mantido para não mudar quem chama. */
  generated?: number;
  veniceEnabled: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  const onConfirm = () =>
    start(async () => {
      setError(null);
      const result = await generateListenImages(storyId);
      if (!result.ok) {
        setError(result.error);
        setConfirming(false);
        return;
      }
      router.push(`/admin/gerar/${result.jobId}`);
    });

  return (
    <section id="imagens" aria-labelledby="listen-images-title" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="space-y-1">
        <h2 id="listen-images-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="image" className="size-6 text-rose" /> Imagens do modo ouvir
        </h2>
        <p className="text-sm text-muted">
          Imagens que passam sincronizadas com a narração (~1 por minuto) no modo ouvir, contando a de cena e as íntimas. O modo ouvir é só
          para quem tem acesso completo; na leitura, as que não são íntimas também aparecem na amostra grátis quando caem dentro dela.
        </p>
      </div>

      {!estimate.ok ? (
        <FormMessage error={estimate.error} />
      ) : (
        <>
          <p className="text-sm text-muted">
            Hoje: <strong className="text-cream">{listenTotalsText(estimate)}</strong>
          </p>
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Tem</dt>
              <dd className="text-lg text-cream">{estimate.existing}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Meta (~{estimate.minutes.toLocaleString("pt-BR")} min)</dt>
              <dd className="text-lg text-cream">{estimate.target}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Faltam</dt>
              <dd className="text-lg text-cream">{estimate.count}</dd>
            </div>
          </dl>

          {estimate.runningJobId ? (
            <p className="flex flex-wrap items-center gap-2 text-sm text-amber">
              <Icon name="clock" className="size-4" /> Já existe uma geração de imagens em andamento.
              <Link href={`/admin/gerar/${estimate.runningJobId}`} className="font-semibold underline-offset-2 hover:underline">
                Acompanhar
              </Link>
            </p>
          ) : estimate.count === 0 ? (
            <>
              <p className="inline-flex items-center gap-1.5 text-sm text-cream">
                <Icon name="check" className="size-4 text-rose" /> Já tem imagens suficientes.
              </p>
              <div>
                <button type="button" disabled className={buttonStyles.outline}>
                  <Icon name="image" className="size-4" /> Gerar mais imagens
                </button>
              </div>
            </>
          ) : confirming ? (
            <div role="group" aria-labelledby="listen-images-confirm" className="space-y-3 rounded-lg border border-amber/40 bg-wine/60 p-4">
              <p id="listen-images-confirm" className="text-sm text-cream">
                Gerar {estimate.count} {estimate.count === 1 ? "imagem nova" : "imagens novas"}
                {estimate.intimate > 0 ? ` (${estimate.intimate} íntima${estimate.intimate === 1 ? "" : "s"}, dentro da cena principal)` : ""}? Custo
                estimado: <strong className="whitespace-nowrap">~US$ {usd(estimate.estimatedCostUsd)}</strong> na Venice.
                {estimate.existing > 0 && ` ${estimate.existing === 1 ? "A imagem atual continua" : `As ${estimate.existing} imagens atuais continuam`}; as novas são acrescentadas.`}
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={onConfirm} disabled={pending} aria-busy={pending} className={buttonStyles.primary}>
                  {pending ? "Iniciando…" : "Confirmar e gerar"}
                </button>
                <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={buttonStyles.ghost}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setConfirming(true);
                }}
                disabled={!veniceEnabled}
                className={buttonStyles.primary}
              >
                <Icon name="image" className="size-4" /> Gerar mais imagens
              </button>
              <span className="text-xs text-muted">
                Custo estimado: <strong className="text-cream">~US$ {usd(estimate.estimatedCostUsd)}</strong> na Venice
              </span>
            </div>
          )}
          {!veniceEnabled && estimate.count > 0 && <p className="text-xs text-amber">Configure VENICE_API_KEY no .env.local para gerar com IA.</p>}
        </>
      )}

      <div aria-live="polite">{error && <FormMessage error={error} />}</div>
    </section>
  );
}
