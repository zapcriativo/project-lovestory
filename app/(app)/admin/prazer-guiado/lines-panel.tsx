"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  deleteGuidedLine,
  estimateGuidedLines,
  estimateGuidedNarration,
  generateGuidedLines,
  narrateGuidedLine,
  narrateGuidedLines,
  saveGuidedLine,
  setGuidedLinesPublished,
} from "@/lib/actions/admin-guided";
import type { GuidedAdminLine } from "@/lib/data";
import { GUIDED_LINE_KIND_LABELS, GUIDED_TOYS, toyLabel, type GuidedLineKind } from "@/lib/guided/options";
import { Badge, buttonStyles, cx, FormMessage, inputStyles } from "@/components/ui";
import { checkboxCls, CostAction, labelCls, usd, type Estimate, type RunResult } from "./admin-parts";

type Level = 1 | 2;

function LineRow({ line, actId, onChanged }: { line: GuidedAdminLine; actId: string | null; onChanged: () => void }) {
  const [text, setText] = useState(line.text);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const dirty = text.trim() !== line.text.trim();

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => {
    setError(null);
    setNote(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Falhou.");
      else {
        if (r.message) setNote(r.message);
        onChanged();
      }
    });
  };

  const save = () =>
    run(async () => {
      const r = await saveGuidedLine({ id: line.id, actId, kind: line.kind, level: line.level, toy: line.toy, text, published: line.published });
      return r.ok ? { ok: true, message: r.audioCleared ? "Texto salvo. O áudio antigo foi descartado: narre de novo." : "Salvo." } : r;
    });

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={line.published ? "rose" : "muted"}>{line.published ? "Publicada" : "Rascunho"}</Badge>
        {line.toy && <Badge tone="lilac">{toyLabel(line.toy)}</Badge>}
        {line.audioUrl ? <Badge>Com áudio{line.audioSeconds ? ` · ${line.audioSeconds.toFixed(1)} s` : ""}</Badge> : <Badge tone="amber">Sem áudio</Badge>}
        {line.staleVoice && <Badge tone="amber">Voz antiga</Badge>}
      </div>
      <label className="block">
        <span className="sr-only">Texto da fala</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={2000} className={inputStyles} />
      </label>
      {line.audioUrl && <audio controls preload="none" src={line.audioUrl} className="h-9 w-full max-w-md" aria-label="Ouvir a fala" />}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={pending || !dirty} className={buttonStyles.primary}>
          Salvar
        </button>
        <button
          type="button"
          onClick={() => run(async () => { const r = await narrateGuidedLine(line.id); return r.ok ? { ok: true, message: `Narrada (${usd(r.costUsd)}).` } : r; })}
          disabled={pending || dirty}
          title={dirty ? "Salve o texto antes de narrar" : undefined}
          className={buttonStyles.outline}
        >
          {line.audioUrl ? "Renarrar" : "Narrar"}
        </button>
        <button
          type="button"
          onClick={() => run(() => saveGuidedLine({ id: line.id, actId, kind: line.kind, level: line.level, toy: line.toy, text: line.text, published: !line.published }))}
          disabled={pending || dirty}
          className={buttonStyles.ghost}
        >
          {line.published ? "Despublicar" : "Publicar"}
        </button>
        {confirmDelete ? (
          <span className="inline-flex items-center gap-2 text-sm">
            Excluir esta fala?
            <button type="button" onClick={() => run(() => deleteGuidedLine(line.id))} disabled={pending} className={cx(buttonStyles.outline, "border-rose text-rose")}>
              Sim, excluir
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className={buttonStyles.ghost}>
              Não
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} disabled={pending} className={cx(buttonStyles.ghost, "text-rose")}>
            Excluir
          </button>
        )}
      </div>
      <FormMessage error={error} success={note} />
    </li>
  );
}

function AddLine({ actId, level, kinds, onChanged }: { actId: string | null; level: Level; kinds: readonly GuidedLineKind[]; onChanged: () => void }) {
  const [kind, setKind] = useState<GuidedLineKind>(kinds[0]);
  const [toy, setToy] = useState<string>(GUIDED_TOYS[0].id);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `add-${actId ?? "pool"}-${level}`;
  return (
    <form
      className="space-y-2 rounded-lg border border-dashed border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await saveGuidedLine({ actId, kind, level, toy: kind === "brinquedo" ? toy : null, text });
          if (!r.ok) setError(r.error);
          else {
            setText("");
            onChanged();
          }
        });
      }}
    >
      <p className={labelCls}>Adicionar fala à mão</p>
      <div className="flex flex-wrap gap-2">
        <label className="space-y-1">
          <span className="block text-xs text-muted">Tipo</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as GuidedLineKind)} className={cx(inputStyles, "w-auto")}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {GUIDED_LINE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        {kind === "brinquedo" && (
          <label className="space-y-1">
            <span className="block text-xs text-muted">Brinquedo</span>
            <select value={toy} onChange={(e) => setToy(e.target.value)} className={cx(inputStyles, "w-auto")}>
              {GUIDED_TOYS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label htmlFor={id} className="sr-only">
        Texto da nova fala
      </label>
      <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={2000} placeholder="Texto da fala. Marcas aceitas: [breath] [sigh] [moan] [pause]" className={inputStyles} />
      <FormMessage error={error} />
      <button type="submit" disabled={pending || !text.trim()} className={buttonStyles.outline}>
        Adicionar
      </button>
    </form>
  );
}

function LevelSection({ scope, actId, level, lines, kinds }: { scope: string; actId: string | null; level: Level; lines: GuidedAdminLine[]; kinds: readonly GuidedLineKind[] }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const [replace, setReplace] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingPub, start] = useTransition();
  const withAudio = lines.filter((l) => l.audioUrl).length;
  const published = lines.filter((l) => l.published).length;
  const staleCount = lines.filter((l) => l.staleVoice).length;

  const estimateLines = async (): Promise<Estimate> => {
    const r = await estimateGuidedLines({ scope });
    if (!r.ok) return r;
    return {
      ok: true,
      costUsd: r.totalUsd,
      detail: (
        <>
          Texto da IA {usd(r.textUsd)} + narração aproximada das ~{r.lines} falas {usd(r.narrationUsd)}. O custo da narração só vem se você narrar depois.
          {replace && <strong className="mt-1 block text-rose">As falas deste nível serão apagadas (com os áudios) antes de gerar.</strong>}
        </>
      ),
    };
  };
  const runLines = async (): Promise<RunResult> => {
    const r = await generateGuidedLines({ scope, level, replace });
    return r.ok ? { ok: true, message: `${r.created} fala(s) criadas como rascunho (custo ${usd(r.costUsd)}). Revise, narre e publique.` } : r;
  };

  const estimateNarr = async (): Promise<Estimate> => {
    const r = await estimateGuidedNarration({ scope, level, includeStale: stale });
    if (!r.ok) return r;
    if (r.lines === 0) return { ok: false, error: "Todas as falas já têm áudio." };
    return { ok: true, costUsd: r.costUsd, detail: `${r.lines} fala(s) para narrar, em lotes de 6.` };
  };
  const runNarr = async (progress: (t: string) => void): Promise<RunResult> => {
    let done = 0;
    let cost = 0;
    let failed = 0;
    for (let guard = 0; guard < 300; guard++) {
      progress(`Narrando… ${done} prontas`);
      const r = await narrateGuidedLines({ scope, level, limit: 6, includeStale: stale });
      if (!r.ok) return { ok: false, error: `${r.error}${done ? ` (${done} já narradas, ${usd(cost)})` : ""}` };
      done += r.done;
      cost += r.costUsd;
      failed += r.failed.length;
      if (r.remaining <= 0 || r.done === 0) break;
    }
    return { ok: true, message: `${done} fala(s) narradas (${usd(cost)}).${failed ? ` ${failed} falharam: tente de novo ou narre uma a uma.` : ""}` };
  };

  const publishAll = (value: boolean) => {
    setError(null);
    start(async () => {
      const r = await setGuidedLinesPublished({ scope, level, published: value });
      if (!r.ok) setError(r.error);
      else refresh();
    });
  };

  return (
    <section aria-label={`Falas do nível ${level}`} className="space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-serif text-xl text-cream">Nível {level} {level === 1 ? "· sensual" : "· explícito"}</h3>
        <p className="text-xs text-muted">
          {lines.length} falas · {withAudio} com áudio · {published} publicadas
          {staleCount > 0 && ` · ${staleCount} com voz antiga`}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <CostAction label="Gerar falas" estimate={estimateLines} run={runLines} onDone={refresh} hint="Cria falas novas como rascunho." />
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className={checkboxCls} />
            Substituir as falas deste nível
          </label>
        </div>
        <div className="space-y-2">
          <CostAction label="Gerar narrações" estimate={estimateNarr} run={runNarr} onDone={refresh} hint="Narra as falas que ainda estão sem áudio." />
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} className={checkboxCls} />
            Renarrar também as de voz antiga
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => publishAll(true)} disabled={pendingPub || !lines.length} className={buttonStyles.outline}>
          Publicar todas
        </button>
        <button type="button" onClick={() => publishAll(false)} disabled={pendingPub || !lines.length} className={buttonStyles.ghost}>
          Voltar todas para rascunho
        </button>
      </div>
      <FormMessage error={error} />

      {kinds.map((k) => {
        const group = lines.filter((l) => l.kind === k);
        return (
          <div key={k} className="space-y-1">
            <h4 className="text-sm font-semibold text-cream">
              {GUIDED_LINE_KIND_LABELS[k]} <span className="font-normal text-muted">({group.length})</span>
            </h4>
            {group.length === 0 ? (
              <p className="text-sm text-muted">Nenhuma ainda.</p>
            ) : (
              <ul className="divide-y divide-line/40">
                {group.map((l) => (
                  <LineRow key={`${l.id}:${l.text}`} line={l} actId={actId} onChanged={refresh} />
                ))}
              </ul>
            )}
          </div>
        );
      })}

      <AddLine actId={actId} level={level} kinds={kinds} onChanged={refresh} />
    </section>
  );
}

/** Falas dos dois níveis de um ato (`actId`) ou do banco geral (`actId` null). */
export function LinesPanel({ actId, lines, kinds }: { actId: string | null; lines: Record<Level, GuidedAdminLine[]>; kinds: readonly GuidedLineKind[] }) {
  const scope = actId ?? "pool";
  return (
    <div className="space-y-6">
      {([1, 2] as const).map((lvl) => (
        <LevelSection key={lvl} scope={scope} actId={actId} level={lvl} lines={lines[lvl]} kinds={kinds} />
      ))}
    </div>
  );
}
