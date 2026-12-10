"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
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
import { GUIDED_DELIVERIES, GUIDED_LINE_KIND_LABELS, GUIDED_STYLE_VERSION, GUIDED_TAGS, GUIDED_TOYS, tagInsertText, toyLabel, type GuidedDelivery, type GuidedLineKind, type GuidedPoolKind } from "@/lib/guided/options";
import { Badge, buttonStyles, cx, FormMessage, inputStyles } from "@/components/ui";
import { checkboxCls, CostAction, labelCls, rejectedNote, usd, type Estimate, type RunResult } from "./admin-parts";
import { insertTag } from "./insert-tag";

/** Uma linha de ajuda por tipo de fala (aparece sob o título de cada grupo). */
const KIND_HELP: Record<GuidedLineKind, string> = {
  intro: "A primeira fala da sessão. É a única que contas sem Premium ouvem.",
  instrucao: "Diz ao casal o que fazer quando o ato começa.",
  incentivo: "Falas curtas ao longo do ato para manter o clima.",
  brinquedo: "Entra quando o casal tem o brinquedo e o ato combina.",
  transicao: "Dita antes de cada ato novo, para ligar um ao outro.",
  final: "A despedida, no encerramento da sessão.",
  continuar: "Frases curtas tocadas entre as instruções para não ficar em silêncio.",
  pular: "Ditas quando a pessoa aperta “Vamos para o próximo”.",
};

/**
 * Textarea de uma fala com os botões "inserir marca". Os botões aparecem quando o campo (ou um deles) tem o foco e
 * continuam na ordem do Tab; o clique não tira o foco do texto, então o cursor e a seleção ficam onde estavam.
 */
function LineTextarea({
  value,
  onChange,
  rows = 2,
  id,
  label,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  id?: string;
  label: string;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const add = (tag: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const r = insertTag(value, start, end, tag);
    onChange(r.value);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(r.caret, r.caret);
    });
  };
  return (
    <div className="group space-y-1">
      <textarea id={id} ref={ref} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} rows={rows} maxLength={2000} placeholder={placeholder} className={inputStyles} />
      <div role="group" aria-label="Inserir marca no cursor" className="flex max-h-0 flex-wrap items-center gap-1 overflow-hidden opacity-0 transition-all group-focus-within:max-h-24 group-focus-within:opacity-100">
        <span className="text-xs text-muted">Inserir marca:</span>
        {GUIDED_TAGS.map((t) => (
          <button
            key={t.tag}
            type="button"
            title={t.hint}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => add(tagInsertText(t))}
            className="rounded-full border border-line px-2 py-0.5 text-xs text-cream hover:border-rose/70 focus-visible:outline-2 focus-visible:outline-rose"
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type Level = 1 | 2;

const DELIVERY_LABELS: Record<GuidedDelivery, string> = { auto: "Automático", soft: "Suave (padrão)", plain: "Natural" };
const DELIVERY_HELP = "Entrega da voz. Suave (padrão): sussurrado e íntimo. Automático: a voz decide pelo tipo da fala. Natural: voz normal. Vale na próxima narração.";

function DeliverySelect({ value, onChange, id }: { value: GuidedDelivery; onChange: (v: GuidedDelivery) => void; id: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs text-muted">
        Entrega da voz
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as GuidedDelivery)} aria-describedby={`${id}-help`} className={cx(inputStyles, "w-auto")}>
        {GUIDED_DELIVERIES.map((d) => (
          <option key={d} value={d}>
            {DELIVERY_LABELS[d]}
          </option>
        ))}
      </select>
      <p id={`${id}-help`} className="max-w-md text-xs text-muted">
        {DELIVERY_HELP}
      </p>
    </div>
  );
}

type AudioPart = NonNullable<GuidedAdminLine["audioParts"]>[number];

/**
 * Fala dividida por marca de música: toca as partes em sequência (uma termina, a próxima começa) e mostra, entre elas, o
 * ponto em que a música liga ou pausa. Parte sem áudio é só a ação de música.
 */
function AudioParts({ parts }: { parts: AudioPart[] }) {
  const els = useRef<(HTMLAudioElement | null)[]>([]);
  const next = (from: number) => {
    for (let i = from + 1; i < parts.length; i++) {
      if (parts[i].audioUrl) {
        els.current[i]?.play().catch(() => {});
        return;
      }
    }
  };
  const firstIdx = parts.findIndex((p) => p.audioUrl);
  const spoken = parts.filter((p) => p.audioUrl).length;
  return (
    <div className="space-y-2 rounded-lg border border-line/60 bg-night/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-medium text-cream">
          {spoken > 1 ? `Fala em ${spoken} partes, com marca de música` : "Fala com marca de música"}
        </p>
        <button type="button" onClick={() => els.current[firstIdx]?.play().catch(() => {})} disabled={firstIdx < 0} className={cx(buttonStyles.ghost, "text-xs")}>
          Ouvir em sequência
        </button>
      </div>
      <ol className="space-y-2">
        {parts.map((p, i) => (
          <li key={i} className="space-y-1">
            {p.music && (
              <p className="text-xs font-medium text-amber">{p.music === "play" ? "▶ música liga aqui" : "⏸ música pausa aqui"}</p>
            )}
            {p.audioUrl ? (
              <>
                {p.text && <p className="text-xs text-muted">“{p.text}”</p>}
                <audio ref={(el) => { els.current[i] = el; }} controls preload="none" src={p.audioUrl} onEnded={() => next(i)} className="h-9 w-full max-w-md" aria-label={`Ouvir a parte ${i + 1}`} />
              </>
            ) : (
              !p.music && <p className="text-xs text-muted">Parte sem áudio.</p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function LineRow({ line, actId, onChanged }: { line: GuidedAdminLine; actId: string | null; onChanged: () => void }) {
  const [text, setText] = useState(line.text);
  const [delivery, setDelivery] = useState<GuidedDelivery>(line.delivery);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const textDirty = text.trim() !== line.text.trim();
  const dirty = textDirty || delivery !== line.delivery;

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
      const r = await saveGuidedLine({ id: line.id, actId, kind: line.kind, level: line.level, toy: line.toy, text, delivery, published: line.published });
      if (!r.ok) return r;
      if (r.audioCleared) return { ok: true, message: "Texto salvo. O áudio antigo foi descartado: narre de novo." };
      return { ok: true, message: textDirty ? "Salvo." : "Entrega salva. Vale na próxima narração: o áudio atual não mudou." };
    });

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={line.published ? "rose" : "muted"}>{line.published ? "Publicada" : "Rascunho"}</Badge>
        {line.toy && <Badge tone="lilac">{toyLabel(line.toy)}</Badge>}
        {line.audioUrl ? <Badge>Com áudio{line.audioSeconds ? ` · ${line.audioSeconds.toFixed(1)} s` : ""}</Badge> : <Badge tone="amber">Sem áudio</Badge>}
        {line.staleVoice && <Badge tone="amber">Voz antiga</Badge>}
        {line.styleVersion < GUIDED_STYLE_VERSION && <Badge tone="amber">Estilo antigo</Badge>}
      </div>
      <LineTextarea value={text} onChange={setText} label="Texto da fala" />
      <DeliverySelect id={`delivery-${line.id}`} value={delivery} onChange={setDelivery} />
      {line.audioParts && (line.audioParts.length > 1 || line.audioParts.some((p) => p.music || !p.audioUrl)) ? (
        <AudioParts parts={line.audioParts} />
      ) : (
        line.audioUrl && <audio controls preload="none" src={line.audioUrl} className="h-9 w-full max-w-md" aria-label="Ouvir a fala" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={pending || !dirty} className={buttonStyles.primary}>
          Salvar
        </button>
        <button
          type="button"
          onClick={() => run(async () => { const r = await narrateGuidedLine(line.id); const n = r.ok ? (r.parts?.filter((p) => p.audioUrl).length ?? 0) : 0; return r.ok ? { ok: true, message: `Narrada${n > 1 ? ` em ${n} partes` : ""} (${usd(r.costUsd)}).` } : r; })}
          disabled={pending || dirty}
          title={dirty ? "Salve as alterações antes de narrar" : undefined}
          className={buttonStyles.outline}
        >
          {line.audioUrl ? "Renarrar" : "Narrar"}
        </button>
        <button
          type="button"
          onClick={() => run(() => saveGuidedLine({ id: line.id, actId, kind: line.kind, level: line.level, toy: line.toy, text: line.text, delivery: line.delivery, published: !line.published }))}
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

const addId = (actId: string | null, level: Level) => `add-${actId ?? "pool"}-${level}`;

function AddLine({
  actId,
  level,
  kinds,
  onChanged,
  initialKind,
  initialText = "",
}: {
  actId: string | null;
  level: Level;
  kinds: readonly GuidedLineKind[];
  onChanged: () => void;
  initialKind?: GuidedLineKind;
  initialText?: string;
}) {
  const [kind, setKind] = useState<GuidedLineKind>(initialKind && kinds.includes(initialKind) ? initialKind : kinds[0]);
  const [toy, setToy] = useState<string>(GUIDED_TOYS[0].id);
  const [delivery, setDelivery] = useState<GuidedDelivery>("soft");
  const [text, setText] = useState(initialText);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = addId(actId, level);
  return (
    <form
      className="space-y-2 rounded-lg border border-dashed border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await saveGuidedLine({ actId, kind, level, toy: kind === "brinquedo" ? toy : null, text, delivery });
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
      <DeliverySelect id={`${id}-delivery`} value={delivery} onChange={setDelivery} />
      <LineTextarea id={id} value={text} onChange={setText} label="Texto da nova fala" placeholder="Escreva como a narradora falaria ao vivo. Use “…” e as marcas para pausas e respiração." />
      <FormMessage error={error} />
      <button type="submit" disabled={pending || !text.trim()} className={buttonStyles.outline}>
        Adicionar
      </button>
    </form>
  );
}

/**
 * Gerar, narrar e publicar falas de um escopo e nível. `kind` (só no banco geral) restringe a um tipo de fala; sem ele
 * vale para o nível inteiro.
 */
function GenerationTools({ scope, level, kind, count }: { scope: string; level: Level; kind?: GuidedPoolKind; count: number }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const [replace, setReplace] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingPub, start] = useTransition();
  const what = kind ? `de “${GUIDED_LINE_KIND_LABELS[kind]}”` : "deste nível";

  const estimateLines = async (): Promise<Estimate> => {
    const r = await estimateGuidedLines({ scope, kind });
    if (!r.ok) return r;
    return {
      ok: true,
      costUsd: r.totalUsd,
      detail: (
        <>
          Texto da IA {usd(r.textUsd)} + narração aproximada das ~{r.lines} falas {usd(r.narrationUsd)}. O custo da narração só vem se você narrar depois.
          {replace && <strong className="mt-1 block text-rose">As falas {what} serão apagadas (com os áudios) antes de gerar.</strong>}
        </>
      ),
    };
  };
  const runLines = async (): Promise<RunResult> => {
    const r = await generateGuidedLines({ scope, level, replace, kind });
    return r.ok ? { ok: true, message: `${r.created} fala(s) criadas como rascunho (custo ${usd(r.costUsd)}).${rejectedNote(r)} Revise, narre e publique.` } : r;
  };

  const estimateNarr = async (): Promise<Estimate> => {
    const r = await estimateGuidedNarration({ scope, level, kind, includeStale: stale });
    if (!r.ok) return r;
    if (r.lines === 0) return { ok: false, error: "Todas as falas já têm áudio." };
    return {
      ok: true,
      costUsd: r.costUsd,
      detail: `${r.lines} fala(s) para narrar${r.requests > r.lines ? ` (${r.requests} pedidos de voz: falas com marca de música são narradas por parte)` : ""}, em lotes de 6.`,
    };
  };
  const runNarr = async (progress: (t: string) => void): Promise<RunResult> => {
    let done = 0;
    let cost = 0;
    let failed = 0;
    for (let guard = 0; guard < 300; guard++) {
      progress(`Narrando… ${done} prontas`);
      const r = await narrateGuidedLines({ scope, level, kind, limit: 6, includeStale: stale });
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
      const r = await setGuidedLinesPublished({ scope, level, kind, published: value });
      if (!r.ok) setError(r.error);
      else refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <CostAction label={kind ? "Gerar falas deste tipo" : "Gerar falas"} estimate={estimateLines} run={runLines} onDone={refresh} hint={kind ? `Cria só falas de “${GUIDED_LINE_KIND_LABELS[kind]}”, como rascunho.` : "Cria falas novas como rascunho."} />
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className={checkboxCls} />
            Substituir as falas {what}
          </label>
        </div>
        <div className="space-y-2">
          <CostAction label={kind ? "Narrar falas deste tipo" : "Gerar narrações"} estimate={estimateNarr} run={runNarr} onDone={refresh} hint="Narra as falas que ainda estão sem áudio." />
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} className={checkboxCls} />
            Renarrar também as de voz antiga
          </label>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => publishAll(true)} disabled={pendingPub || !count} className={buttonStyles.outline}>
          {kind ? "Publicar todas deste tipo" : "Publicar todas"}
        </button>
        <button type="button" onClick={() => publishAll(false)} disabled={pendingPub || !count} className={buttonStyles.ghost}>
          Voltar {kind ? "deste tipo" : "todas"} para rascunho
        </button>
      </div>
      <FormMessage error={error} />
    </div>
  );
}

function LevelSection({
  scope,
  actId,
  level,
  lines,
  kinds,
  introExample,
}: {
  scope: string;
  actId: string | null;
  level: Level;
  lines: GuidedAdminLine[];
  kinds: readonly GuidedLineKind[];
  introExample?: string;
}) {
  const router = useRouter();
  const refresh = () => router.refresh();
  /** "Usar como modelo": reabre o formulário de adicionar com o texto de exemplo (a chave força o recomeço do campo). */
  const [template, setTemplate] = useState<{ n: number; text: string } | null>(null);
  const withAudio = lines.filter((l) => l.audioUrl).length;
  const published = lines.filter((l) => l.published).length;
  const staleCount = lines.filter((l) => l.staleVoice).length;
  const oldStyleCount = lines.filter((l) => l.styleVersion < GUIDED_STYLE_VERSION).length;
  const isPool = actId === null;

  const applyTemplate = (text: string) => {
    setTemplate((t) => ({ n: (t?.n ?? 0) + 1, text }));
    // Depois de o formulário remontar com o texto novo.
    window.setTimeout(() => {
      const el = document.getElementById(addId(actId, level));
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus();
    }, 60);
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

      {oldStyleCount > 0 && (
        <p role="status" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-amber">
          {oldStyleCount} {oldStyleCount === 1 ? "fala no estilo antigo" : "falas no estilo antigo"} — gere de novo para deixar mais natural.
        </p>
      )}

      <GenerationTools scope={scope} level={level} count={lines.length} />

      {kinds.map((k) => {
        const group = lines.filter((l) => l.kind === k);
        return (
          <div key={k} className="space-y-1">
            <h4 className="text-sm font-semibold text-cream">
              {GUIDED_LINE_KIND_LABELS[k]} <span className="font-normal text-muted">({group.length})</span>
            </h4>
            <p className="text-xs text-muted">{KIND_HELP[k]}</p>
            {isPool && (
              <details className="rounded-lg border border-line/40 px-3 py-2">
                <summary className="cursor-pointer text-xs text-cream focus-visible:outline-2 focus-visible:outline-rose">Gerar, narrar ou publicar só este tipo</summary>
                <div className="mt-3">
                  <GenerationTools scope={scope} level={level} kind={k as GuidedPoolKind} count={group.length} />
                </div>
              </details>
            )}
            {k === "intro" && introExample && (
              <details className="rounded-lg border border-line/40 px-3 py-2">
                <summary className="cursor-pointer text-xs text-cream focus-visible:outline-2 focus-visible:outline-rose">Texto de exemplo de introdução</summary>
                <div className="mt-2 space-y-2">
                  <p className="whitespace-pre-line rounded-md bg-night/50 p-3 text-sm italic text-cream">{introExample}</p>
                  <p className="text-xs text-muted">Só uma referência de tom (a IA usa um parecido ao gerar). Não está salva em lugar nenhum.</p>
                  <button type="button" onClick={() => applyTemplate(introExample)} className={buttonStyles.outline}>
                    Usar como modelo
                  </button>
                </div>
              </details>
            )}
            {group.length === 0 ? (
              <p className="text-sm text-muted">Nenhuma ainda.</p>
            ) : (
              <ul className="divide-y divide-line/40">
                {group.map((l) => (
                  <LineRow key={`${l.id}:${l.text}:${l.delivery}`} line={l} actId={actId} onChanged={refresh} />
                ))}
              </ul>
            )}
          </div>
        );
      })}

      <AddLine key={template?.n ?? 0} actId={actId} level={level} kinds={kinds} onChanged={refresh} initialKind={template ? "intro" : undefined} initialText={template?.text ?? ""} />
    </section>
  );
}

/** Falas dos dois níveis de um ato (`actId`) ou do banco geral (`actId` null). `introExample`: texto de exemplo só para o banco geral. */
export function LinesPanel({
  actId,
  lines,
  kinds,
  introExample,
}: {
  actId: string | null;
  lines: Record<Level, GuidedAdminLine[]>;
  kinds: readonly GuidedLineKind[];
  introExample?: string;
}) {
  const scope = actId ?? "pool";
  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted">
        Escreva como a narradora falaria ao vivo: frases curtas, com “…” e marcas para pausas e respiração. As marcas estão no índice no topo da página (toque para copiar); ao clicar no campo de uma fala, os botões “Inserir marca” colocam a marca no cursor.
      </p>
      {([1, 2] as const).map((lvl) => (
        <LevelSection key={lvl} scope={scope} actId={actId} level={lvl} lines={lines[lvl]} kinds={kinds} introExample={introExample} />
      ))}
    </div>
  );
}
