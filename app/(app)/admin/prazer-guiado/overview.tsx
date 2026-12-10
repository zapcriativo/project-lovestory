"use client";
/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  checkGuidedMusic,
  convertGuidedActImages,
  estimateGuidedMissing,
  generateGuidedActImage,
  generateGuidedLines,
  narrateGuidedLines,
  queueGuidedMusic,
  reorderGuidedActs,
  saveGuidedActImage,
  setGuidedActPublished,
} from "@/lib/actions/admin-guided";
import { GUIDED_LINE_KIND_LABELS, GUIDED_POOL_KINDS, type GuidedLineKind, type GuidedPoolKind } from "@/lib/guided/options";
import { Badge, buttonStyles, cx, FormMessage, Icon } from "@/components/ui";
import { CostAction, rejectedNote, usd, type Estimate, type RunResult } from "./admin-parts";

type LevelStatus = { instructions: number; incentives: number; withAudio: number; total: number; ready: boolean; published: number; oldStyle?: number };
type Item = { id: string; name: string; category: string; published: boolean; hasImage: boolean; imageUrl: string | null; levels: Record<1 | 2, LevelStatus> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lista de uma fase com subir/descer (grava a ordem de todos os atos) e publicar/despublicar. */
export function ActList({ items: initial, others, phase }: { items: Item[]; others: Item[]; phase: "aquecimento" | "ato" }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [source, setSource] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (source !== initial) {
    setSource(initial);
    setItems(initial);
  }

  const move = (i: number, delta: -1 | 1) => {
    const j = i + delta;
    if (j < 0 || j >= items.length) return;
    const previous = items;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
    setError(null);
    // A posição é global: grava aquecimento primeiro e depois atos, preservando a outra fase como está.
    const all = phase === "aquecimento" ? [...next, ...others] : [...others, ...next];
    start(async () => {
      const r = await reorderGuidedActs(all.map((a) => a.id));
      if (!r.ok) {
        setItems(previous);
        setError(r.error);
      } else router.refresh();
    });
  };

  const togglePublished = (id: string, published: boolean) => {
    setError(null);
    start(async () => {
      const r = await setGuidedActPublished(id, published);
      if (!r.ok) setError(r.error);
      else router.refresh();
    });
  };

  if (items.length === 0) return <p className="rounded-xl border border-line/60 bg-plum px-5 py-6 text-center text-sm text-muted">Nada por aqui ainda.</p>;

  return (
    <div className="space-y-2">
      <FormMessage error={error} />
      <ol className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60">
        {items.map((a, i) => (
          <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-3 md:px-4">
            <div className="flex shrink-0 flex-col gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={pending || i === 0} aria-label={`Subir ${a.name}`} className="rounded-md border border-line p-1 text-cream hover:border-rose/70 disabled:opacity-30">
                <Icon name="arrow-down" className="size-4 rotate-180" />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={pending || i === items.length - 1} aria-label={`Descer ${a.name}`} className="rounded-md border border-line p-1 text-cream hover:border-rose/70 disabled:opacity-30">
                <Icon name="arrow-down" className="size-4" />
              </button>
            </div>
            {a.imageUrl ? (
              <img src={a.imageUrl} alt="" className="size-14 shrink-0 rounded-lg object-cover ring-1 ring-line" />
            ) : (
              <span className="inline-flex size-14 shrink-0 items-center justify-center rounded-lg bg-wine text-muted" title="Sem imagem">
                <Icon name="image" />
              </span>
            )}
            <Link href={`/admin/prazer-guiado/${a.id}`} className="min-w-0 flex-1 space-y-1 rounded-md focus-visible:outline-2 focus-visible:outline-rose">
              <span className="block truncate font-medium text-cream">{a.name}</span>
              <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                {([1, 2] as const).map((lvl) => (
                  <span key={lvl} className={cx(a.levels[lvl].ready ? "text-cream" : "")}>
                    Nível {lvl}: {a.levels[lvl].total} falas · áudio {a.levels[lvl].withAudio}/{a.levels[lvl].total} · publicadas {a.levels[lvl].published}
                    {a.levels[lvl].ready ? " ✓" : ""}
                    {(a.levels[lvl].oldStyle ?? 0) > 0 && <span className="text-amber"> · {a.levels[lvl].oldStyle} no estilo antigo</span>}
                  </span>
                ))}
                <span>{a.hasImage ? "imagem ✓" : "sem imagem"}</span>
              </span>
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              {a.published ? <Badge tone="rose">Publicado</Badge> : <Badge>Rascunho</Badge>}
              <button type="button" onClick={() => togglePublished(a.id, !a.published)} disabled={pending} className={cx(buttonStyles.ghost, "text-xs")}>
                {a.published ? "Despublicar" : "Publicar"}
              </button>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

type PoolStat = { total: number; withAudio: number; published: number; oldStyle?: number };

/** Resumo do banco geral. Tipo ausente no resumo (o servidor ainda não conta) aparece como zero. */
export function PoolSummary({ pool }: { pool: Record<1 | 2, Partial<Record<GuidedLineKind, PoolStat>>> }) {
  const kinds = GUIDED_POOL_KINDS;
  return (
    <section aria-labelledby="pool-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pool-title" className="font-serif text-2xl text-cream">
          Falas gerais
        </h2>
        <Link href="/admin/prazer-guiado/falas" className={buttonStyles.ghost}>
          Editar <Icon name="arrow-right" className="size-4" />
        </Link>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line/60 bg-plum/60">
        <table className="w-full min-w-[28rem] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Tipo</th>
              <th className="px-4 py-2 font-medium">Nível 1 (falas · áudio · publicadas)</th>
              <th className="px-4 py-2 font-medium">Nível 2</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/40">
            {kinds.map((k) => (
              <tr key={k}>
                <td className="px-4 py-2 text-cream">{GUIDED_LINE_KIND_LABELS[k]}</td>
                {([1, 2] as const).map((l) => (
                  <td key={l} className="px-4 py-2 tabular-nums text-muted">
                    {pool[l][k]?.total ?? 0} · {pool[l][k]?.withAudio ?? 0} · {pool[l][k]?.published ?? 0}
                    {(pool[l][k]?.oldStyle ?? 0) > 0 && <span className="text-amber"> · {pool[l][k]?.oldStyle} no estilo antigo</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** "Gerar tudo que falta": mostra o custo total por categoria e, ao confirmar, executa em sequência pelas actions. */
export function MissingPanel() {
  const router = useRouter();
  const [plan, setPlan] = useState<{ linesToGenerate: { scope: string; level: 1 | 2 }[]; poolKindsToGenerate: { level: 1 | 2; kind: GuidedPoolKind }[]; imagesMissing: string[]; musicMissing: string[] } | null>(null);

  const estimate = async (): Promise<Estimate> => {
    const r = await estimateGuidedMissing();
    if (!r.ok) return r;
    setPlan({ linesToGenerate: r.linesToGenerate, poolKindsToGenerate: r.poolKindsToGenerate, imagesMissing: r.imagesMissing, musicMissing: r.musicMissing });
    if (r.totalUsd === 0 && r.linesToNarrate === 0 && !r.poolKindsToGenerate.length && !r.imagesMissing.length && !r.musicMissing.length) return { ok: false, error: "Não falta nada para gerar." };
    return {
      ok: true,
      costUsd: r.totalUsd,
      detail: (
        <ul className="list-disc space-y-0.5 pl-5">
          <li>
            Falas: {r.linesToGenerate.length} lote(s) para gerar, {usd(r.textUsd)}
          </li>
          {r.poolKindsToGenerate.length > 0 && (
            <li>
              Falas gerais que faltam em bancos já existentes:{" "}
              {r.poolKindsToGenerate.map((x) => `${GUIDED_LINE_KIND_LABELS[x.kind]} (nível ${x.level})`).join(", ")} (incluído no valor das falas)
            </li>
          )}
          <li>
            Narração: ~{r.linesToNarrate} fala(s), {usd(r.narrationUsd)}
          </li>
          <li>
            Imagens: {r.imagesMissing.length} ato(s) (a 1ª variante é salva; troque depois no ato), {usd(r.imagesUsd)}
          </li>
          <li>
            Músicas: {r.musicMissing.length} faixa(s), {usd(r.musicUsd)}
          </li>
          <li>Tudo nasce como rascunho. Publique depois de revisar.</li>
        </ul>
      ),
    };
  };

  const run = async (progress: (t: string) => void): Promise<RunResult> => {
    if (!plan) return { ok: false, error: "Calcule o custo antes." };
    let cost = 0;
    const warnings: string[] = [];

    // 1) Músicas entram na fila primeiro (demoram) e são conferidas no fim.
    const queued: string[] = [];
    for (const [i, id] of plan.musicMissing.entries()) {
      progress(`Pedindo música ${i + 1}/${plan.musicMissing.length}…`);
      const q = await queueGuidedMusic(id);
      if (q.ok) {
        queued.push(id);
        cost += q.costUsd;
      } else warnings.push(`Música: ${q.error}`);
    }

    // 2) Falas.
    for (const [i, l] of plan.linesToGenerate.entries()) {
      progress(`Gerando falas ${i + 1}/${plan.linesToGenerate.length}…`);
      const r = await generateGuidedLines({ scope: l.scope, level: l.level });
      if (!r.ok) return { ok: false, error: `Parou nas falas: ${r.error} (já gasto: ${usd(cost)})` };
      cost += r.costUsd;
      const note = rejectedNote(r).trim();
      if (note) warnings.push(`Falas (${l.scope === "pool" ? "gerais" : "ato"}, nível ${l.level}): ${note}`);
    }
    for (const [i, x] of plan.poolKindsToGenerate.entries()) {
      progress(`Gerando falas gerais ${i + 1}/${plan.poolKindsToGenerate.length} (${GUIDED_LINE_KIND_LABELS[x.kind]}, nível ${x.level})…`);
      const r = await generateGuidedLines({ scope: "pool", level: x.level, kind: x.kind });
      if (!r.ok) return { ok: false, error: `Parou nas falas gerais: ${r.error} (já gasto: ${usd(cost)})` };
      cost += r.costUsd;
      const note = rejectedNote(r).trim();
      if (note) warnings.push(`${GUIDED_LINE_KIND_LABELS[x.kind]} (nível ${x.level}): ${note}`);
    }

    // 3) Narração em lotes.
    let narrated = 0;
    for (let guard = 0; guard < 400; guard++) {
      progress(`Narrando falas… ${narrated} prontas`);
      const r = await narrateGuidedLines({ scope: "all", limit: 6 });
      if (!r.ok) return { ok: false, error: `Parou na narração: ${r.error} (já gasto: ${usd(cost)})` };
      narrated += r.done;
      cost += r.costUsd;
      if (r.failed.length) warnings.push(`${r.failed.length} fala(s) falharam na narração`);
      if (r.remaining <= 0 || r.done === 0) break;
    }

    // 4) Imagens (salva a primeira variante).
    for (const [i, id] of plan.imagesMissing.entries()) {
      progress(`Gerando imagem ${i + 1}/${plan.imagesMissing.length}…`);
      const g = await generateGuidedActImage(id);
      if (!g.ok) {
        warnings.push(`Imagem: ${g.error}`);
        continue;
      }
      cost += g.costUsd;
      const s = await saveGuidedActImage(id, g.images[0]);
      if (!s.ok) warnings.push(`Imagem: ${s.error}`);
    }

    // 5) Músicas: confere a fila a cada ~5 s (até ~10 min).
    let waiting = [...queued];
    for (let n = 0; waiting.length && n < 120; n++) {
      progress(`Aguardando ${waiting.length} música(s)…`);
      await sleep(5000);
      const still: string[] = [];
      for (const id of waiting) {
        const c = await checkGuidedMusic(id);
        if (!c.ok) warnings.push(`Música: ${c.error}`);
        else if (c.status === "processing") still.push(id);
      }
      waiting = still;
    }
    if (waiting.length) warnings.push(`${waiting.length} música(s) ainda gerando: confira na aba Músicas.`);

    return { ok: true, message: `Concluído. Custo aproximado: ${usd(cost)}.${warnings.length ? ` Avisos: ${[...new Set(warnings)].join("; ")}` : ""}` };
  };

  return (
    <section aria-labelledby="missing-title" className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-5">
      <h2 id="missing-title" className="font-serif text-2xl text-cream">
        Gerar tudo que falta
      </h2>
      <p className="text-sm text-muted">Gera as falas dos atos sem texto, narra as que estão sem áudio, cria as imagens e as músicas que faltam. Mostra o custo antes e pede confirmação.</p>
      <CostAction label="Gerar tudo que falta" estimate={estimate} run={run} variant="primary" onDone={() => router.refresh()} />
    </section>
  );
}

/** Converte as ilustrações antigas (preto sobre branco) para as cores do site. Sem IA, sem custo; pode repetir à vontade. */
export function ConvertImagesPanel() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const convert = () => {
    if (!window.confirm("Converter as ilustrações antigas (fundo branco) para o fundo escuro com traços rosa claro? Não usa IA nem tem custo, e as que já estão no estilo novo não mudam. A imagem antiga só é apagada depois da nova ser salva.")) return;
    setError(null);
    setMessage(null);
    start(async () => {
      const r = await convertGuidedActImages();
      if (!r.ok) return setError(r.error);
      const failures = r.failed.length ? ` Falharam (a original foi mantida): ${r.failed.map((f) => `${f.name} (${f.error})`).join("; ")}` : "";
      setMessage(`${r.converted} imagem(ns) convertida(s), ${r.skipped} já no estilo novo ou sem imagem.${failures}`);
      router.refresh();
    });
  };

  return (
    <section aria-labelledby="convert-title" className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-5">
      <h2 id="convert-title" className="font-serif text-2xl text-cream">
        Estilo das ilustrações
      </h2>
      <p className="text-sm text-muted">As ilustrações novas já saem com fundo roxo escuro e traços rosa claro. Use o botão para converter, de uma vez, as que foram geradas antes (preto sobre branco). Sem custo de IA.</p>
      <button type="button" onClick={convert} disabled={pending} className={buttonStyles.outline}>
        {pending ? "Convertendo…" : "Converter imagens existentes para o novo estilo"}
      </button>
      <FormMessage error={error} success={message} />
    </section>
  );
}
