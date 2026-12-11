"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteGuidedAct, saveGuidedAct } from "@/lib/actions/admin-guided";
import { ACT_OPTIONS } from "@/lib/ai/acts";
import { GUIDED_FURNITURE, GUIDED_RESTRICTIONS, GUIDED_TOYS } from "@/lib/guided/options";
import { buttonStyles, cx, FormMessage, inputStyles } from "@/components/ui";
import { checkboxCls, labelCls } from "./admin-parts";

export type ActFormValues = {
  id?: string;
  slug: string;
  name: string;
  phase: "aquecimento" | "ato" | "final";
  category: "aquecimento" | "exibicao" | "masturbacao" | "oral" | "posicao" | "anal" | "final";
  description: string;
  furniture: string[];
  tags: string[];
  toys: string[];
  requiredToy: string | null;
  minSeconds: number;
  maxSeconds: number;
  imagePrompt: string;
  storyActId: string | null;
  published: boolean;
};

export const EMPTY_ACT: ActFormValues = {
  slug: "",
  name: "",
  phase: "ato",
  category: "posicao",
  description: "",
  furniture: [],
  tags: [],
  toys: [],
  requiredToy: null,
  minSeconds: 180,
  maxSeconds: 300,
  imagePrompt: "",
  storyActId: null,
  published: false,
};

const CATEGORY_LABELS = { aquecimento: "Aquecimento", exibicao: "Exibição", masturbacao: "Masturbação mútua", oral: "Sexo oral", posicao: "Posição", anal: "Anal", final: "Final" } as const;

/** Categoria padrão ao trocar de fase: aquecimento e final têm a própria; ato usa a escolhida (ou posição). */
const categoryFor = (phase: ActFormValues["phase"], current: ActFormValues["category"]): ActFormValues["category"] =>
  phase === "aquecimento" || phase === "final" ? phase : current === "aquecimento" || current === "final" ? "posicao" : current;

const slugify = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function CheckGroup({ legend, hint, options, value, onChange }: { legend: string; hint?: string; options: readonly { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className={labelCls}>{legend}</legend>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((o) => (
          <label key={o.id} className="flex items-center gap-2 text-sm text-cream">
            <input type="checkbox" className={checkboxCls} checked={value.includes(o.id)} onChange={() => onChange(value.includes(o.id) ? value.filter((x) => x !== o.id) : [...value, o.id])} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Dados do ato (criar ou editar). Salvar de novo mantém falas e imagem. */
export function ActForm({ initial }: { initial: ActFormValues }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const set = <K extends keyof ActFormValues>(k: K, val: ActFormValues[K]) => setV((c) => ({ ...c, [k]: val }));
  const isNew = !initial.id;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOk(null);
    start(async () => {
      const r = await saveGuidedAct({ ...v, furniture: v.furniture, tags: v.tags, toys: v.toys, requiredToy: v.requiredToy || null, storyActId: v.storyActId || null } as never);
      if (!r.ok) return setError(r.error);
      if (isNew) router.replace(`/admin/prazer-guiado/${r.id}`);
      else {
        setOk("Salvo.");
        router.refresh();
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block space-y-1.5">
          <span className={labelCls}>Nome</span>
          <input
            value={v.name}
            onChange={(e) => setV((c) => ({ ...c, name: e.target.value, slug: isNew && (!c.slug || c.slug === slugify(c.name)) ? slugify(e.target.value) : c.slug }))}
            maxLength={80}
            required
            className={inputStyles}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={labelCls}>Endereço interno (slug)</span>
          <input value={v.slug} onChange={(e) => set("slug", e.target.value)} required className={inputStyles} />
        </label>
        <label className="block space-y-1.5">
          <span className={labelCls}>Fase</span>
          <select
            value={v.phase}
            onChange={(e) => {
              const phase = e.target.value as ActFormValues["phase"];
              setV((c) => ({ ...c, phase, category: categoryFor(phase, c.category) }));
            }}
            className={inputStyles}
          >
            <option value="aquecimento">Passo de aquecimento</option>
            <option value="ato">Ato</option>
            <option value="final">Ato final (fecha a sessão)</option>
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className={labelCls}>Categoria</span>
          <select value={v.category} onChange={(e) => set("category", e.target.value as ActFormValues["category"])} disabled={v.phase !== "ato"} className={inputStyles}>
            {(Object.keys(CATEGORY_LABELS) as (keyof typeof CATEGORY_LABELS)[])
              .filter((c) => (v.phase === "ato" ? c !== "aquecimento" && c !== "final" : c === v.phase))
              .map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className={labelCls}>Duração mínima (s)</span>
          <input type="number" min={20} max={1800} value={v.minSeconds} onChange={(e) => set("minSeconds", Number(e.target.value))} className={inputStyles} />
        </label>
        <label className="block space-y-1.5">
          <span className={labelCls}>Duração máxima (s)</span>
          <input type="number" min={20} max={1800} value={v.maxSeconds} onChange={(e) => set("maxSeconds", Number(e.target.value))} className={inputStyles} />
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className={labelCls}>Descrição (para o time e para a IA das falas)</span>
        <textarea value={v.description} onChange={(e) => set("description", e.target.value)} rows={3} maxLength={2000} className={inputStyles} />
      </label>

      <CheckGroup legend="Móveis em que funciona" hint="Sem nenhum marcado, o ato vale em qualquer lugar." options={GUIDED_FURNITURE} value={v.furniture} onChange={(x) => set("furniture", x)} />
      <CheckGroup legend="Marcas do ato" hint="Se a leitora marcar uma destas em “Não queremos”, o ato fica de fora." options={GUIDED_RESTRICTIONS} value={v.tags} onChange={(x) => set("tags", x)} />
      <CheckGroup legend="Brinquedos que combinam" options={GUIDED_TOYS} value={v.toys} onChange={(x) => set("toys", x)} />

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block space-y-1.5">
          <span className={labelCls}>Brinquedo obrigatório (opcional)</span>
          <select value={v.requiredToy ?? ""} onChange={(e) => set("requiredToy", e.target.value || null)} className={inputStyles}>
            <option value="">Nenhum</option>
            {GUIDED_TOYS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className={labelCls}>Ato correspondente nos contos (opcional)</span>
          <select value={v.storyActId ?? ""} onChange={(e) => set("storyActId", e.target.value || null)} className={inputStyles}>
            <option value="">Nenhum</option>
            {ACT_OPTIONS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className={labelCls}>Pose da imagem (em inglês, sem anatomia explícita)</span>
        <textarea value={v.imagePrompt} onChange={(e) => set("imagePrompt", e.target.value)} rows={3} maxLength={1500} className={inputStyles} />
        <span className="block text-xs text-muted">O estilo da ilustração é fixo; aqui só a pose e o clima. O texto é limpo antes de ir para a IA.</span>
      </label>

      <label className="flex items-center gap-2 text-sm text-cream">
        <input type="checkbox" className={checkboxCls} checked={v.published} onChange={(e) => set("published", e.target.checked)} />
        Publicado (só entra na sessão com imagem e falas publicadas com áudio)
      </label>

      <FormMessage error={error} success={ok} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={buttonStyles.primary}>
          {pending ? "Salvando…" : isNew ? "Criar" : "Salvar"}
        </button>
        {!isNew &&
          (confirmDelete ? (
            <span className="inline-flex flex-wrap items-center gap-2 text-sm">
              Apagar o ato, as falas e os arquivos?
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await deleteGuidedAct(initial.id!);
                    if (!r.ok) setError(r.error);
                    else router.replace("/admin/prazer-guiado");
                  })
                }
                className={cx(buttonStyles.outline, "border-rose text-rose")}
              >
                Sim, apagar
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className={buttonStyles.ghost}>
                Não
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className={cx(buttonStyles.ghost, "text-rose")}>
              Excluir ato
            </button>
          ))}
      </div>
    </form>
  );
}
