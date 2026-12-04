"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { generateSceneMusic } from "@/lib/actions/ambient";
import { AudioPlayer } from "@/components/audio-player";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";

function usd(value: number) {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 });
}

/**
 * Música instrumental da cena íntima principal: ouve a atual (quando há) e gera uma nova com IA, com
 * confirmação do custo antes. A geração roda na página do job (/admin/gerar/<id>); a música atual só é
 * trocada quando a nova fica pronta.
 */
export function MusicPanel({
  storyId,
  currentUrl,
  estimatedCostUsd,
  seconds,
  veniceEnabled,
}: {
  storyId: string;
  /** URL assinada da música atual (null = a história ainda não tem). */
  currentUrl: string | null;
  estimatedCostUsd: number;
  seconds: number;
  veniceEnabled: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const hasMusic = Boolean(currentUrl);
  const cost = `~US$ ${usd(estimatedCostUsd)}`;

  const onConfirm = () =>
    start(async () => {
      setError(null);
      const result = await generateSceneMusic(storyId);
      if (!result.ok) {
        setError(result.error);
        setConfirming(false);
        return;
      }
      router.push(`/admin/gerar/${result.jobId}`);
    });

  return (
    <section id="musica" aria-labelledby="music-title" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="space-y-1">
        <h2 id="music-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="music" className="size-6 text-rose" /> Música da cena
        </h2>
        <p className="text-sm text-muted">
          Instrumental suave de ~{seconds}s que entra aos poucos na cena íntima principal e sai quando ela termina, baixinha, por cima do som
          ambiente. Só para quem tem acesso completo; a amostra grátis nunca toca.
        </p>
      </div>

      {currentUrl ? (
        <div className="space-y-2">
          <p className="inline-flex items-center gap-1.5 text-sm text-cream">
            <Icon name="check" className="size-4 text-rose" /> Música da cena gerada
          </p>
          <AudioPlayer src={currentUrl} label="Música da cena atual" compact />
        </div>
      ) : (
        <p className="text-sm text-muted">Esta história ainda não tem música da cena.</p>
      )}

      {confirming ? (
        <div role="group" aria-labelledby="music-confirm" className="space-y-3 rounded-lg border border-amber/40 bg-wine/60 p-4">
          <p id="music-confirm" className="text-sm text-cream">
            {hasMusic ? "Gerar uma nova música da cena?" : "Gerar a música da cena?"} Custo estimado:{" "}
            <strong className="whitespace-nowrap">{cost}</strong> na Venice
            <span className="text-muted"> (mais ~US$ 0,01 se a cena íntima ainda não tiver sido analisada).</span>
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
            className={hasMusic ? buttonStyles.outline : buttonStyles.primary}
          >
            <Icon name="refresh" className="size-4" /> {hasMusic ? "Gerar de novo" : "Gerar música da cena"}
          </button>
          <span className="text-xs text-muted">
            Custo estimado: <strong className="text-cream">{cost}</strong> na Venice
          </span>
        </div>
      )}
      {hasMusic && <p className="text-xs text-muted">A música atual continua no ar até a nova ficar pronta.</p>}
      {!veniceEnabled && <p className="text-xs text-amber">Configure VENICE_API_KEY no .env.local para gerar com IA.</p>}

      <div aria-live="polite">{error && <FormMessage error={error} />}</div>
    </section>
  );
}
