"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Badge, buttonStyles, cx, Icon, inputStyles } from "@/components/ui";

// Seletor de voz comparável (admin): vozes de vários modelos de TTS agrupadas por modelo, com custo por grupo, aviso de
// recusa de texto explícito e pré-ouvir com um trecho de texto editável. Usado na história e na narradora do Prazer Guiado.

export type PickerVoice = { id: string; label: string };

export type PickerGroup = {
  model: string;
  /** Nome curto: xAI, ElevenLabs, Gemini, MiniMax. */
  label: string;
  /** US$ por 1M de caracteres. */
  pricePerMillionUsd: number;
  /** Custo estimado da referência da tela (a história inteira, ou as falas do catálogo). */
  estimatedCostUsd: number;
  /** Texto do custo no rótulo do grupo (substitui "US$ X <nota>"), ex.: quando não há referência para somar. */
  costText?: string;
  refusesExplicit: boolean;
  voices: PickerVoice[];
};

export type VoiceSelection = { model: string; voice: string };

export type PreviewResult = { ok: true; audio: string; costUsd: number; characters: number } | { ok: false; error: string };

export function usd(value: number) {
  return `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 })}`;
}

const SEP = "\u0001";
const encode = (s: VoiceSelection) => `${s.model}${SEP}${s.voice}`;

/** Nome curto da voz ("Iris — feminina, aguda" vira "Iris"). */
export function shortVoiceName(label: string) {
  return label.split(" — ")[0] ?? label;
}

/** Só um áudio de amostra por vez na tela (vários seletores podem coexistir, como nas narradoras). */
let activeAudio: HTMLAudioElement | null = null;
function stopActive() {
  activeAudio?.pause();
  activeAudio = null;
}

/** A mensagem do servidor é um aviso (recusa de texto sexual, limite de 1 s) e não uma falha genérica? */
function isWarning(message: string) {
  return /recusou|não narra|aguarde/i.test(message);
}

export function VoicePicker({
  label,
  groups,
  value,
  onChange,
  groupCostNote,
  samples,
  sampleMaxChars,
  preview,
  explicitNote,
  strongExplicit = false,
  suggested = false,
  disabled = false,
}: {
  label: string;
  groups: PickerGroup[];
  value: VoiceSelection;
  onChange: (next: VoiceSelection) => void;
  /** Complemento do custo no rótulo do grupo, ex.: "para narrar esta história". */
  groupCostNote: string;
  /** Trechos prontos (o botão "Outro trecho" passa de um ao outro). Vazio = a pessoa escreve. */
  samples: string[];
  sampleMaxChars: number;
  preview: (args: { model: string; voice: string; text: string }) => Promise<PreviewResult>;
  explicitNote: string;
  /** Aviso mais forte (Prazer Guiado: as falas do nível 2 são explícitas). */
  strongExplicit?: boolean;
  suggested?: boolean;
  disabled?: boolean;
}) {
  const uid = useId();
  const selectId = `${uid}-voice`;
  const textId = `${uid}-text`;
  const [sampleIndex, setSampleIndex] = useState(0);
  const [text, setText] = useState(samples[0] ?? "");
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; warning: boolean } | null>(null);
  const [last, setLast] = useState<{ characters: number; costUsd: number; label: string } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(
    () => () => {
      if (audioRef.current && audioRef.current === activeAudio) stopActive();
      audioRef.current?.pause();
    },
    [],
  );

  const group = groups.find((g) => g.model === value.model);
  const voice = group?.voices.find((v) => v.id === value.voice);
  const known = Boolean(group && voice);
  const voiceName = voice ? shortVoiceName(voice.label) : "";
  const estimatedSample = group ? (text.length / 1_000_000) * group.pricePerMillionUsd : 0;

  const stop = () => {
    audioRef.current?.pause();
    if (audioRef.current === activeAudio) activeAudio = null;
    setPlaying(false);
  };

  const change = (raw: string) => {
    const [model, id] = raw.split(SEP);
    stop();
    setFeedback(null);
    setLast(null);
    onChange({ model, voice: id });
  };

  const otherSample = () => {
    const next = (sampleIndex + 1) % samples.length;
    setSampleIndex(next);
    setText(samples[next]);
    setFeedback(null);
    setLast(null);
  };

  const play = async () => {
    if (!known || !group || !voice) return;
    if (playing) return stop();
    stopActive();
    setPlaying(false);
    setFeedback(null);
    setLoading(true);
    try {
      const result = await preview({ model: group.model, voice: voice.id, text: text.trim() });
      if (!result.ok) {
        setFeedback({ message: result.error, warning: isWarning(result.error) });
        return;
      }
      setLast({ characters: result.characters, costUsd: result.costUsd, label: `${voiceName} (${group.label})` });
      const audio = new Audio(result.audio);
      audioRef.current = audio;
      activeAudio = audio;
      audio.onended = () => {
        setPlaying(false);
        if (activeAudio === audio) activeAudio = null;
      };
      setPlaying(true);
      await audio.play().catch((err: unknown) => {
        setPlaying(false);
        const blocked = err instanceof DOMException && err.name === "NotAllowedError";
        setFeedback({ message: blocked ? "O navegador bloqueou o áudio. Toque de novo." : "A amostra chegou, mas não deu para tocar este áudio.", warning: false });
      });
    } catch {
      setFeedback({ message: "Não foi possível gerar a amostra agora.", warning: false });
    } finally {
      setLoading(false);
    }
  };

  const buttonName = known ? `${playing ? "Parar" : "Ouvir"} ${voiceName} no ${group?.label}` : "Escolha uma voz para ouvir";

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={selectId} className="text-sm font-medium text-cream">
            {label}
          </label>
          {suggested && <Badge>Sugerida</Badge>}
          {group?.refusesExplicit && <Badge tone="amber">Não narra sexo explícito</Badge>}
        </div>
        <select id={selectId} value={known ? encode(value) : ""} onChange={(e) => change(e.target.value)} disabled={disabled} className={cx(inputStyles, "min-w-0")}>
          {!known && (
            <option value="" disabled>
              Escolha uma voz…
            </option>
          )}
          {groups.map((g) => (
            <optgroup key={g.model} label={`${g.label} — ${g.costText ?? `${usd(g.estimatedCostUsd)} ${groupCostNote}`}${g.refusesExplicit ? " · não narra sexo explícito" : ""}`}>
              {g.voices.map((v) => (
                <option key={v.id} value={encode({ model: g.model, voice: v.id })}>
                  {v.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <ul className="grid gap-1.5 text-xs sm:grid-cols-2" aria-label="Custo por modelo">
        {groups.map((g) => (
          <li
            key={g.model}
            className={cx(
              "flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-lg border px-2.5 py-1.5",
              g.model === value.model ? "border-rose/60 bg-rose/10 text-cream" : "border-line/50 text-muted",
            )}
          >
            <span className="font-medium text-cream">{g.label}</span>
            <span>
              {g.costText ?? usd(g.estimatedCostUsd)}
              {g.refusesExplicit && <span className="text-amber"> · recusa sexo explícito</span>}
            </span>
          </li>
        ))}
      </ul>

      {group?.refusesExplicit && (
        <p className={cx("rounded-lg border px-3 py-2 text-sm", strongExplicit ? "border-rose/50 bg-rose/10 text-cream" : "border-amber/40 bg-amber/10 text-cream")}>
          <strong>{group.label} não narra cenas de sexo explícito.</strong> {explicitNote}
        </p>
      )}

      <div className="space-y-1.5">
        <label htmlFor={textId} className="text-sm font-medium text-cream">
          Trecho que será falado
        </label>
        <textarea
          id={textId}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setLast(null);
          }}
          rows={4}
          maxLength={sampleMaxChars}
          placeholder="Cole ou escreva um trecho. Vazio usa a frase padrão do idioma."
          className={inputStyles}
        />
        <p className="text-xs text-muted">
          {text.length}/{sampleMaxChars} caracteres
          {group ? ` · amostra de ~${usd(estimatedSample)} no ${group.label}` : ""}
          {samples.length === 0 ? " · a história não tem um trecho disponível, escreva o seu." : ""}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={play}
          disabled={!known || disabled || (loading && !playing)}
          aria-label={buttonName}
          aria-busy={loading}
          className={cx(buttonStyles.outline, "min-h-11 focus-visible:ring-2 focus-visible:ring-rose/60", playing && "bg-rose/15")}
        >
          {loading ? (
            <>
              <span className="size-4 animate-spin rounded-full border-2 border-cream/30 border-t-cream" aria-hidden />
              <span aria-hidden>…</span>
            </>
          ) : (
            <>
              <Icon name={playing ? "pause" : "play"} className="size-4" /> {playing ? "Parar" : "Ouvir amostra"}
            </>
          )}
        </button>
        {samples.length > 1 && (
          <button type="button" onClick={otherSample} disabled={loading || disabled} className={cx(buttonStyles.ghost, "min-h-11 focus-visible:ring-2 focus-visible:ring-rose/60")}>
            <Icon name="refresh" className="size-4" /> Outro trecho
          </button>
        )}
      </div>

      <div aria-live="polite" className="space-y-1.5">
        {last && (
          <p className="text-xs text-muted">
            Amostra de {last.label}: {last.characters} caracteres enviados · custou {usd(last.costUsd)}.
          </p>
        )}
        {feedback && (
          <p role={feedback.warning ? "status" : "alert"} className={cx("rounded-lg border px-3 py-2 text-sm", feedback.warning ? "border-amber/40 bg-amber/10 text-cream" : "border-rose/40 bg-rose/10 text-rose")}>
            {feedback.message}
          </p>
        )}
      </div>
    </div>
  );
}
