"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { estimateAmbient, generateAmbient, type AmbientEstimate } from "@/lib/actions/ambient";
import type { AdminAmbient, AdminAmbientTrack } from "@/lib/data";
import { formatDuration } from "@/lib/format";
import { AudioPlayer } from "@/components/audio-player";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";

function usd(value: number) {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 });
}

/** Parágrafos para a admin: 1-based ("§ 3–7"), como a leitora conta. */
function paragraphsText(t: AdminAmbientTrack) {
  const a = t.startParagraph + 1;
  const b = t.endParagraph + 1;
  return a === b ? `§ ${a}` : `§ ${a}–${b}`;
}

function paragraphsLabel(t: AdminAmbientTrack) {
  const a = t.startParagraph + 1;
  const b = t.endParagraph + 1;
  return a === b ? `Parágrafo ${a}` : `Parágrafos ${a} a ${b}`;
}

/**
 * Som ambiente da história, POR TRECHO: lista os trechos que a IA marcou (rótulo, parágrafos, minutagem, prompt e
 * a faixa de cada um) e gera tudo de novo com confirmação do custo máximo. A geração roda na página do job
 * (/admin/gerar/<id>); o ambiente atual só é trocado quando o novo fica pronto. Histórias antigas (ou com upload
 * manual) têm uma faixa única, mostrada com um aviso.
 */
export function AmbientPanel({
  storyId,
  ambient,
  estimate,
  veniceEnabled,
}: {
  storyId: string;
  ambient: AdminAmbient;
  /** Custo máximo e geração em andamento, calculados no servidor (renovados ao clicar em gerar). */
  estimate: AmbientEstimate;
  veniceEnabled: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [est, setEst] = useState<AmbientEstimate>(estimate);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const tracks = ambient.tracks;
  const hasTracks = Boolean(tracks?.length);
  const hasLegacy = Boolean(ambient.legacyUrl);
  const maxSegments = est.ok ? est.maxSegments : 5;
  const seconds = est.ok ? est.secondsPerTrack : null;
  const cost = est.ok ? `~US$ ${usd(est.estimatedCostUsd)}` : null;

  /** Renova o custo e a geração em andamento antes de pedir a confirmação. */
  const onAsk = () =>
    start(async () => {
      setError(null);
      const fresh = await estimateAmbient(storyId);
      setEst(fresh); // erro (ex.: sem texto) aparece abaixo do botão
      if (fresh.ok && !fresh.runningJobId) setConfirming(true);
    });

  const onConfirm = () =>
    start(async () => {
      setError(null);
      const result = await generateAmbient(storyId);
      if (!result.ok) {
        setError(result.error);
        setConfirming(false);
        return;
      }
      router.push(`/admin/gerar/${result.jobId}`);
    });

  const runningJobId = est.ok ? est.runningJobId : null;

  return (
    <section id="ambiente" aria-labelledby="ambient-title" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="space-y-1">
        <h2 id="ambient-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="sparkle" className="size-6 text-rose" /> Som ambiente
        </h2>
        <p className="text-sm text-muted">
          O som de fundo acompanha a história: a IA divide o texto por lugar (até {maxSegments} trechos) e cria uma faixa
          {seconds ? ` de ~${seconds}s` : ""} em loop para cada um. Ouvindo, a troca segue a narração, com transição suave; só lendo, segue a
          rolagem do texto. A leitora liga e desliga no leitor. Só para quem tem acesso completo.
        </p>
      </div>

      {hasTracks ? (
        <ol className="space-y-3" aria-label="Trechos do som ambiente">
          {tracks!.map((t, i) => (
            <li key={t.assetId} className="space-y-2 rounded-lg border border-line/50 bg-night/40 p-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-sm font-medium text-cream">
                  <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-wine text-xs tabular-nums text-muted" aria-hidden>
                    {i + 1}
                  </span>
                  {t.label}
                </p>
                <p className="text-xs tabular-nums text-muted">
                  <span title={paragraphsLabel(t)}>{paragraphsText(t)}</span>
                  {t.startSeconds !== null && t.endSeconds !== null && (
                    <>
                      {" · "}
                      {formatDuration(t.startSeconds)}–{formatDuration(t.endSeconds)}
                      {t.estimated && <span title="Calculado pela proporção do texto: renarrar dá os tempos exatos"> (estimado)</span>}
                    </>
                  )}
                </p>
              </div>
              <p className="text-xs text-muted/80">{t.prompt}</p>
              {t.url ? (
                <AudioPlayer src={t.url} label={`Som ambiente: ${t.label}`} compact />
              ) : (
                <p className="text-xs text-amber">Não foi possível carregar este arquivo.</p>
              )}
            </li>
          ))}
        </ol>
      ) : hasLegacy ? (
        <div className="space-y-2">
          <AudioPlayer src={ambient.legacyUrl!} label="Som ambiente atual" compact />
          <p className="text-xs text-amber">
            Faixa única: toca em loop do começo ao fim da história, mesmo depois de o cenário mudar. Gere por trecho para o som
            acompanhar a história.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted">Esta história ainda não tem som ambiente.</p>
      )}
      {hasTracks && hasLegacy && (
        <div className="space-y-2">
          <p className="text-xs text-amber">
            Há também uma faixa única enviada (ou antiga). Enquanto ela existir, o leitor toca só ela e ignora os trechos acima; remova-a em
            “Editar texto e mídia” para os trechos valerem.
          </p>
          <AudioPlayer src={ambient.legacyUrl!} label="Faixa única do som ambiente" compact />
        </div>
      )}

      {runningJobId ? (
        <div role="status" className="space-y-3 rounded-lg border border-amber/40 bg-wine/60 p-4">
          <p className="text-sm text-cream">Já existe uma geração de som ambiente em andamento para esta história.</p>
          <Link href={`/admin/gerar/${runningJobId}`} className={buttonStyles.primary}>
            Abrir geração em andamento <Icon name="arrow-right" className="size-4" />
          </Link>
        </div>
      ) : confirming ? (
        <div role="group" aria-labelledby="ambient-confirm" className="space-y-3 rounded-lg border border-amber/40 bg-wine/60 p-4">
          <p id="ambient-confirm" className="text-sm text-cream">
            {hasTracks || hasLegacy ? "Gerar de novo o som ambiente por trecho?" : "Gerar o som ambiente por trecho?"} Custo máximo:{" "}
            <strong className="whitespace-nowrap">{cost}</strong> na Venice, para até <strong>{maxSegments} trechos</strong>
            <span className="text-muted">
              {" "}
              (análise do texto + uma faixa por trecho; o valor real depende de quantos trechos a IA criar, de 1 a {maxSegments}).
            </span>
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
            onClick={onAsk}
            disabled={pending || !veniceEnabled || !est.ok}
            aria-busy={pending}
            className={hasTracks ? buttonStyles.outline : buttonStyles.primary}
          >
            <Icon name="refresh" className="size-4" /> {pending ? "Calculando…" : hasTracks ? "Gerar de novo por trecho" : "Gerar ambiente por trecho"}
          </button>
          {cost && (
            <span className="text-xs text-muted">
              Custo máximo: <strong className="text-cream">{cost}</strong> na Venice (até {maxSegments} trechos)
            </span>
          )}
        </div>
      )}
      {(hasTracks || hasLegacy) && !runningJobId && <p className="text-xs text-muted">O som atual continua no ar até o novo ficar pronto.</p>}
      {!est.ok && <p className="text-xs text-muted">{est.error}</p>}
      {!veniceEnabled && <p className="text-xs text-amber">Configure VENICE_API_KEY no .env.local para gerar com IA.</p>}

      <div aria-live="polite">{error && <FormMessage error={error} />}</div>
    </section>
  );
}
