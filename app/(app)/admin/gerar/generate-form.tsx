"use client";

import { useActionState, useState } from "react";
import { startGeneration } from "@/lib/actions/generation";
import { estimateCostUsd } from "@/lib/ai/estimate";
import { MAX_MINUTES, MIN_MINUTES, planParts } from "@/lib/ai/length";
import { wordsForMinutes } from "@/lib/story-text";
import { buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

const textareaClass = inputStyles;
const selectClass = inputStyles;
const SHORTCUTS = [5, 10, 15, 20, 30] as const;

type ModelOption = { id: string; label: string; price: string };

export function GenerateForm({
  enabled,
  ambientSeconds,
  textModels,
  defaultTextModel,
  imageModel,
  ttsModel,
  characters,
}: {
  enabled: boolean;
  ambientSeconds: number;
  textModels: ModelOption[];
  defaultTextModel: string;
  imageModel: string;
  ttsModel: string;
  characters: { id: string; name: string; kind: "individual" | "couple"; status: "draft" | "published"; stories: number }[];
}) {
  const [state, action, pending] = useActionState(startGeneration, null);
  const [castIds, setCastIds] = useState<string[]>([]);
  const [opts, setOpts] = useState({ minutes: 10, images: true, narration: true, ambient: true });
  // Campo livre: pode ficar vazio/fora da faixa enquanto a pessoa digita; a estimativa usa o valor válido mais próximo.
  const [minutesText, setMinutesText] = useState("10");
  const typed = Number(minutesText);
  const minutesValid = Number.isInteger(typed) && typed >= MIN_MINUTES && typed <= MAX_MINUTES;
  const minutes = minutesValid ? typed : opts.minutes;
  const plan = planParts(minutes);
  const cost = estimateCostUsd({ ...opts, minutes, ambientSeconds }, { image: imageModel, tts: ttsModel });
  const setMinutes = (m: number) => {
    setMinutesText(String(m));
    setOpts({ ...opts, minutes: m });
  };

  return (
    <form action={action} className="space-y-5">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Tema</span>
        <textarea
          name="theme"
          required
          minLength={10}
          maxLength={500}
          rows={2}
          placeholder="Ex.: Duas ex-namoradas se reencontram num casamento em Paraty, dez anos depois."
          className={textareaClass}
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Contexto do prompt</span>
        <textarea
          name="context"
          maxLength={4000}
          rows={6}
          placeholder={"Personagens, idades (18+), cidade, época, tom, ponto de vista, o que deve ou não acontecer, referências de estilo…"}
          className={textareaClass}
        />
        <span className="block text-xs text-muted">
          Regras fixas sempre valem: só adultos (18+), consentimento claro, nada de pessoas reais.
        </span>
      </label>

      {characters.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-cream">Elenco existente (até 4)</legend>
          <p className="text-xs text-muted">
            Personagens já cadastradas voltam na nova história com o mesmo nome, idade e aparência. A IA pode criar outras novas, que nascem como rascunho.
          </p>
          <div className="flex flex-wrap gap-2">
            {characters.map((c) => {
              const checked = castIds.includes(c.id);
              const full = !checked && castIds.length >= 4;
              return (
                <label
                  key={c.id}
                  className={cx(
                    "flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm",
                    checked ? "border-rose bg-rose/15 text-cream" : "border-line text-cream",
                    full && "cursor-not-allowed opacity-50",
                  )}
                >
                  <input
                    type="checkbox"
                    name="cast_ids"
                    value={c.id}
                    checked={checked}
                    disabled={full}
                    onChange={(e) => setCastIds(e.target.checked ? [...castIds, c.id] : castIds.filter((x) => x !== c.id))}
                    className="sr-only"
                  />
                  {c.name}
                  {c.kind === "couple" && <span className="text-xs text-muted">casal</span>}
                  {c.status === "draft" && <span className="text-xs text-amber">rascunho</span>}
                  {c.stories === 0 && <span className="text-xs text-muted">sem história</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="gen-minutes" className="text-sm font-medium text-cream">
            Duração (minutos de narração)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="gen-minutes"
              name="minutes"
              type="number"
              inputMode="numeric"
              required
              min={MIN_MINUTES}
              max={MAX_MINUTES}
              step={1}
              value={minutesText}
              onChange={(e) => {
                setMinutesText(e.target.value);
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= MIN_MINUTES && n <= MAX_MINUTES) setOpts({ ...opts, minutes: n });
              }}
              aria-describedby="gen-minutes-hint"
              className={cx(inputStyles, "w-24")}
            />
            <div className="flex gap-1.5" role="group" aria-label="Atalhos de duração">
              {SHORTCUTS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMinutes(m)}
                  aria-pressed={minutesValid && typed === m}
                  className={cx(
                    "min-h-9 rounded-full border px-3 text-sm transition",
                    minutesValid && typed === m ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <span id="gen-minutes-hint" className={cx("block text-xs", minutesValid ? "text-muted" : "text-amber")}>
            {minutesValid
              ? `~${wordsForMinutes(minutes).toLocaleString("pt-BR")} palavras${plan.parts > 1 ? `, escritas em ${plan.parts} etapas` : ""}`
              : `Entre ${MIN_MINUTES} e ${MAX_MINUTES} minutos.`}
          </span>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Intensidade</span>
          <select name="intensity" defaultValue="media" className={selectClass}>
            <option value="leve">Leve</option>
            <option value="media">Média</option>
            <option value="intensa">Intensa</option>
          </select>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Modelo de texto</span>
        <select name="text_model" defaultValue={defaultTextModel} className={selectClass}>
          {textModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} · US$ {m.price} por 1M tokens
            </option>
          ))}
        </select>
        <span className="block text-xs text-muted">
          Todos sem censura. O texto custa centavos por história em qualquer um; compare a qualidade em português gerando o mesmo tema.
        </span>
      </label>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-cream">Gerar também</legend>
        {(
          [
            ["images", "Uma imagem de cena", "inserida depois de ~40% do texto (fora da amostra grátis)"],
            ["narration", "Narração da história inteira", "vozes em português, só para quem tem acesso completo"],
            ["ambient", "Som ambiente", `${ambientSeconds}s em loop, a leitora liga e desliga`],
          ] as const
        ).map(([key, label, hint]) => (
          <label key={key} className="flex items-start gap-3 rounded-lg border border-line/60 bg-plum/60 px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              name={key}
              checked={opts[key]}
              onChange={(e) => setOpts({ ...opts, [key]: e.target.checked })}
              className="mt-0.5 size-4 accent-rose"
            />
            <span>
              <span className="text-cream">{label}</span> <span className="text-muted">· {hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm">
        <span className="text-cream">
          Custo estimado na Venice: <strong>~US$ {cost.toFixed(2)}</strong>
          <span className="text-muted"> · {minutes} min</span>
        </span>
        <span className="text-xs text-muted">Leva alguns minutos. Mantenha a página aberta.</span>
      </div>

      <FormMessage error={state?.error} />
      <button type="submit" disabled={!enabled || pending || !minutesValid} className={cx(buttonStyles.primary, "w-full sm:w-auto")}>
        <Icon name="sparkle" /> {pending ? "Preparando…" : "Gerar história"}
      </button>
    </form>
  );
}
