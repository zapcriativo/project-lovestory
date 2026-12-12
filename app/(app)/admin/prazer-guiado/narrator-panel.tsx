"use client";
/* eslint-disable @next/next/no-img-element -- avatares de /media e prévias em data URL. */

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  type getGuidedVoiceCatalog,
  estimateGuidedNarration,
  estimateGuidedNarratorAvatar,
  generateGuidedNarratorAvatars,
  narrateGuidedLines,
  previewGuidedNarratorVoice,
  saveGuidedNarrator,
  saveGuidedNarratorAvatar,
  uploadGuidedNarratorAvatar,
} from "@/lib/actions/admin-guided";
import { Badge, buttonStyles, FormMessage, inputStyles } from "@/components/ui";
import { VoicePicker, type PickerGroup } from "@/components/voice-picker";
import { checkboxCls, CostAction, labelCls, Panel, usd, type RunResult } from "./admin-parts";

export type NarratorItem = {
  id?: string;
  name: string;
  description: string;
  visual: string;
  voice: string;
  tts_model: string;
  speed: number;
  avatarUrl: string | null;
  avatar_alt: string | null;
  published: boolean;
  is_default: boolean;
};

export const EMPTY_NARRATOR: NarratorItem = {
  name: "",
  description: "",
  visual: "",
  voice: "ara",
  tts_model: "tts-xai-v1",
  speed: 0.9,
  avatarUrl: null,
  avatar_alt: null,
  published: true,
  is_default: false,
};

export type GuidedCatalog = Awaited<ReturnType<typeof getGuidedVoiceCatalog>>;

/** Frases de teste (nível 1, sem termo cru): a pessoa pode editar ou colar uma fala real do catálogo. */
const SAMPLE_LINES = [
  "Oi, vocês dois. [breath] Cheguem mais perto… [pause] Eu quero ver tudo de pertinho.",
  "Agora, sem pressa. Respirem fundo juntos e deixem as mãos descobrirem o caminho. [pause] Isso, assim mesmo.",
  "Muito bem. Devagar… [breath] Sintam o ritmo um do outro, e só continuem se estiver gostoso para os dois.",
];

function NarratorCard({ item, catalog }: { item: NarratorItem; catalog: GuidedCatalog }) {
  const router = useRouter();
  const isNew = !item.id;
  const [v, setV] = useState(item);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [variants, setVariants] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof NarratorItem>(k: K, val: NarratorItem[K]) => setV((c) => ({ ...c, [k]: val }));
  const lines = catalog.ok ? catalog.lines : 0;
  const groups: PickerGroup[] = catalog.ok
    ? catalog.models.map((g) => ({
        ...g,
        costText:
          lines > 0
            ? `~${usd(g.estimatedCostUsd)} para narrar as ${lines.toLocaleString("pt-BR")} falas atuais`
            : `${usd(g.per1000CharsUsd)} a cada 1.000 caracteres`,
      }))
    : [];
  const selectedGroup = catalog.ok ? catalog.models.find((g) => g.model === v.tts_model) : undefined;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOk(null);
    start(async () => {
      const r = await saveGuidedNarrator({
        id: item.id,
        name: v.name,
        description: v.description,
        visual: v.visual,
        voice: v.voice,
        ttsModel: v.tts_model,
        speed: v.speed,
        avatarAlt: v.avatar_alt,
        published: v.published,
        isDefault: v.is_default,
      });
      if (!r.ok) return setError(r.error);
      setOk(item.voice !== v.voice || item.tts_model !== v.tts_model ? "Salvo. As falas já narradas continuam com a voz antiga até você renarrar." : "Salvo.");
      if (isNew) setV(EMPTY_NARRATOR);
      router.refresh();
    });
  };

  return (
    <Panel title={isNew ? "Nova narradora" : v.name} description={!isNew ? (v.is_default ? "Narradora padrão: é a voz de todas as falas gravadas." : undefined) : "Cadastre outra narradora para a leitora escolher."}>
      <form onSubmit={save} className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {!isNew && (v.is_default ? <Badge tone="rose">Padrão</Badge> : null)}
          {!isNew && (v.published ? <Badge>Publicada</Badge> : <Badge tone="amber">Oculta</Badge>)}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block space-y-1">
            <span className={labelCls}>Nome</span>
            <input value={v.name} onChange={(e) => set("name", e.target.value)} required maxLength={60} className={inputStyles} />
          </label>
          <label className="block space-y-1">
            <span className={labelCls}>Texto alternativo do avatar</span>
            <input value={v.avatar_alt ?? ""} onChange={(e) => set("avatar_alt", e.target.value)} maxLength={200} className={inputStyles} />
          </label>
        </div>
        <label className="block space-y-1">
          <span className={labelCls}>Descrição (a leitora vê ao escolher)</span>
          <textarea value={v.description} onChange={(e) => set("description", e.target.value)} rows={2} maxLength={1000} className={inputStyles} />
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>Aparência (usada para gerar o avatar; em inglês funciona melhor)</span>
          <textarea value={v.visual} onChange={(e) => set("visual", e.target.value)} rows={2} maxLength={1000} className={inputStyles} />
        </label>

        <div className="space-y-4">
          {catalog.ok ? (
            <VoicePicker
              label="Modelo e voz da narradora"
              groups={groups}
              value={{ model: v.tts_model, voice: v.voice }}
              onChange={(next) => setV((c) => ({ ...c, tts_model: next.model, voice: next.voice }))}
              groupCostNote="para narrar as falas atuais"
              samples={SAMPLE_LINES}
              sampleMaxChars={catalog.sampleMaxChars}
              preview={async (a) => {
                const r = await previewGuidedNarratorVoice({ voice: a.voice, speed: v.speed, ttsModel: a.model, text: a.text || undefined });
                return r.ok ? { ok: true, audio: r.audio, costUsd: r.costUsd, characters: r.characters } : { ok: false, error: r.error };
              }}
              explicitNote="As falas do nível 2 (explícito) são recusadas por este modelo: ElevenLabs e Gemini praticamente não servem para o Prazer Guiado. Use o xAI ou o MiniMax."
              strongExplicit
            />
          ) : (
            <FormMessage error={catalog.error} />
          )}
          {selectedGroup && (
            <p className="text-xs text-muted">
              Escala de custo no {selectedGroup.label}: {usd(selectedGroup.per1000CharsUsd)} a cada 1.000 caracteres
              {lines > 0 ? `; a referência soma as ${lines.toLocaleString("pt-BR")} falas de texto do catálogo (é o que "Renarrar" faria com a voz nova).` : "; ainda não há falas no catálogo."}
            </p>
          )}
          <label className="block max-w-sm space-y-1">
            <span className={labelCls}>Velocidade: {v.speed.toFixed(2)}×</span>
            <input type="range" min={0.7} max={1.5} step={0.05} value={v.speed} onChange={(e) => set("speed", Number(e.target.value))} className="w-full accent-rose" />
          </label>
        </div>

        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm text-cream">
            <input type="checkbox" className={checkboxCls} checked={v.published} onChange={(e) => set("published", e.target.checked)} />
            Visível para as leitoras
          </label>
          <label className="flex items-center gap-2 text-sm text-cream">
            <input type="checkbox" className={checkboxCls} checked={v.is_default} onChange={(e) => set("is_default", e.target.checked)} />
            Narradora padrão (voz das falas gravadas)
          </label>
        </div>
        <FormMessage error={error} success={ok} />
        <button type="submit" disabled={pending} className={buttonStyles.primary}>
          {pending ? "Salvando…" : isNew ? "Criar narradora" : "Salvar"}
        </button>
      </form>

      {!isNew && item.id && (
        <div className="space-y-4 border-t border-line/50 pt-4">
          <h3 className="font-serif text-xl text-cream">Avatar</h3>
          <div className="flex flex-wrap items-start gap-5">
            <div className="size-32 overflow-hidden rounded-full bg-wine ring-1 ring-line">
              {item.avatarUrl ? <img src={item.avatarUrl} alt={item.avatar_alt ?? `Avatar de ${item.name}`} className="size-full object-cover" /> : <p className="flex size-full items-center justify-center text-xs text-muted">Sem avatar</p>}
            </div>
            <div className="space-y-3">
              <CostAction
                label="Gerar avatar (2 variantes)"
                disabled={!item.visual.trim()}
                hint={!item.visual.trim() ? "Preencha e salve a aparência antes." : "Nada é gravado até você escolher."}
                estimate={async () => {
                  const e = await estimateGuidedNarratorAvatar();
                  return e.ok ? { ok: true, costUsd: e.costUsd } : e;
                }}
                run={async () => {
                  const r = await generateGuidedNarratorAvatars(item.id!);
                  if (!r.ok) return r;
                  setVariants(r.images);
                  return { ok: true, message: `Variantes prontas (${usd(r.costUsd)}). Escolha uma.` };
                }}
              />
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const file = fileRef.current?.files?.[0];
                  if (!file) return setError("Escolha uma imagem.");
                  const fd = new FormData();
                  fd.set("narratorId", item.id!);
                  fd.set("file", file);
                  setError(null);
                  start(async () => {
                    const r = await uploadGuidedNarratorAvatar(fd);
                    if (!r.ok) return setError(r.error);
                    setOk("Avatar enviado.");
                    router.refresh();
                  });
                }}
              >
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Enviar avatar" className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-wine file:px-3 file:py-2 file:text-cream" />
                <button type="submit" disabled={pending} className={buttonStyles.outline}>
                  Enviar avatar
                </button>
              </form>
            </div>
          </div>
          {variants.length > 0 && (
            <div className="grid max-w-md grid-cols-2 gap-3">
              {variants.map((src, i) => (
                <div key={i} className="space-y-2">
                  <img src={src} alt={`Variante ${i + 1}`} className="aspect-square w-full rounded-xl object-cover ring-1 ring-line" />
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const r = await saveGuidedNarratorAvatar(item.id!, src);
                        if (!r.ok) return setError(r.error);
                        setVariants([]);
                        setOk("Avatar salvo.");
                        router.refresh();
                      })
                    }
                    className={buttonStyles.primary + " w-full"}
                  >
                    Usar este
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/** Renarrar o que ficou com a voz antiga (depois de trocar a voz/velocidade da narradora). */
export function RenarratePanel({ stale }: { stale: number }) {
  const router = useRouter();
  return (
    <Panel title="Falas com voz antiga" description="Trocar a voz da narradora não renarra nada sozinho: as falas já gravadas ficam como estavam até você renarrar.">
      <p className="text-sm text-cream">{stale === 0 ? "Nenhuma fala com voz antiga." : `${stale} fala(s) com voz antiga.`}</p>
      <CostAction
        label="Renarrar falas de voz antiga"
        disabled={stale === 0}
        estimate={async () => {
          const e = await estimateGuidedNarration({ scope: "all", includeStale: true });
          if (!e.ok) return e;
          return e.lines === 0 ? { ok: false, error: "Nada para renarrar." } : { ok: true, costUsd: e.costUsd, detail: `${e.lines} fala(s), incluindo as sem áudio.` };
        }}
        run={async (progress): Promise<RunResult> => {
          let done = 0;
          let cost = 0;
          for (let g = 0; g < 400; g++) {
            progress(`Narrando… ${done} prontas`);
            const r = await narrateGuidedLines({ scope: "all", limit: 6, includeStale: true });
            if (!r.ok) return { ok: false, error: `${r.error} (${done} já narradas, ${usd(cost)})` };
            done += r.done;
            cost += r.costUsd;
            if (r.remaining <= 0 || r.done === 0) break;
          }
          return { ok: true, message: `${done} fala(s) narradas (${usd(cost)}).` };
        }}
        onDone={() => router.refresh()}
      />
    </Panel>
  );
}

export function NarratorsPanel({ items, stale, catalog }: { items: NarratorItem[]; stale: number; catalog: GuidedCatalog }) {
  return (
    <div className="space-y-6">
      <RenarratePanel stale={stale} />
      {items.map((n) => (
        <NarratorCard key={n.id} item={n} catalog={catalog} />
      ))}
      <NarratorCard item={EMPTY_NARRATOR} catalog={catalog} />
    </div>
  );
}
