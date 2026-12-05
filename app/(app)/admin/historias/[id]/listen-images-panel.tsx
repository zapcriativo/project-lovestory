"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { generateListenImages, type ListenImagesEstimate } from "@/lib/actions/listen";
import { listenTotalsText } from "@/lib/ai/listen";
import { editListenImage } from "@/lib/actions/listen-image-edit";
import type { AdminListenImage } from "@/lib/ai/edit-image";
import { buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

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
  images,
  estimate,
  veniceEnabled,
}: {
  storyId: string;
  images: AdminListenImage[];
  estimate: ListenImagesEstimate;
  /** Não usado (o total vem de `estimate`); mantido para não mudar quem chama. */
  generated?: number;
  veniceEnabled: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const [viewing, setViewing] = useState<number | null>(null);
  const [editing, setEditing] = useState<AdminListenImage | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const shown = images.map((img) => ({ ...img, url: overrides[img.assetId] ?? img.url }));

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

      <div className="space-y-3 border-t border-line/50 pt-4">
        <h3 className="text-sm font-medium text-cream">Todas as imagens ({shown.length})</h3>
        <div aria-live="polite">{notice && <FormMessage success={notice} />}</div>
        {shown.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma imagem gerada ainda.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {shown.map((img, i) => (
              <li key={img.assetId} className="space-y-2">
                <button
                  type="button"
                  onClick={() => setViewing(i)}
                  aria-label={`Ampliar imagem ${i + 1} de ${shown.length}${img.intimate ? " (íntima)" : ""}`}
                  className="relative block aspect-square w-full overflow-hidden rounded-lg bg-wine ring-1 ring-line/60 transition hover:ring-rose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.url} alt="" loading="lazy" className="size-full object-cover" />
                  {img.intimate && (
                    <span className="absolute left-1.5 top-1.5 rounded-full bg-night/80 px-2 py-0.5 text-[11px] text-rose ring-1 ring-rose/40">Íntima</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setEditing(img);
                  }}
                  className={cx(buttonStyles.outline, "w-full !px-3 !py-1.5 text-sm")}
                >
                  Editar imagem
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ImageLightbox images={shown} index={viewing} onIndex={setViewing} />
      {editing && (
        <EditImageDialog
          storyId={storyId}
          image={editing}
          onClose={() => setEditing(null)}
          onDone={(url) => {
            setOverrides((o) => ({ ...o, [editing.assetId]: url }));
            setNotice("Imagem editada. A anterior foi substituída.");
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

const iconBtn =
  "inline-flex size-11 items-center justify-center rounded-full bg-night/70 text-cream ring-1 ring-line transition hover:bg-wine focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:opacity-40";

/** Imagem ampliada num <dialog> nativo (foco preso, Esc e devolução do foco pelo navegador). ←/→ trocam de imagem. */
function ImageLightbox({ images, index, onIndex }: { images: AdminListenImage[]; index: number | null; onIndex: (i: number | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = index !== null && images[index] !== undefined;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const go = (delta: number) => onIndex(index === null ? null : (index + delta + images.length) % images.length);
  const img = index !== null ? images[index] : undefined;

  return (
    <dialog
      ref={ref}
      aria-label="Imagem ampliada"
      onClose={() => onIndex(null)}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go(-1);
        if (e.key === "ArrowRight") go(1);
      }}
      className="m-auto max-h-dvh w-dvw max-w-none bg-transparent p-0 text-cream backdrop:bg-black/85 md:w-[min(92vw,56rem)]"
    >
      {img && (
        <div className="relative flex max-h-dvh flex-col items-center justify-center gap-3 p-4">
          <button type="button" autoFocus onClick={() => ref.current?.close()} aria-label="Fechar" className={cx(iconBtn, "absolute right-4 top-4 z-10")}>
            <Icon name="x" className="size-6" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={img.url} alt={`Imagem ${index! + 1} de ${images.length}`} className="max-h-[78dvh] max-w-full rounded-xl object-contain" />
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => go(-1)} disabled={images.length < 2} aria-label="Imagem anterior" className={iconBtn}>
              <Icon name="arrow-left" />
            </button>
            <span className="text-sm text-muted">
              {index! + 1} / {images.length}
              {img.intimate && " · Íntima"}
            </span>
            <button type="button" onClick={() => go(1)} disabled={images.length < 2} aria-label="Próxima imagem" className={iconBtn}>
              <Icon name="arrow-right" />
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Modal "Editar imagem": instrução em texto; a imagem atual é substituída. Não fecha enquanto gera. */
function EditImageDialog({
  storyId,
  image,
  onClose,
  onDone,
}: {
  storyId: string;
  image: AdminListenImage;
  onClose: () => void;
  onDone: (url: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const trimmed = text.trim();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const submit = () =>
    start(async () => {
      setError(null);
      try {
        const result = await editListenImage(storyId, image.assetId, trimmed);
        if (result.ok) onDone(result.url);
        else setError(result.error);
      } catch {
        setError("Não foi possível editar agora. Tente de novo.");
      }
    });

  return (
    <dialog
      ref={ref}
      aria-labelledby="edit-image-title"
      onClose={onClose}
      // Esc (cancel) e clique no fundo não fecham durante a geração.
      onCancel={(e) => pending && e.preventDefault()}
      onClick={(e) => e.target === e.currentTarget && !pending && ref.current?.close()}
      className="m-auto max-h-dvh w-[min(94vw,36rem)] max-w-none overflow-y-auto rounded-2xl border border-line/60 bg-night p-0 text-cream shadow-2xl shadow-black/70 backdrop:bg-black/80 max-md:m-0 max-md:h-dvh max-md:w-dvw max-md:rounded-none max-md:border-0"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending && trimmed.length >= 1) submit();
        }}
        className="space-y-4 p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id="edit-image-title" className="font-serif text-xl text-cream">
            Editar imagem
          </h3>
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} aria-label="Fechar" className={iconBtn}>
            <Icon name="x" className="size-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm text-muted">Essa imagem representa este trecho da história:</p>
          <blockquote className="max-h-40 overflow-y-auto rounded-lg border-l-2 border-rose/60 bg-plum/70 px-3 py-2 text-sm italic text-cream/90">
            {image.contextText || "(sem trecho)"}
          </blockquote>
        </div>

        <div className="mx-auto aspect-square w-full max-w-48 overflow-hidden rounded-lg bg-wine ring-1 ring-line/60">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.url} alt="Imagem atual" className="size-full object-cover" />
        </div>

        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">O que você quer mudar?</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            rows={4}
            required
            disabled={pending}
            placeholder="Ex.: deixe ela de vestido vermelho"
            className={inputStyles}
          />
          <span className="block text-right text-xs text-muted" aria-live="off">
            {text.length}/500
          </span>
        </label>

        <p className="text-xs text-muted">A imagem atual será substituída (custo ~US$ 0,04).</p>

        <div aria-live="polite">{error && <FormMessage error={error} />}</div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} className={buttonStyles.ghost}>
            Cancelar
          </button>
          <button type="submit" disabled={pending || trimmed.length < 1} aria-busy={pending} className={buttonStyles.primary}>
            {pending ? "Gerando…" : "Editar imagem"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
