"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { checkGuidedMusic, deleteGuidedMusic, estimateGuidedMusic, queueGuidedMusic, saveGuidedMusic, setGuidedMusicPublished } from "@/lib/actions/admin-guided";
import { Badge, buttonStyles, cx, FormMessage, inputStyles } from "@/components/ui";
import { CostAction, labelCls, Panel, usd, type RunResult } from "./admin-parts";

export type MusicItem = { id: string; title: string; prompt: string; seconds: number; published: boolean; generating: boolean; audioUrl: string | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Confere a fila a cada ~5 s até a faixa ficar pronta (ou dar erro). */
async function pollMusic(id: string, progress: (t: string) => void, cancelled: () => boolean): Promise<RunResult> {
  for (let n = 0; n < 150 && !cancelled(); n++) {
    progress(`A música está sendo criada… (${n * 5} s)`);
    await sleep(5000);
    if (cancelled()) break;
    const r = await checkGuidedMusic(id);
    if (!r.ok) return r;
    if (r.status === "done") return { ok: true, message: "Música pronta. Ouça abaixo e publique." };
    if (r.status === "idle") return { ok: false, error: "A fila foi limpa antes de terminar. Tente gerar de novo." };
  }
  return { ok: false, error: "A música está demorando. Recarregue a página mais tarde para conferir." };
}

function MusicCard({ item }: { item: MusicItem }) {
  const router = useRouter();
  const [title, setTitle] = useState(item.title);
  const [prompt, setPrompt] = useState(item.prompt);
  const [seconds, setSeconds] = useState(item.seconds);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [resuming, setResuming] = useState<string | null>(item.generating ? "A música está sendo criada…" : null);
  const [pending, start] = useTransition();
  const dirty = title !== item.title || prompt !== item.prompt || seconds !== item.seconds;

  // Recarregou com a música na fila: retoma a conferência.
  useEffect(() => {
    if (!item.generating) return;
    let stop = false;
    pollMusic(item.id, setResuming, () => stop).then((r) => {
      if (stop) return;
      setResuming(null);
      if (r.ok) setOk(r.message ?? "Pronto.");
      else setError(r.error);
      router.refresh();
    });
    return () => {
      stop = true;
    };
  }, [item.id, item.generating, router]);

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, msg?: string) => {
    setError(null);
    setOk(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Falhou.");
      else {
        if (msg) setOk(msg);
        router.refresh();
      }
    });
  };

  return (
    <li className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={item.published ? "rose" : "muted"}>{item.published ? "Publicada" : "Rascunho"}</Badge>
        {item.audioUrl ? <Badge>Com áudio</Badge> : <Badge tone="amber">Sem áudio</Badge>}
        {resuming && <Badge tone="lilac">Gerando</Badge>}
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_8rem]">
        <label className="block space-y-1">
          <span className={labelCls}>Título</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={inputStyles} />
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>Duração (s)</span>
          <input type="number" min={30} max={300} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} className={inputStyles} />
        </label>
      </div>
      <label className="block space-y-1">
        <span className={labelCls}>Estilo (em inglês; já sai instrumental)</span>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} maxLength={3000} className={inputStyles} />
      </label>
      {item.audioUrl && <audio controls preload="none" src={item.audioUrl} className="h-9 w-full max-w-md" aria-label={`Ouvir ${item.title}`} />}
      <div className="flex flex-wrap items-start gap-3">
        <button type="button" disabled={pending || !dirty} onClick={() => act(() => saveGuidedMusic({ id: item.id, title, prompt, seconds, published: item.published }), "Salvo.")} className={buttonStyles.primary}>
          Salvar
        </button>
        <CostAction
          label={item.audioUrl ? "Gerar de novo" : "Gerar música"}
          disabled={dirty || Boolean(resuming)}
          estimate={async () => {
            const e = await estimateGuidedMusic(item.id);
            return e.ok ? { ok: true, costUsd: e.costUsd, detail: dirty ? undefined : "A faixa antiga é substituída ao terminar." } : e;
          }}
          run={async (progress) => {
            const q = await queueGuidedMusic(item.id, { replace: Boolean(item.audioUrl) });
            if (!q.ok) return q;
            progress(`Na fila (${usd(q.costUsd)})…`);
            return pollMusic(item.id, progress, () => false);
          }}
          onDone={() => router.refresh()}
        />
        <button type="button" disabled={pending || dirty || !item.audioUrl} onClick={() => act(() => setGuidedMusicPublished(item.id, !item.published))} className={buttonStyles.ghost} title={!item.audioUrl ? "Gere o áudio antes de publicar" : undefined}>
          {item.published ? "Despublicar" : "Publicar"}
        </button>
        {confirmDelete ? (
          <span className="inline-flex items-center gap-2 text-sm">
            Excluir a música e o arquivo?
            <button type="button" onClick={() => act(() => deleteGuidedMusic(item.id))} className={cx(buttonStyles.outline, "border-rose text-rose")}>
              Sim
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className={buttonStyles.ghost}>
              Não
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className={cx(buttonStyles.ghost, "text-rose")}>
            Excluir
          </button>
        )}
      </div>
      {resuming && (
        <p role="status" className="text-sm text-muted">
          {resuming}
        </p>
      )}
      <FormMessage error={error} success={ok} />
    </li>
  );
}

function NewMusic() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState(90);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await saveGuidedMusic({ title, prompt, seconds, published: false });
          if (!r.ok) return setError(r.error);
          setTitle("");
          setPrompt("");
          router.refresh();
        });
      }}
    >
      <div className="grid gap-3 md:grid-cols-[1fr_8rem]">
        <label className="block space-y-1">
          <span className={labelCls}>Título</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required className={inputStyles} />
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>Duração (s)</span>
          <input type="number" min={30} max={300} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} className={inputStyles} />
        </label>
      </div>
      <label className="block space-y-1">
        <span className={labelCls}>Estilo (em inglês)</span>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} required maxLength={3000} placeholder="slow sensual downtempo, warm pads, soft pulse, intimate" className={inputStyles} />
      </label>
      <FormMessage error={error} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        Criar música
      </button>
    </form>
  );
}

export function MusicPanel({ items }: { items: MusicItem[] }) {
  return (
    <div className="space-y-6">
      {items.length === 0 ? <p className="rounded-xl border border-line/60 bg-plum px-5 py-6 text-center text-sm text-muted">Nenhuma música ainda.</p> : <ul className="space-y-4">{items.map((m) => <MusicCard key={m.id} item={m} />)}</ul>}
      <Panel title="Nova música" description="Cria o cadastro como rascunho. Depois gere o áudio (o custo aparece antes) e publique. Sem nenhuma publicada, as sessões ficam sem música.">
        <NewMusic />
      </Panel>
    </div>
  );
}
