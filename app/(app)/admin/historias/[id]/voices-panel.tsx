"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { previewVoice, renarrateStory, saveStoryVoices, type StoryVoiceCatalog } from "@/lib/actions/voices";
import { Badge, buttonStyles, FormMessage, Icon } from "@/components/ui";
import { usd, VoicePicker, type VoiceSelection } from "@/components/voice-picker";

/** O que `estimateRenarration` devolve (modelo salvo na história). */
export type RenarrationEstimate = { estimatedCostUsd: number; words: number; model: string; modelLabel: string; refusesExplicit: boolean };

/**
 * Voz da narração: compara vozes de vários modelos (xAI, ElevenLabs, Gemini, MiniMax) com um trecho da própria história,
 * salva modelo + voz e "Renarrar história" (confirma o custo, no modelo escolhido, antes de criar a geração).
 */
export function VoicesPanel({
  storyId,
  load,
  renarration,
  samples,
  wordCount,
  hasNarration,
  otherLanguages,
}: {
  storyId: string;
  load: ({ ok: true } & StoryVoiceCatalog) | { ok: false; error: string };
  /** Estimativa no modelo SALVO (null = não carregou; a tela usa o custo do grupo). */
  renarration: RenarrationEstimate | null;
  /** Trechos da história (~250-350 caracteres) para pré-ouvir; vazio = a pessoa escreve. */
  samples: string[];
  wordCount: number;
  hasNarration: boolean;
  /** Botão "Gerar narração em outros idiomas" (vem da página, que conhece as traduções). */
  otherLanguages?: React.ReactNode;
}) {
  const router = useRouter();
  const current = load.ok ? load.current : null;
  const [selection, setSelection] = useState<VoiceSelection>({ model: current?.model ?? "", voice: current?.voice ?? "" });
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  if (!load.ok || !current) {
    return (
      <Shell>
        <FormMessage error={load.ok ? "Não foi possível carregar as vozes." : load.error} />
      </Shell>
    );
  }

  const groups = load.models;
  const labelOf = (model: string) => groups.find((g) => g.model === model)?.label ?? model;
  const savedGroup = groups.find((g) => g.model === current.model);
  const selectedGroup = groups.find((g) => g.model === selection.model);
  const selectionValid = Boolean(selectedGroup?.voices.some((v) => v.id === selection.voice));
  // O modelo do ambiente pode não ter lista de vozes (ex.: Kokoro): a pessoa ainda escolhe um dos quatro.
  const savedHasVoices = Boolean(savedGroup);
  const dirty = selectionValid && (selection.model !== current.model || selection.voice !== current.voice);
  const hasText = wordCount > 0;
  // Se a pessoa não mexeu, vale a estimativa do modelo salvo; mexeu, o custo do modelo escolhido (será salvo antes de narrar).
  const renarrateCost = dirty && selectedGroup ? selectedGroup.estimatedCostUsd : (renarration?.estimatedCostUsd ?? selectedGroup?.estimatedCostUsd ?? 0);
  const renarrateGroup = dirty ? selectedGroup : (savedGroup ?? selectedGroup);
  const refusesExplicit = dirty ? Boolean(selectedGroup?.refusesExplicit) : (renarration?.refusesExplicit ?? Boolean(savedGroup?.refusesExplicit));
  const renarrateModelLabel = dirty ? labelOf(selection.model) : (renarration?.modelLabel ?? labelOf(current.model));

  const save = async () => {
    // Ainda no modelo do ambiente e sem tê-lo escolhido: grava só a voz, o modelo continua "o padrão do ambiente".
    const keepDefault = !current.explicit && selection.model === current.model;
    return saveStoryVoices({ storyId, ...(keepDefault ? {} : { narratorTtsModel: selection.model }), narrator: selection.voice });
  };

  const onSave = () =>
    start(async () => {
      setMessage(null);
      const result = await save();
      setMessage(result.ok ? { success: `Voz salva (${labelOf(result.model)}). Para ouvir na história, renarre.` } : { error: result.error });
      if (result.ok) router.refresh();
    });

  const onUseDefault = () =>
    start(async () => {
      setMessage(null);
      const result = await saveStoryVoices({ storyId, narratorTtsModel: null });
      if (!result.ok) return setMessage({ error: result.error });
      setSelection({ model: result.model, voice: result.voice });
      setMessage({ success: `Voltou ao modelo padrão do ambiente (${labelOf(result.model)}).` });
      router.refresh();
    });

  const onRenarrate = () =>
    start(async () => {
      setMessage(null);
      if (dirty) {
        const saved = await save();
        if (!saved.ok) {
          setMessage({ error: saved.error });
          return;
        }
      }
      const result = await renarrateStory(storyId);
      if (!result.ok) {
        setMessage({ error: result.error });
        setConfirming(false);
        return;
      }
      router.push(`/admin/gerar/${result.jobId}`);
    });

  return (
    <Shell modelLabel={labelOf(current.model)} model={current.model} isDefault={!current.explicit}>
      {!savedHasVoices && (
        <p className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-cream">
          O modelo de voz atual (<code>{current.model}</code>) não oferece escolha de voz. Escolha abaixo um dos modelos com vozes (xAI, ElevenLabs, Gemini ou MiniMax) para esta história,
          ou defina <code>VENICE_TTS_MODEL=tts-xai-v1</code> no <code>.env.local</code> e reinicie o app.
        </p>
      )}
      <p className="text-xs text-muted">
        Compare vozes ouvindo um trecho da própria história; o custo ao lado de cada modelo é o de narrar a história inteira ({load.words.toLocaleString("pt-BR")} palavras).
      </p>

      <VoicePicker
        label="Voz da narradora (lê a história inteira, falas e narração)"
        groups={groups}
        value={selection}
        onChange={(next) => {
          setSelection(next);
          setMessage(null);
        }}
        groupCostNote="para narrar esta história"
        samples={samples}
        sampleMaxChars={load.sampleMaxChars}
        preview={(a) => previewVoice(a.voice, a.text || undefined, undefined, a.model)}
        explicitNote="Se a história tem cena de sexo, a narração falha neste modelo. Use o xAI (ou o MiniMax) para ela; os demais servem a histórias sem cena explícita."
        suggested={!current.explicit && !dirty}
      />

      <p className="flex items-start gap-2 text-xs text-muted">
        <Icon name="headphones" className="mt-0.5 size-4 shrink-0" />
        Modelo e voz valem só para esta história. Narrações já prontas só mudam quando forem renarradas.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onSave} disabled={pending || !dirty} className={buttonStyles.outline}>
          {pending && !confirming ? "Salvando…" : "Salvar voz"}
        </button>
        {current.explicit && (
          <button type="button" onClick={onUseDefault} disabled={pending} className={buttonStyles.ghost}>
            Usar o padrão do ambiente ({labelOf(load.defaultModel)})
          </button>
        )}
      </div>

      <div className="space-y-3 border-t border-line/50 pt-4">
        <div>
          <p className="text-sm font-medium text-cream">{hasNarration ? "Renarrar história" : "Narrar história"}</p>
          <p className="text-xs text-muted">
            Narra o texto inteiro com {dirty ? "a voz escolhida acima (ela é salva antes)" : "a voz salva"}
            {renarrateGroup ? ` no ${renarrateGroup.label}` : ""}.
            {hasNarration ? " A narração atual continua no ar até a nova ficar pronta." : ""}
          </p>
        </div>
        {!confirming ? (
          <button type="button" onClick={() => setConfirming(true)} disabled={pending || !hasText} className={buttonStyles.primary}>
            <Icon name="mic" /> {hasNarration ? "Renarrar história" : "Narrar história"}
          </button>
        ) : (
          <div role="alertdialog" aria-labelledby="renarrate-title" className="space-y-3 rounded-lg border border-amber/40 bg-amber/10 p-4 text-sm">
            <p id="renarrate-title" className="text-cream">
              Custo estimado: <strong>~{usd(renarrateCost)}</strong> no {renarrateModelLabel} ({wordCount.toLocaleString("pt-BR")} palavras).
              {dirty ? " A voz alterada será salva antes." : ""} Continuar?
            </p>
            {refusesExplicit && (
              <p className="text-cream">
                <strong>Atenção:</strong> {renarrateModelLabel} não narra cenas de sexo explícito; em história média ou intensa a narração vai falhar. Troque para o xAI se for o caso.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onRenarrate} disabled={pending} className={buttonStyles.primary}>
                {pending ? "Iniciando…" : "Confirmar e narrar"}
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={buttonStyles.ghost}>
                Cancelar
              </button>
            </div>
          </div>
        )}
        {!hasText && <p className="text-xs text-amber">Salve o texto antes de narrar.</p>}
      </div>

      <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>
      {otherLanguages && <div className="border-t border-line/50 pt-4">{otherLanguages}</div>}
    </Shell>
  );
}

function Shell({ children, model, modelLabel, isDefault }: { children: React.ReactNode; model?: string; modelLabel?: string; isDefault?: boolean }) {
  return (
    <section id="vozes" aria-labelledby="voices-title" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="voices-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="headphones" className="size-6 text-rose" /> Voz da narração
        </h2>
        {model && (
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
            modelo salvo: <strong className="text-cream">{modelLabel}</strong>
            {modelLabel !== model && <code className="hidden sm:inline">{model}</code>}
            <Badge tone={isDefault ? "muted" : "rose"}>{isDefault ? "padrão do ambiente" : "escolhido nesta história"}</Badge>
          </span>
        )}
      </div>
      {children}
    </section>
  );
}
