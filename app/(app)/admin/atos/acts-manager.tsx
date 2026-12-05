"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { uploadActReference, deleteActReference } from "@/lib/actions/admin-acts";
import { MAX_ACT_REFERENCES } from "@/lib/ai/act-reference";
import type { ActWithReferences } from "@/lib/data";
import { buttonStyles, cx, FormMessage, Icon } from "@/components/ui";

type Group = { id: string; label: string; acts: ActWithReferences[] };

export function ActsManager({ groups }: { groups: Group[] }) {
  const [confirmed, setConfirmed] = useState(false);
  const [viewing, setViewing] = useState<{ url: string; alt: string } | null>(null);

  return (
    <div className="space-y-8">
      <label className="flex items-start gap-2.5 rounded-lg border border-line/60 bg-plum/60 p-4 text-sm text-cream">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-rose" />
        <span>Confirmo que é desenho/ilustração/manequim, sem pessoa real</span>
      </label>
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`grupo-${g.id}`} className="space-y-3">
          <h2 id={`grupo-${g.id}`} className="font-serif text-xl text-cream">
            {g.label}
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {g.acts.map((a) => (
              <ActCard key={a.id} act={a} canUpload={confirmed} onView={setViewing} />
            ))}
          </div>
        </section>
      ))}
      <Lightbox image={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

function ActCard({ act, canUpload, onView }: { act: ActWithReferences; canUpload: boolean; onView: (i: { url: string; alt: string }) => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const count = act.references.length;
  const full = count >= MAX_ACT_REFERENCES;
  const busy = progress !== null || deletingId !== null;

  async function onFiles(files: FileList | null) {
    const list = Array.from(files ?? []);
    if (input.current) input.current.value = "";
    if (!list.length) return;
    const slots = MAX_ACT_REFERENCES - count;
    // O proxy corta corpos acima de 10 MB antes da action; com a sobra do multipart, o teto seguro no cliente é 9 MB.
    const MAX_UPLOAD_BYTES = 9 * 1024 * 1024;
    const errors: string[] = [];
    const tooBig = list.filter((f) => f.size > MAX_UPLOAD_BYTES);
    if (tooBig.length) errors.push(`${tooBig.map((f) => f.name).join(", ")}: a imagem pode ter até 9 MB.`);
    const fits = list.filter((f) => f.size <= MAX_UPLOAD_BYTES);
    const chosen = fits.slice(0, slots);
    setError(null);
    if (fits.length > slots) errors.push(`Só cabem mais ${slots}: ${fits.length - slots} arquivo(s) ficaram de fora.`);
    for (let i = 0; i < chosen.length; i++) {
      setProgress(`Enviando ${i + 1} de ${chosen.length}…`);
      const fd = new FormData();
      fd.set("actId", act.id);
      fd.set("file", chosen[i]);
      try {
        const res = await uploadActReference(fd);
        if (!res.ok) {
          errors.push(`${chosen[i].name}: ${res.error}`);
          break;
        }
      } catch {
        errors.push(`${chosen[i].name}: não foi possível enviar agora.`);
        break;
      }
    }
    setProgress(null);
    setError(errors.length ? errors.join(" ") : null);
    router.refresh();
  }

  async function remove(id: string) {
    setDeletingId(id);
    setError(null);
    try {
      const res = await deleteActReference(id);
      if (!res.ok) setError(res.error);
      else router.refresh();
    } catch {
      setError("Não foi possível apagar agora. Tente de novo.");
    }
    setDeletingId(null);
    setConfirmingId(null);
  }

  return (
    <article className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium text-cream">{act.label}</h3>
        <span className="text-sm text-muted" aria-label={`${count} de ${MAX_ACT_REFERENCES} imagens`}>
          {count}/{MAX_ACT_REFERENCES}
        </span>
      </div>

      {count === 0 ? (
        <p className="text-sm text-muted">Sem referência — a IA usa só a descrição do ato.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-3 lg:grid-cols-5">
          {act.references.map((r, i) => (
            <li key={r.id} className="space-y-1">
              <div className="relative aspect-square overflow-hidden rounded-lg bg-night">
                <button
                  type="button"
                  onClick={() => onView({ url: r.url, alt: `${act.label}, referência ${i + 1}` })}
                  aria-label={`Ampliar referência ${i + 1} de ${act.label}`}
                  className="absolute inset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={r.url} alt="" className="size-full object-cover" loading="lazy" />
                </button>
                {confirmingId !== r.id && (
                  <button
                    type="button"
                    onClick={() => setConfirmingId(r.id)}
                    disabled={busy}
                    aria-label={`Apagar referência ${i + 1} de ${act.label}`}
                    className="absolute right-1 top-1 inline-flex size-7 items-center justify-center rounded-full bg-night/80 text-cream ring-1 ring-line hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose disabled:opacity-40"
                  >
                    <Icon name="x" className="size-4" />
                  </button>
                )}
              </div>
              {confirmingId === r.id && (
                <div className="flex flex-wrap items-center gap-1 text-xs" role="group" aria-label="Confirmar exclusão">
                  <span className="text-cream">Apagar?</span>
                  <button type="button" onClick={() => remove(r.id)} disabled={busy} className="rounded bg-rose px-2 py-1 font-semibold text-night disabled:opacity-50">
                    {deletingId === r.id ? "…" : "Sim"}
                  </button>
                  <button type="button" onClick={() => setConfirmingId(null)} disabled={busy} className="rounded px-2 py-1 text-muted hover:text-cream">
                    Não
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2">
        <input
          ref={input}
          id={`file-${act.id}`}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="sr-only"
          onChange={(e) => onFiles(e.target.files)}
          disabled={!canUpload || full || busy}
        />
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={!canUpload || full || busy}
          aria-busy={progress !== null}
          className={cx(buttonStyles.outline, "w-full sm:w-auto")}
        >
          {full ? "Limite de 5 imagens" : (progress ?? "Adicionar imagem")}
        </button>
        {!canUpload && !full && <p className="text-xs text-muted">Marque a confirmação no topo para enviar.</p>}
        <div aria-live="polite">{error && <FormMessage error={error} />}</div>
      </div>
    </article>
  );
}

function Lightbox({ image, onClose }: { image: { url: string; alt: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = image !== null;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label="Imagem ampliada"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-auto max-h-dvh w-dvw max-w-none bg-transparent p-0 text-cream backdrop:bg-black/85 md:w-[min(92vw,48rem)]"
    >
      {image && (
        <div className="relative flex max-h-dvh items-center justify-center p-4">
          <button
            type="button"
            autoFocus
            onClick={() => ref.current?.close()}
            aria-label="Fechar"
            className="absolute right-4 top-4 z-10 inline-flex size-11 items-center justify-center rounded-full bg-night/70 text-cream ring-1 ring-line hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose"
          >
            <Icon name="x" className="size-6" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.url} alt={image.alt} className="max-h-[85dvh] max-w-full rounded-xl object-contain" />
        </div>
      )}
    </dialog>
  );
}
