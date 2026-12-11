"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { generateListenImages, type ListenImagesEstimate } from "@/lib/actions/listen";
import { listenTotalsText } from "@/lib/ai/listen";
import { editListenImage } from "@/lib/actions/listen-image-edit";
import { regenerateAllListenImages, regenerateListenImage, type RegenerateImagesEstimate } from "@/lib/actions/listen-regenerate";
import type { AdminListenImage } from "@/lib/ai/edit-image";
import type { ImageEditModel } from "@/lib/ai/edit-models";
import { buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

function usd(value: number) {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 });
}

const MODEL_KEY = "listen-image-edit-model";

function modelLabel(m: ImageEditModel) {
  return `${m.label}${m.priceUsd ? ` (US$ ${m.priceUsd.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 3 })})` : ""}${m.uncensored ? " · sem censura" : ""}`;
}

function ModelSelect({
  id,
  models,
  value,
  onChange,
  disabled,
  intimate,
}: {
  id: string;
  models: ImageEditModel[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  intimate?: boolean;
}) {
  const empty = models.length === 0;
  return (
    <select id={id} value={empty ? "" : value} onChange={(e) => onChange(e.target.value)} disabled={disabled || empty} className={inputStyles}>
      {empty ? (
        <option value="">Nenhum modelo disponível</option>
      ) : (
        models.map((m) => (
          <option key={m.id} value={m.id} disabled={intimate && !m.uncensored}>
            {modelLabel(m)}
          </option>
        ))
      )}
    </select>
  );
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
  regenEstimate,
  veniceEnabled,
  editModels,
}: {
  storyId: string;
  images: AdminListenImage[];
  editModels: ImageEditModel[];
  estimate: ListenImagesEstimate;
  /** Estimativa de "Regenerar imagem" / "Regenerar todas" (custo por imagem, total e geração em andamento). */
  regenEstimate: RegenerateImagesEstimate;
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
  const [regenAssetId, setRegenAssetId] = useState<string | null>(null);
  const [regenAll, setRegenAll] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [modelId, setModelId] = useState(editModels[0]?.id ?? "");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(MODEL_KEY);
      // Lê o localStorage só depois de montar (evita diferença entre servidor e cliente).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved && editModels.some((m) => m.id === saved)) setModelId(saved);
    } catch {}
  }, [editModels]);
  const chooseModel = (id: string) => {
    setModelId(id);
    try {
      localStorage.setItem(MODEL_KEY, id);
    } catch {}
  };
  const shown = images.map((img) => ({ ...img, url: overrides[img.assetId] ?? img.url }));
  const regenRunningJobId = regenEstimate.ok ? regenEstimate.runningJobId : null;
  const regenRunningAll = regenEstimate.ok && regenEstimate.runningRegenerate;
  const unitById = new Map(regenEstimate.ok ? regenEstimate.images.map((i) => [i.assetId, i]) : []);
  const regenImage = regenAssetId ? shown.find((i) => i.assetId === regenAssetId) : undefined;
  const regenBlockedReason = !veniceEnabled
    ? "A geração com IA está desativada (falta VENICE_API_KEY)."
    : regenRunningJobId
      ? "Há uma geração de imagens em andamento; aguarde terminar."
      : null;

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
        <div className="space-y-1.5">
          <label htmlFor="edit-model" className="text-sm text-cream">
            Modelo para editar imagens
          </label>
          <ModelSelect id="edit-model" models={editModels} value={modelId} onChange={chooseModel} />
        </div>
        {shown.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setRegenAll(true);
                }}
                disabled={!regenEstimate.ok || regenEstimate.count === 0 || !!regenBlockedReason}
                title={regenBlockedReason ?? undefined}
                className={cx(buttonStyles.outline, "max-md:min-h-11")}
              >
                <Icon name="refresh" className="size-4" /> Regenerar todas as imagens
              </button>
              {regenEstimate.ok && regenEstimate.count > 0 && (
                <span className="text-xs text-muted">
                  Custo estimado: <strong className="text-cream">~US$ {usd(regenEstimate.totalUsd)}</strong> para {regenEstimate.count}{" "}
                  {regenEstimate.count === 1 ? "imagem" : "imagens"}
                </span>
              )}
            </div>
            {regenRunningJobId ? (
              <p className="flex flex-wrap items-center gap-2 text-sm text-amber">
                <Icon name="clock" className="size-4" />
                {regenRunningAll ? "Já existe uma regeneração de imagens em andamento." : "Já existe uma geração de imagens em andamento."}
                <Link href={`/admin/gerar/${regenRunningJobId}`} className="font-semibold underline-offset-2 hover:underline">
                  Acompanhar
                </Link>
              </p>
            ) : !veniceEnabled ? (
              <p className="text-xs text-amber">Configure VENICE_API_KEY no .env.local para regenerar imagens com IA.</p>
            ) : null}
            {!regenEstimate.ok && <FormMessage error={regenEstimate.error} />}
          </div>
        )}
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
                  disabled={editModels.length === 0}
                  className={cx(buttonStyles.outline, "w-full !px-3 !py-1.5 text-sm max-md:min-h-11")}
                >
                  Editar imagem
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setRegenAssetId(img.assetId);
                  }}
                  disabled={!!regenBlockedReason}
                  title={regenBlockedReason ?? undefined}
                  className={cx(buttonStyles.ghost, "w-full !px-2 !py-1.5 text-sm ring-1 ring-line/60 max-md:min-h-11")}
                >
                  Regenerar imagem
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
          models={editModels}
          initialModelId={modelId}
          onModelChange={chooseModel}
          onClose={() => setEditing(null)}
          onDone={(url, usedPoseReference) => {
            setOverrides((o) => ({ ...o, [editing.assetId]: url }));
            setNotice(`Imagem editada. A anterior foi substituída.${usedPoseReference ? " Usamos a referência de pose do ato." : ""}`);
            setEditing(null);
            router.refresh();
          }}
        />
      )}
      {regenImage && (
        <RegenerateImageDialog
          storyId={storyId}
          image={regenImage}
          unit={unitById.get(regenImage.assetId)}
          onClose={() => setRegenAssetId(null)}
          onDone={(url, described) => {
            setOverrides((o) => ({ ...o, [regenImage.assetId]: url }));
            setNotice(`Imagem regenerada. A anterior foi substituída.${described ? " A IA descreveu o momento antes de gerar." : ""}`);
            setRegenAssetId(null);
            router.refresh();
          }}
        />
      )}
      {regenAll && regenEstimate.ok && (
        <RegenerateAllDialog
          storyId={storyId}
          estimate={regenEstimate}
          onClose={() => setRegenAll(false)}
          onStarted={(jobId) => router.push(`/admin/gerar/${jobId}`)}
          onStale={() => router.refresh()}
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
  models,
  initialModelId,
  onModelChange,
  onClose,
  onDone,
}: {
  storyId: string;
  image: AdminListenImage;
  models: ImageEditModel[];
  initialModelId: string;
  onModelChange: (id: string) => void;
  onClose: () => void;
  onDone: (url: string, usedPoseReference: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const trimmed = text.trim();
  const [recreate, setRecreate] = useState(false);
  const [poseRef, setPoseRef] = useState(true);
  const startModel = (() => {
    const cur = models.find((m) => m.id === initialModelId);
    return !image.intimate || cur?.uncensored ? initialModelId : (models.find((m) => m.uncensored)?.id ?? initialModelId);
  })();
  const [modelNote, setModelNote] = useState<string | null>(startModel !== initialModelId ? "Imagem íntima: usamos um modelo sem censura." : null);
  const [selected, setSelected] = useState(startModel);
  const model = models.find((m) => m.id === selected);
  const noModel = models.length === 0;
  const blocked = noModel || (image.intimate && !model?.uncensored);
  // Recriar do zero só existe com modelo de várias imagens (os avatares viram a base).
  const canRecreate = !!model?.multiImage;
  // Custo aproximado: preço base + preço por imagem base extra × imagens enviadas (atual + até 2 avatares; com
  // referência de pose, 2 avatares + referência; recriar usa só avatares). Sem o campo, só o preço base.
  const sentImages = model?.multiImage ? 3 : 1;
  const fmtUsd = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const costText = model?.priceUsd
    ? model.pricePerInputImageUsd
      ? `custo ~US$ ${fmtUsd(model.priceUsd + model.pricePerInputImageUsd * sentImages)}, com até ${sentImages} imagens base`
      : `custo ~US$ ${fmtUsd(model.priceUsd)}`
    : "custo conforme o modelo";

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const submit = () =>
    start(async () => {
      setError(null);
      try {
        const result = await editListenImage(storyId, image.assetId, trimmed, selected || undefined, recreate && canRecreate, image.intimate ? poseRef : undefined);
        if (result.ok) onDone(result.url, result.usedPoseReference);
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
          if (!pending && !blocked && trimmed.length >= 1) submit();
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

        <div className="space-y-1.5">
          <label htmlFor="edit-dialog-model" className="text-sm font-medium text-cream">
            Modelo
          </label>
          <ModelSelect
            id="edit-dialog-model"
            models={models}
            value={selected}
            intimate={image.intimate}
            disabled={pending}
            onChange={(id) => {
              setSelected(id);
              setModelNote(null);
              onModelChange(id);
            }}
          />
          {modelNote && <p className="text-xs text-amber">{modelNote}</p>}
          {image.intimate && !modelNote && <p className="text-xs text-muted">Imagem íntima: só modelos sem censura.</p>}
        </div>

        {image.intimate && (
          <label className="flex items-start gap-2.5 text-sm text-cream">
            <input type="checkbox" checked={poseRef} onChange={(e) => setPoseRef(e.target.checked)} disabled={pending} className="mt-0.5 size-4 shrink-0 accent-rose" />
            <span>Usar a imagem de referência do ato (recria a cena na posição de referência)</span>
          </label>
        )}

        <label className="flex items-start gap-2.5 text-sm text-cream">
          <input
            type="checkbox"
            checked={recreate && canRecreate}
            onChange={(e) => setRecreate(e.target.checked)}
            disabled={pending || !canRecreate}
            className="mt-0.5 size-4 shrink-0 accent-rose"
          />
          <span className="space-y-0.5">
            <span className="block">Recriar do zero (ignora a imagem atual; usa os avatares das personagens e o trecho)</span>
            <span className="block text-xs text-muted">
              {canRecreate ? "Útil quando a imagem está preta ou muito errada." : "Indisponível neste modelo: ele só aceita uma imagem."}
            </span>
          </span>
        </label>

        <p className="text-xs text-muted">
          A imagem atual será substituída ({costText}).
        </p>

        <div aria-live="polite">{error && <FormMessage error={error} />}</div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} className={buttonStyles.ghost}>
            Cancelar
          </button>
          <button type="submit" disabled={pending || blocked || trimmed.length < 1} aria-busy={pending} className={buttonStyles.primary}>
            {pending ? "Gerando…" : "Editar imagem"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

const dialogClass =
  "m-auto max-h-dvh w-[min(94vw,36rem)] max-w-none overflow-y-auto rounded-2xl border border-line/60 bg-night p-0 text-cream shadow-2xl shadow-black/70 backdrop:bg-black/80 max-md:m-0 max-md:h-dvh max-md:w-dvw max-md:rounded-none max-md:border-0";

const MAX_INSTRUCTION = 500;

/** Campo opcional de instruções (até 500 caracteres, com contador). */
function InstructionField({
  id,
  label,
  placeholder,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-cream">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={MAX_INSTRUCTION}
        rows={3}
        disabled={disabled}
        placeholder={placeholder}
        className={inputStyles}
      />
      <span className="block text-right text-xs text-muted" aria-live="off">
        {value.length}/{MAX_INSTRUCTION}
      </span>
    </div>
  );
}

/** Modal "Regenerar imagem": refaz UMA imagem do zero (a atual é substituída). Não fecha enquanto gera. */
function RegenerateImageDialog({
  storyId,
  image,
  unit,
  onClose,
  onDone,
}: {
  storyId: string;
  image: AdminListenImage;
  unit: { unitUsd: number; needsDescription: boolean } | undefined;
  onClose: () => void;
  onDone: (url: string, described: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const submit = () =>
    start(async () => {
      setError(null);
      setRunningJobId(null);
      try {
        const result = await regenerateListenImage(storyId, image.assetId, text.trim() || undefined);
        if (result.ok) onDone(result.url, result.described);
        else {
          setError(result.error);
          setRunningJobId(result.runningJobId ?? null);
        }
      } catch {
        setError("Não foi possível regenerar agora. Tente de novo.");
      }
    });

  return (
    <dialog
      ref={ref}
      aria-labelledby="regen-image-title"
      onClose={onClose}
      // Esc (cancel) e clique no fundo não fecham durante a geração.
      onCancel={(e) => pending && e.preventDefault()}
      onClick={(e) => e.target === e.currentTarget && !pending && ref.current?.close()}
      className={dialogClass}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending) submit();
        }}
        className="space-y-4 p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id="regen-image-title" className="font-serif text-xl text-cream">
            Regenerar imagem
          </h3>
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} aria-label="Fechar" className={iconBtn}>
            <Icon name="x" className="size-5" />
          </button>
        </div>

        <p className="text-sm text-muted">A IA gera esta imagem de novo, do zero, a partir do trecho abaixo. A imagem atual será substituída.</p>

        <blockquote className="max-h-32 overflow-y-auto rounded-lg border-l-2 border-rose/60 bg-plum/70 px-3 py-2 text-sm italic text-cream/90">
          {image.contextText || "(sem trecho)"}
        </blockquote>

        <div className="mx-auto aspect-square w-full max-w-40 overflow-hidden rounded-lg bg-wine ring-1 ring-line/60">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.url} alt="Imagem atual" className="size-full object-cover" />
        </div>

        <InstructionField
          id="regen-image-instruction"
          label="Instruções (opcional)"
          placeholder="Ex.: mais realista, luz mais quente"
          value={text}
          onChange={setText}
          disabled={pending}
        />

        {image.intimate && <p className="text-xs text-muted">Imagem íntima: valem as mesmas regras de segurança da geração (só adultos).</p>}
        {unit?.needsDescription && (
          <p className="text-xs text-amber">Esta imagem não tem o registro da geração; a IA vai descrever o momento antes (custo um pouco maior).</p>
        )}

        <p className="text-sm text-cream">
          {unit ? (
            <>
              Custo estimado: <strong className="whitespace-nowrap">~US$ {usd(unit.unitUsd)}</strong> na Venice.
            </>
          ) : (
            "Custo conforme o modelo da imagem."
          )}
        </p>

        <div aria-live="polite">
          {error && (
            <div className="space-y-1.5">
              <FormMessage error={error} />
              {runningJobId && (
                <Link href={`/admin/gerar/${runningJobId}`} className="text-sm font-semibold text-amber underline-offset-2 hover:underline">
                  Acompanhar a geração em andamento
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} className={buttonStyles.ghost}>
            Cancelar
          </button>
          <button type="submit" disabled={pending} aria-busy={pending} className={buttonStyles.primary}>
            {pending ? "Gerando…" : "Confirmar e regenerar"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Modal "Regenerar todas": instruções comuns + confirmação do custo; ao confirmar, segue para o acompanhamento do job. */
function RegenerateAllDialog({
  storyId,
  estimate,
  onClose,
  onStarted,
  onStale,
}: {
  storyId: string;
  estimate: Extract<RegenerateImagesEstimate, { ok: true }>;
  onClose: () => void;
  onStarted: (jobId: string) => void;
  /** O custo mudou: recarrega a estimativa (o valor novo aparece aqui e pede nova confirmação). */
  onStale: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = estimate.count;

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const submit = () =>
    start(async () => {
      setError(null);
      setRunningJobId(null);
      try {
        const result = await regenerateAllListenImages(storyId, text.trim(), estimate.totalUsd);
        if (result.ok) {
          onStarted(result.jobId);
          return;
        }
        setRunningJobId(result.runningJobId ?? null);
        if (result.error.startsWith("O custo mudou")) {
          setError(`${result.error} O valor foi atualizado acima.`);
          onStale();
        } else setError(result.error);
      } catch {
        setError("Não foi possível iniciar agora. Tente de novo.");
      }
    });

  return (
    <dialog
      ref={ref}
      aria-labelledby="regen-all-title"
      onClose={onClose}
      onCancel={(e) => pending && e.preventDefault()}
      onClick={(e) => e.target === e.currentTarget && !pending && ref.current?.close()}
      className={dialogClass}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending && n > 0) submit();
        }}
        className="space-y-4 p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id="regen-all-title" className="font-serif text-xl text-cream">
            Regenerar todas as imagens
          </h3>
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} aria-label="Fechar" className={iconBtn}>
            <Icon name="x" className="size-5" />
          </button>
        </div>

        <InstructionField
          id="regen-all-instruction"
          label="Instruções para todas as imagens (opcional)"
          placeholder="Ex.: mais realista, rostos adultos, luz mais quente"
          value={text}
          onChange={setText}
          disabled={pending}
        />

        <div role="group" aria-labelledby="regen-all-confirm" className="space-y-2 rounded-lg border border-amber/40 bg-wine/60 p-4">
          <p id="regen-all-confirm" className="text-sm text-cream">
            Regenerar {n} {n === 1 ? "imagem" : "imagens"} por <strong className="whitespace-nowrap">~US$ {usd(estimate.totalUsd)}</strong>?
          </p>
          <p className="text-xs text-muted">
            O valor é uma estimativa: pode ser maior se alguma imagem usar o modelo de reserva.
            {estimate.withoutTrace > 0 &&
              ` ${estimate.withoutTrace === 1 ? "1 imagem não tem" : `${estimate.withoutTrace} imagens não têm`} o registro da geração; a IA descreve o momento antes (já incluído no valor).`}{" "}
            As imagens atuais são substituídas conforme ficam prontas; as que falharem continuam como estavam. Você acompanha o andamento na tela seguinte.
          </p>
        </div>

        <div aria-live="polite">
          {error && (
            <div className="space-y-1.5">
              <FormMessage error={error} />
              {runningJobId && (
                <Link href={`/admin/gerar/${runningJobId}`} className="text-sm font-semibold text-amber underline-offset-2 hover:underline">
                  Acompanhar a geração em andamento
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} disabled={pending} className={buttonStyles.ghost}>
            Cancelar
          </button>
          <button type="submit" disabled={pending || n === 0} aria-busy={pending} className={buttonStyles.primary}>
            {pending ? "Iniciando…" : "Confirmar e regenerar"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
