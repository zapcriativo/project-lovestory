"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { estimateRegenerateText, regenerateStoryText, restoreStoryText, type RegenerateTextEstimate } from "@/lib/actions/regenerate-text";
import { Badge, buttonStyles, cx, FormMessage, inputStyles } from "@/components/ui";

type Estimate = Extract<RegenerateTextEstimate, { ok: true }>;

const MAX_INSTRUCTION = 500;
const INTENSITY: Record<Estimate["intensity"], string> = { leve: "Leve", media: "Média", intensa: "Intensa" };
const usd = (n: number) => `US$ ${n.toFixed(2).replace(".", ",")}`;

/**
 * "Gerar novo texto com IA" (só no idioma original): diálogo de confirmação com custo, elenco e avisos, e "Desfazer" quando há
 * texto anterior guardado. O texto só é trocado ao fim do job (/admin/gerar/<id>).
 */
export function RegenerateText({ storyId, dirty }: { storyId: string; dirty: boolean }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const undoRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const undoTitleId = useId();
  const [instruction, setInstruction] = useState("");
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasBackup, setHasBackup] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [sending, startSend] = useTransition();
  const [undoing, startUndo] = useTransition();
  const reqRef = useRef(0);
  // Instrução (aparada) para a qual a estimativa na tela foi calculada; null = sem estimativa válida.
  const estimatedForRef = useRef<string | null>(null);

  const load = useCallback(
    async (text: string): Promise<Estimate | null> => {
      const req = ++reqRef.current;
      const norm = text.trim();
      setLoading(true);
      setError(null);
      const r = await estimateRegenerateText(storyId, { instruction: norm || undefined });
      if (req !== reqRef.current) return null;
      setLoading(false);
      if (r.ok) {
        estimatedForRef.current = norm;
        setEstimate(r);
        setHasBackup(r.hasBackup);
        setRunningJobId(r.runningJobId);
        return r;
      }
      estimatedForRef.current = null;
      setEstimate(null);
      setError(r.error);
      return null;
    },
    [storyId],
  );

  // Descobre se há texto anterior (para o "Desfazer") sem abrir o diálogo.
  useEffect(() => {
    let alive = true;
    estimateRegenerateText(storyId).then((r) => {
      if (alive && r.ok) {
        setHasBackup(r.hasBackup);
        setRunningJobId(r.runningJobId);
      }
    });
    return () => {
      alive = false;
    };
  }, [storyId]);

  function open() {
    setNotice(null);
    setEstimate(null);
    estimatedForRef.current = null;
    dialogRef.current?.showModal();
    void load(instruction);
  }

  function close() {
    reqRef.current++;
    dialogRef.current?.close();
  }

  function confirm() {
    if (!estimate) return;
    setError(null);
    startSend(async () => {
      // Se a instrução mudou desde a última estimativa, reestima primeiro; só envia no mesmo clique se o custo for igual ao que o botão mostrava.
      let valid: Estimate | null = estimate;
      if (estimatedForRef.current !== instruction.trim()) {
        valid = await load(instruction);
        if (!valid) return;
        // Valor diferente do que o botão mostrava: a tela já foi atualizada; exige novo clique.
        if (valid.totalUsd !== estimate.totalUsd) return;
      }
      const r = await regenerateStoryText(storyId, { instruction: instruction.trim() || undefined, confirmedCostUsd: valid.totalUsd });
      if (r.ok) {
        router.push(`/admin/gerar/${r.jobId}`);
        return;
      }
      if (r.runningJobId) setRunningJobId(r.runningJobId);
      setError(r.error);
      // Custo mudou: recalcula e pede nova confirmação com o valor novo.
      if (/custo mudou/i.test(r.error)) await load(instruction);
    });
  }

  function undo() {
    setUndoError(null);
    startUndo(async () => {
      const r = await restoreStoryText(storyId);
      if (r.ok) {
        undoRef.current?.close();
        setNotice(`Texto anterior restaurado (${r.words.toLocaleString("pt-BR")} palavras). Desfazer de novo refaz a troca.`);
        router.refresh();
        return;
      }
      setUndoError(r.error);
      if (r.runningJobId) setRunningJobId(r.runningJobId);
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={open} className={cx(buttonStyles.outline, "py-2 text-sm")}>
          Gerar novo texto com IA
        </button>
        {hasBackup && (
          <button type="button" onClick={() => { setUndoError(null); undoRef.current?.showModal(); }} className={cx(buttonStyles.ghost, "text-sm")}>
            Desfazer (voltar ao texto anterior)
          </button>
        )}
        {runningJobId && (
          <Link href={`/admin/gerar/${runningJobId}`} className="text-sm text-rose hover:underline">
            Ver geração em andamento
          </Link>
        )}
      </div>
      {notice && (
        <p role="status" className="text-xs text-amber">
          {notice}
        </p>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="m-auto w-[min(92vw,34rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-line bg-night p-5 text-cream backdrop:bg-black/70"
      >
        <div className="space-y-4">
          <h2 id={titleId} className="font-serif text-2xl">
            Gerar novo texto com IA
          </h2>

          <p role="alert" className="rounded-lg border border-amber/50 bg-amber/10 px-3 py-2 text-sm text-amber">
            O texto atual será substituído quando a geração terminar (o anterior fica guardado para desfazer).
            {dirty && " Você tem alterações não salvas no editor: elas serão perdidas."}
          </p>

          {loading && !estimate && (
            <p role="status" className="text-sm text-muted">
              Calculando o custo…
            </p>
          )}

          {estimate && (
            <div className="space-y-3 text-sm" aria-busy={loading}>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-line/60 bg-plum p-3">
                <dt className="text-muted">Custo total</dt>
                <dd className="text-right font-semibold text-cream">{usd(estimate.totalUsd)}</dd>
                <dt className="text-muted">Bíblia</dt>
                <dd className="text-right">{usd(estimate.bibleUsd)}</dd>
                <dt className="text-muted">
                  {estimate.parts} {estimate.parts === 1 ? "parte" : "partes"} (~{estimate.wordsPerPart.toLocaleString("pt-BR")} palavras)
                </dt>
                <dd className="text-right">{usd(estimate.partsUsd)}</dd>
                <dt className="text-muted">Duração</dt>
                <dd className="text-right">~{estimate.minutes} min</dd>
                <dt className="text-muted">Intensidade</dt>
                <dd className="text-right">{INTENSITY[estimate.intensity]}</dd>
              </dl>

              <div>
                <h3 className="mb-1 font-semibold">Personagens usadas</h3>
                <ul className="flex flex-wrap gap-1.5">
                  {estimate.cast.map((c) => (
                    <li key={c.id}>
                      <Badge tone={c.kind === "couple" ? "lilac" : "muted"}>
                        {c.name}
                        {c.kind === "couple" ? " (casal)" : ""}
                      </Badge>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-muted">O texto é recriado com o elenco atual da história.</p>
                {estimate.castChanged && (
                  <p role="status" className="mt-2 rounded-lg border border-rose/50 bg-rose/10 px-3 py-2 text-rose">
                    O elenco mudou: o texto será recriado com estes personagens. Título, chamada e sinopse podem citar os antigos.
                  </p>
                )}
                {estimate.fromFallback && (
                  <p className="mt-2 text-xs text-muted">Sem geração anterior com bíblia: o tema será o título e o contexto, a sinopse.</p>
                )}
              </div>

              {estimate.warnings.length > 0 && (
                <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2">
                  <h3 className="mb-1 font-semibold text-amber">O que fica desatualizado</h3>
                  <ul className="list-disc space-y-1 pl-5 text-xs text-amber">
                    {estimate.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor={`${titleId}-ins`} className="block text-sm font-medium">
              Instrução extra <span className="font-normal text-muted">(opcional)</span>
            </label>
            <textarea
              id={`${titleId}-ins`}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value.slice(0, MAX_INSTRUCTION))}
              onBlur={() => {
                if (estimatedForRef.current !== instruction.trim()) void load(instruction);
              }}
              rows={3}
              maxLength={MAX_INSTRUCTION}
              className={inputStyles}
              placeholder="Ex.: mais tensão no começo, final mais suave."
            />
            <p className="text-right text-xs text-muted">
              {instruction.length}/{MAX_INSTRUCTION}
            </p>
          </div>

          <div aria-live="polite">
            <FormMessage error={error} />
            {runningJobId && (
              <Link href={`/admin/gerar/${runningJobId}`} className="text-sm text-rose hover:underline">
                Ver geração em andamento
              </Link>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={close} className={buttonStyles.ghost}>
              Cancelar
            </button>
            <button type="button" onClick={confirm} disabled={!estimate || sending || Boolean(runningJobId)} className={buttonStyles.primary}>
              {sending ? "Enviando…" : estimate ? `Substituir texto e gerar (${usd(estimate.totalUsd)})` : "Substituir texto e gerar"}
            </button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={undoRef}
        aria-labelledby={undoTitleId}
        className="m-auto w-[min(92vw,28rem)] rounded-xl border border-line bg-night p-5 text-cream backdrop:bg-black/70"
      >
        <div className="space-y-4">
          <h2 id={undoTitleId} className="font-serif text-2xl">
            Voltar ao texto anterior?
          </h2>
          <p className="text-sm text-muted">
            O texto atual vira o texto guardado (desfazer de novo refaz a troca). Narração, imagens e traduções não mudam.
            {dirty && " As alterações não salvas no editor serão perdidas."}
          </p>
          <FormMessage error={undoError} />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => undoRef.current?.close()} className={buttonStyles.ghost}>
              Cancelar
            </button>
            <button type="button" onClick={undo} disabled={undoing} className={buttonStyles.primary}>
              {undoing ? "Restaurando…" : "Voltar ao texto anterior"}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
