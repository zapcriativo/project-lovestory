"use client";

/* eslint-disable @next/next/no-img-element -- prévias em data URL */
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { generateCovers, saveGeneratedCover, uploadCover } from "@/lib/actions/admin";
import { estimateRegenerateCover, regenerateStoryCover } from "@/lib/actions/cover-regenerate";
import { COVER_STYLE_CHOICES, COVER_STYLE_LABELS_PT, normalizeCoverStyle, type CoverStyleChoice } from "@/lib/ai/cover-style";
import { Modal } from "@/components/modal";
import { buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

const usd = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Diálogo "Refazer capa": estimativa, confirmação com o valor e resultado. Nunca gera sem o passo de confirmação. */
function RegenerateCoverDialog({ storyId, onClose }: { storyId: string; onClose: () => void }) {
  const titleId = useId();
  const [style, setStyle] = useState<CoverStyleChoice>("auto");
  const [estimate, setEstimate] = useState<{ costUsd: number; currentStyle: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ url: string | null; fallback: boolean; costUsd: number; coverStyle: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    estimateRegenerateCover(storyId).then((r) => {
      if (!alive) return;
      if (r.ok) setEstimate({ costUsd: r.costUsd, currentStyle: r.currentStyle });
      else setError(r.error);
    });
    return () => {
      alive = false;
    };
  }, [storyId]);

  const confirm = () => {
    if (!estimate) return;
    setError(null);
    start(async () => {
      const r = await regenerateStoryCover({ storyId, coverStyle: style, confirmedCostUsd: estimate.costUsd });
      if (r.ok) setResult({ url: r.url, fallback: r.fallback, costUsd: r.costUsd, coverStyle: r.coverStyle });
      else setError(r.error);
    });
  };

  return (
    <Modal portal labelledBy={titleId} onClose={pending ? undefined : onClose} panelClassName="max-w-md">
      <div className="space-y-4 p-5">
        <h2 id={titleId} className="font-serif text-xl text-cream">
          Refazer capa
        </h2>
        {result ? (
          <div className="space-y-3">
            {result.url && <img src={result.url} alt="Nova capa da história" className="mx-auto aspect-[3/4] w-48 rounded-lg object-cover ring-1 ring-line" />}
            <p role="status" className="text-sm text-cream">
              Capa nova salva (estilo {normalizeCoverStyle(result.coverStyle) === "sensual" ? "sensual" : "romântica"}, custo real US$ {usd(result.costUsd)}).
            </p>
            {result.fallback && <p className="text-xs text-amber">Gerada pelo modelo de reserva.</p>}
            <button type="button" onClick={onClose} className={cx(buttonStyles.primary, "w-full py-2 text-sm")}>
              Fechar
            </button>
          </div>
        ) : (
          <>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-cream">Estilo da capa</span>
              <select value={style} onChange={(e) => setStyle(e.target.value as CoverStyleChoice)} disabled={pending} className={inputStyles}>
                {COVER_STYLE_CHOICES.map((c) => (
                  <option key={c} value={c}>
                    {c === "auto" ? "Automático (mantém o atual)" : COVER_STYLE_LABELS_PT[c]}
                  </option>
                ))}
              </select>
            </label>
            {estimate && (
              <p className="text-xs text-muted">
                Estilo atual: {normalizeCoverStyle(estimate.currentStyle) === "sensual" ? "Sensual" : "Romântica (cena)"}. Gera 1 imagem por cerca de US$ {usd(estimate.costUsd)}. Se o modelo principal falhar, o modelo de reserva (Qwen) pode custar até cerca de 2x.
              </p>
            )}
            {!estimate && !error && <p className="text-xs text-muted">Calculando custo…</p>}
            {error && (
              <p role="alert" className="rounded-lg border border-rose/50 bg-rose/10 px-3 py-2 text-sm text-cream">
                {error}
              </p>
            )}
            {pending && (
              <p role="status" className="text-sm text-amber">
                Gerando capa…
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <button type="button" onClick={confirm} disabled={!estimate || pending} className={cx(buttonStyles.primary, "py-2 text-sm sm:flex-1")}>
                {estimate ? `Confirmar e gerar (US$ ${usd(estimate.costUsd)})` : "Confirmar e gerar"}
              </button>
              <button type="button" onClick={onClose} disabled={pending} className={cx(buttonStyles.outline, "py-2 text-sm sm:flex-1")}>
                Cancelar
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function CoverPanel({
  storyId,
  initialBrief,
  veniceEnabled,
  currentStyle,
}: {
  storyId: string;
  initialBrief: string;
  veniceEnabled: boolean;
  /** `stories.cover_style` (nulo = romântica). */
  currentStyle?: string | null;
}) {
  const router = useRouter();
  const [coverStyle, setCoverStyle] = useState<CoverStyleChoice>("auto");
  const [regenOpen, setRegenOpen] = useState(false);
  const [uploadState, uploadAction, uploading] = useActionState(uploadCover, null);
  const [brief, setBrief] = useState(initialBrief);
  const [images, setImages] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  const generate = () =>
    start(async () => {
      setMessage(null);
      setSelected(null);
      const result = await generateCovers(storyId, brief, coverStyle);
      if ("error" in result) {
        setImages([]);
        setMessage({ error: result.error });
      } else {
        setImages(result.images);
      }
    });

  const save = () =>
    start(async () => {
      if (selected === null) return;
      const result = await saveGeneratedCover(storyId, images[selected], coverStyle === "auto" ? undefined : coverStyle);
      setMessage(result);
      if (result?.success) setImages([]);
    });

  return (
    <div className="space-y-5 rounded-xl border border-line/60 bg-plum p-4">
      <form action={uploadAction} className="space-y-2">
        <input type="hidden" name="story_id" value={storyId} />
        <p className="text-sm font-medium text-cream">Enviar capa</p>
        <input type="file" name="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-wine-soft file:px-3 file:py-1.5 file:text-cream" />
        <button type="submit" disabled={uploading} className={cx(buttonStyles.outline, "w-full py-2 text-sm")}>
          {uploading ? "Enviando…" : "Enviar"}
        </button>
        <FormMessage error={uploadState?.error} success={uploadState?.success} />
      </form>

      <div className="space-y-2 border-t border-line/60 pt-4">
        <p className="flex items-center gap-2 text-sm font-medium text-cream">
          <Icon name="sparkle" className="size-4 text-amber" /> Gerar com Venice AI
        </p>
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={5}
          maxLength={1500}
          placeholder="Descreva a cena: personagens (aparência, idade adulta), ambiente, momento, clima…"
          className="w-full rounded-lg border border-line bg-night px-3 py-2 text-sm text-cream focus:border-rose focus:outline-none"
        />
        <label className="block space-y-1">
          <span className="text-sm font-medium text-cream">Estilo da capa</span>
          <select value={coverStyle} onChange={(e) => setCoverStyle(e.target.value as CoverStyleChoice)} className={inputStyles}>
            {COVER_STYLE_CHOICES.map((c) => (
              <option key={c} value={c}>
                {COVER_STYLE_LABELS_PT[c]}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-muted">Estilo atual da história: {normalizeCoverStyle(currentStyle) === "sensual" ? "Sensual" : "Romântica (cena)"}.</p>
        <p className="text-xs text-muted">A direção de arte do Entrelinhas (paleta, estilo, enquadramento vertical) é aplicada automaticamente.</p>
        <button type="button" onClick={generate} disabled={!veniceEnabled || pending} className={cx(buttonStyles.primary, "w-full py-2 text-sm")}>
          {pending && !images.length ? "Gerando…" : "Gerar 2 opções"}
        </button>
        {!veniceEnabled && <p className="text-xs text-amber">Defina VENICE_API_KEY no .env.local para ativar.</p>}
      </div>

      {images.length > 0 && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {images.map((src, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setSelected(i)}
                aria-pressed={selected === i}
                className={cx("overflow-hidden rounded-lg ring-2", selected === i ? "ring-rose" : "ring-transparent")}
              >
                <img src={src} alt={`Opção ${i + 1}`} className="aspect-[3/4] w-full object-cover" />
              </button>
            ))}
          </div>
          <button type="button" onClick={save} disabled={selected === null || pending} className={cx(buttonStyles.primary, "w-full py-2 text-sm")}>
            Usar esta capa
          </button>
        </div>
      )}
      <FormMessage error={message?.error} success={message?.success} />

      <div className="space-y-2 border-t border-line/60 pt-4">
        <button type="button" onClick={() => setRegenOpen(true)} disabled={!veniceEnabled} className={cx(buttonStyles.outline, "w-full py-2 text-sm")}>
          Refazer capa
        </button>
        <p className="text-xs text-muted">Gera uma capa nova direto no estilo escolhido, com o custo mostrado antes.</p>
      </div>
      {regenOpen && (
        <RegenerateCoverDialog
          storyId={storyId}
          onClose={() => {
            setRegenOpen(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
