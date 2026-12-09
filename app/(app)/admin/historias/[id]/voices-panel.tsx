"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { previewVoice, renarrateStory, saveStoryVoices } from "@/lib/actions/voices";
import type { StoryVoices } from "@/lib/ai/voice-cast";
import type { VoiceOption } from "@/lib/ai/voices";
import { Badge, buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

const genderGroups = [
  ["f", "Femininas"],
  ["m", "Masculinas"],
  ["neutral", "Neutras"],
] as const;

const genderLabel = { f: "feminina", m: "masculina" } as const;

function usd(value: number) {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 });
}

/**
 * Vozes da narração: narrador (desta história) e personagens (valem para todas as histórias delas),
 * com pré-escuta, salvar e "Renarrar história" (confirma o custo antes de criar a geração).
 */
export function VoicesPanel({
  storyId,
  load,
  estimatedCostUsd,
  wordCount,
  hasNarration,
  otherLanguages,
}: {
  storyId: string;
  load: { ok: true; voices: StoryVoices | null; multiVoice: boolean; model: string; options: VoiceOption[] } | { ok: false; error: string };
  estimatedCostUsd: number;
  wordCount: number;
  hasNarration: boolean;
  /** Botão "Gerar narração em outros idiomas" (vem da página, que conhece as traduções). */
  otherLanguages?: React.ReactNode;
}) {
  const router = useRouter();
  const voices = load.ok ? load.voices : null;
  const initial = {
    narrator: voices?.narrator ?? "",
    members: Object.fromEntries((voices?.members ?? []).map((m) => [m.id, m.voice])) as Record<string, string>,
  };
  const [narrator, setNarrator] = useState(initial.narrator);
  const [members, setMembers] = useState(initial.members);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  /** Amostra tocando agora / sendo gerada. */
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => audioRef.current?.pause(), []);

  if (!load.ok) {
    return (
      <Shell>
        <FormMessage error={load.error} />
      </Shell>
    );
  }

  const options = load.options;
  const changedMembers = Object.fromEntries(Object.entries(members).filter(([id, v]) => v !== initial.members[id]));
  const narratorChanged = narrator !== initial.narrator;
  const dirty = narratorChanged || Object.keys(changedMembers).length > 0;
  const hasText = wordCount > 0;

  const save = async () => {
    const result = await saveStoryVoices({
      storyId,
      narrator: narratorChanged ? narrator : undefined,
      characters: changedMembers,
    });
    return result;
  };

  const onSave = () =>
    start(async () => {
      setMessage(null);
      setPreviewError(null);
      const result = await save();
      setMessage(result.ok ? { success: "Vozes salvas. Para ouvir na história, renarre." } : { error: result.error });
      if (result.ok) router.refresh();
    });

  const onRenarrate = () =>
    start(async () => {
      setMessage(null);
      setPreviewError(null);
      if (dirty && load.multiVoice) {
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

  const preview = (key: string, voice: string, name: string) => {
    if (!voice) return;
    // Clicar de novo no que está tocando = parar.
    if (previewing === key) {
      audioRef.current?.pause();
      setPreviewing(null);
      return;
    }
    setPreviewError(null);
    audioRef.current?.pause();
    setPreviewing(null);
    setLoadingKey(key);
    previewVoice(voice, `Oi, eu sou ${name}. Ela me olhou devagar, sem pressa nenhuma. — Fica mais um pouco — pediu, baixinho.`)
      .then((result) => {
        if (!result.ok) {
          setPreviewError(result.error);
          return;
        }
        const audio = new Audio(result.audio);
        audioRef.current = audio;
        audio.onended = () => setPreviewing((p) => (p === key ? null : p));
        setPreviewing(key);
        audio.play().catch((err: unknown) => {
          const blocked = err instanceof DOMException && err.name === "NotAllowedError";
          setPreviewError(blocked ? "O navegador bloqueou o áudio. Toque de novo." : "A amostra chegou, mas não deu para tocar este áudio.");
          setPreviewing(null);
        });
      })
      .catch(() => setPreviewError("Não foi possível gerar a amostra agora."))
      .finally(() => setLoadingKey(null));
  };

  const row = (key: string, label: React.ReactNode, sub: string, value: string, onChange: (v: string) => void, previewName: string, suggested?: boolean) => (
    <li key={key} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_auto] sm:items-center sm:gap-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-cream">
          {label}
          {suggested && <Badge>Sugerida</Badge>}
        </p>
        <p className="text-xs text-muted">{sub}</p>
      </div>
      <select aria-label={`Voz de ${previewName}`} value={value} onChange={(e) => onChange(e.target.value)} className={inputStyles}>
        {genderGroups.map(([g, groupLabel]) => {
          const list = options.filter((o) => o.gender === g);
          if (!list.length) return null;
          return (
            <optgroup key={g} label={groupLabel}>
              {list.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      <button
        type="button"
        onClick={() => preview(key, value, previewName)}
        disabled={!value || loadingKey !== null}
        aria-label={previewing === key ? `Parar amostra da voz de ${previewName}` : `Ouvir amostra da voz de ${previewName}`}
        aria-busy={loadingKey === key}
        title="Ouvir amostra"
        className={cx(buttonStyles.icon, "justify-self-start", previewing === key && "bg-rose/15")}
      >
        {loadingKey === key ? (
          <span className="size-4 animate-spin rounded-full border-2 border-cream/30 border-t-cream" aria-hidden />
        ) : (
          <Icon name={previewing === key ? "pause" : "play"} className="size-4" />
        )}
      </button>
    </li>
  );

  return (
    <Shell model={load.model}>
      {!load.multiVoice ? (
        <p className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-cream">
          O modelo de voz atual (<code>{load.model}</code>) narra tudo com uma voz só. Para ter uma voz por personagem, defina{" "}
          <code>VENICE_TTS_MODEL=tts-xai-v1</code> no <code>.env.local</code> e reinicie o app.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-line/50">
            {row("narrator", "Narrador", "Desta história", narrator, setNarrator, "narrador", voices?.narratorSuggested && !narratorChanged)}
            {(voices?.members ?? []).map((m) =>
              row(
                m.id,
                m.name,
                [`${m.age} anos`, m.gender ? genderLabel[m.gender] : null].filter(Boolean).join(" · "),
                members[m.id] ?? m.voice,
                (v) => setMembers((prev) => ({ ...prev, [m.id]: v })),
                m.name,
                m.suggested && !(m.id in changedMembers),
              ),
            )}
          </ul>
          {(voices?.members ?? []).length === 0 && (
            <p className="text-sm text-muted">Nenhuma personagem individual no elenco: só o narrador fala. Ligue personagens no formulário acima.</p>
          )}
          <p className="flex items-start gap-2 text-xs text-muted">
            <Icon name="users" className="mt-0.5 size-4 shrink-0" />
            Trocar a voz de uma personagem vale para todas as histórias dela. Narrações já prontas só mudam quando forem renarradas.
          </p>
          {previewError && (
            <p role="alert" className="text-sm text-rose">
              {previewError}
            </p>
          )}
          <button type="button" onClick={onSave} disabled={pending || !dirty} className={buttonStyles.outline}>
            {pending && !confirming ? "Salvando…" : "Salvar vozes"}
          </button>
        </>
      )}

      <div className="space-y-3 border-t border-line/50 pt-4">
        <div>
          <p className="text-sm font-medium text-cream">{hasNarration ? "Renarrar história" : "Narrar história"}</p>
          <p className="text-xs text-muted">
            Narra o texto inteiro {load.multiVoice ? "com as vozes salvas" : "com a voz do modelo"}.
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
              Custo estimado: <strong>~US$ {usd(estimatedCostUsd)}</strong> na Venice ({wordCount.toLocaleString("pt-BR")} palavras).
              {dirty && load.multiVoice ? " As vozes alteradas serão salvas antes." : ""} Continuar?
            </p>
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

function Shell({ children, model }: { children: React.ReactNode; model?: string }) {
  return (
    <section id="vozes" aria-labelledby="voices-title" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="voices-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="headphones" className="size-6 text-rose" /> Vozes da narração
        </h2>
        {model && (
          <span className="text-xs text-muted">
            modelo <code>{model}</code>
          </span>
        )}
      </div>
      {children}
    </section>
  );
}
