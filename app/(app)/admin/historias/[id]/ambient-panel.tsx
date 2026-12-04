"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { generateAmbient } from "@/lib/actions/ambient";
import { AudioPlayer } from "@/components/audio-player";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";

function usd(value: number) {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 });
}

/**
 * Som ambiente da história: ouve o atual (quando há) e gera um novo com IA. A geração roda na página
 * do job (/admin/gerar/<id>); o ambiente atual só é trocado quando o novo fica pronto.
 */
export function AmbientPanel({
  storyId,
  currentUrl,
  estimatedCostUsd,
  seconds,
  veniceEnabled,
}: {
  storyId: string;
  /** URL assinada do ambiente atual (null = a história ainda não tem). */
  currentUrl: string | null;
  estimatedCostUsd: number;
  seconds: number;
  veniceEnabled: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const hasAmbient = Boolean(currentUrl);
  const label = hasAmbient ? "Gerar novo som ambiente" : "Gerar som ambiente";

  const onGenerate = () =>
    start(async () => {
      setError(null);
      const result = await generateAmbient(storyId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(`/admin/gerar/${result.jobId}`);
    });

  return (
    <section id="ambiente" aria-labelledby="ambient-title" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="space-y-1">
        <h2 id="ambient-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="sparkle" className="size-6 text-rose" /> Som ambiente
        </h2>
        <p className="text-sm text-muted">
          Fundo de ~{seconds}s em loop, criado a partir do cenário da história. A leitora liga e desliga no leitor.
        </p>
      </div>

      {currentUrl ? (
        <AudioPlayer src={currentUrl} label="Som ambiente atual" compact />
      ) : (
        <p className="text-sm text-muted">Esta história ainda não tem som ambiente.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onGenerate} disabled={pending || !veniceEnabled} aria-busy={pending} className={hasAmbient ? buttonStyles.outline : buttonStyles.primary}>
          <Icon name="refresh" className="size-4" /> {pending ? "Iniciando…" : label}
        </button>
        <span className="text-xs text-muted">
          Custo estimado: <strong className="text-cream">~US$ {usd(estimatedCostUsd)}</strong> na Venice
        </span>
      </div>
      {hasAmbient && <p className="text-xs text-muted">O som atual continua no ar até o novo ficar pronto.</p>}
      {!veniceEnabled && <p className="text-xs text-amber">Configure VENICE_API_KEY no .env.local para gerar com IA.</p>}

      <div aria-live="polite">{error && <FormMessage error={error} />}</div>
    </section>
  );
}
