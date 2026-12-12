"use client";

import { useActionState, useEffect, useState } from "react";
import { startGeneration } from "@/lib/actions/generation";
import { AMBIENT_MAX_SEGMENTS, estimateCostUsd, hasIntimateMedia, intimateImageCount, translationCostLines } from "@/lib/ai/estimate";
import { ACT_OPTIONS, DEFAULT_ACTS_COUNT, defaultActs, isTrioAct, TRIO_ACT_OPTIONS } from "@/lib/ai/acts";
import { listenImagesNeeded } from "@/lib/ai/listen";
import { maxMinutesFor, MIN_MINUTES, planParts, sceneImageFraction } from "@/lib/ai/length";
import { wordsForMinutes } from "@/lib/story-text";
import { buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";
import { AUDIENCE_MIN_AGES, DEFAULT_ERA, ERA_HINT_PT, ERA_ORDER } from "@/lib/eras";
import { COVER_STYLE_CHOICES, COVER_STYLE_LABELS_PT, DEFAULT_COVER_STYLE_CHOICE } from "@/lib/ai/cover-style";
import { ETHNICITY_GROUPS } from "@/lib/ai/ethnicity";
import { ActsPicker } from "./acts-picker";

const textareaClass = inputStyles;
const selectClass = inputStyles;
const SHORTCUTS = [5, 10, 15, 20, 30] as const;
const ACT_LABELS = new Map([...ACT_OPTIONS, ...TRIO_ACT_OPTIONS].map((o) => [o.id, o.label]));

type ModelOption = { id: string; label: string; price: string };

export function GenerateForm({
  enabled,
  ambientSeconds,
  textModels,
  defaultTextModel,
  imageModel,
  intimateImageModel,
  intimateEditModel,
  sceneImageModel,
  ttsModel,
  characters,
  categories,
  tags,
  languages,
}: {
  enabled: boolean;
  ambientSeconds: number;
  textModels: ModelOption[];
  defaultTextModel: string;
  imageModel: string;
  /** Modelo da imagem íntima do casal (todas as intensidades). */
  intimateImageModel: string;
  /** Modelo da imagem íntima a partir dos avatares (o que a estimativa conta). */
  intimateEditModel: string;
  /** Modelo das imagens de cena (cena principal e modo ouvir não íntimas). */
  sceneImageModel: string;
  ttsModel: string;
  characters: { id: string; name: string; kind: "individual" | "couple"; status: "draft" | "published"; stories: number; avatarUrl: string | null }[];
  /** Categorias (temas) existentes, com o briefing base (Tema/Contexto) de cada uma. */
  categories: { id: string; name: string; published: boolean; briefTheme: string; briefContext: string }[];
  /** Tags de representação e estilo existentes (a intensidade tem campo próprio). */
  tags: { slug: string; name: string; kind: "representation" | "style" }[];
  /** Idiomas ATIVOS do site (Configurações), na ordem do admin. */
  languages: { code: string; name: string; nativeName: string }[];
}) {
  const [state, action, pending] = useActionState(startGeneration, null);
  // Tema, contexto e modelo de texto são controlados: o React 19 reseta o <form> depois da action, e um erro do servidor
  // não pode apagar o que a pessoa digitou.
  const [theme, setTheme] = useState("");
  const [context, setContext] = useState("");
  const [artDirection, setArtDirection] = useState("");
  const [textModel, setTextModel] = useState(defaultTextModel);
  const [castIds, setCastIds] = useState<string[]>([]);
  // Etnia/fisionomia e cabelo das personagens NOVAS (mesmo campo `ethnicities`); o estado sobrevive a erros do servidor e ao
  // elenco existente (que faz o servidor ignorar as escolhas).
  const [ethnicities, setEthnicities] = useState<string[]>([]);
  const hasCast = castIds.length > 0;
  // Formato e ponto de vista: o conto anônimo é sempre em 1ª pessoa (o servidor também força); a escolha de PV é mantida
  // para quando a pessoa voltar para "História".
  const [format, setFormat] = useState<"story" | "anonymous">("story");
  const [pov, setPov] = useState<"third" | "first">("third");
  const [narratorChoice, setNarratorChoice] = useState("");
  const [tagSlugs, setTagSlugs] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  // Qual categoria marcada fornece o briefing; sem escolha (ou se a escolhida foi desmarcada), vale a primeira marcada.
  const [briefId, setBriefId] = useState<string | null>(null);
  const briefCategory = categories.find((c) => c.id === (briefId && categoryIds.includes(briefId) ? briefId : categoryIds[0]));
  const hasBrief = Boolean(briefCategory && (briefCategory.briefTheme || briefCategory.briefContext));
  const anonymous = format === "anonymous";
  const effectivePov = anonymous ? "first" : pov;
  const narratorOptions = characters.filter((c) => c.kind === "individual" && castIds.includes(c.id));
  // Quem narra só vale se continua no elenco; senão volta para "A IA escolhe".
  const narratorId = narratorOptions.some((c) => c.id === narratorChoice) ? narratorChoice : "";
  const [briefNotice, setBriefNotice] = useState<string | null>(null);
  const useBrief = () => {
    if (!briefCategory) return;
    // Só preenche o que o briefing tem; nada é sobrescrito sem este clique. Respeita os tetos dos campos (500 e 4000).
    if (briefCategory.briefTheme) setTheme(briefCategory.briefTheme.slice(0, 500));
    if (briefCategory.briefContext) setContext(briefCategory.briefContext.slice(0, 4000));
    setBriefNotice(`Tema e Contexto preenchidos com o briefing de ${briefCategory.name}. Edite à vontade.`);
  };
  // Representações que se contradizem (hétero com sáfico/lésbico/gay): não bloqueia, só avisa.
  const tagConflict = tagSlugs.includes("hetero") && tagSlugs.some((s) => ["safico", "lesbico", "gay"].includes(s));
  const [opts, setOpts] = useState({ minutes: 10, images: true, narration: true, ambient: true });
  // Idiomas: original (padrão pt-BR) + "traduzir também para"; a narração dos extras segue a narração, mas dá para desligar.
  const [original, setOriginal] = useState("pt-BR");
  const [translateTo, setTranslateTo] = useState<string[]>([]);
  const [translateNarr, setTranslateNarr] = useState(true);
  const [intensity, setIntensity] = useState<"leve" | "media" | "intensa">("media");
  // Atos e posições da cena íntima, em ordem. null = padrão ainda não sorteado: sorteia depois de montar (efeito), nunca
  // no render, para o HTML do servidor bater com o do cliente.
  const [acts, setActs] = useState<string[] | null>(null);
  const menage = tagSlugs.includes("menage");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sorteio aleatório só no cliente, após a hidratação
    setActs(defaultActs());
  }, []);
  const actsSummary =
    acts === null
      ? null
      : acts.length === 0
        ? `${DEFAULT_ACTS_COUNT} atos sorteados ao gerar (o 1º sempre sexo oral)`
        : acts.map((id, i) => `${i + 1}. ${ACT_LABELS.get(id) ?? id}`).join(" · ");
  const intimate = hasIntimateMedia(intensity);
  // Média/intensa: 1 imagem íntima por ato (sem escolha, os DEFAULT_ACTS_COUNT sorteados); leve: 1.
  const actsCount = acts?.length || DEFAULT_ACTS_COUNT;
  const intimateCount = intimateImageCount(intensity, actsCount);
  // Onde entra a imagem de cena: ~40% do texto; na intensa, na abertura (~12%), antes da cena íntima.
  const scenePct = Math.round(sceneImageFraction(intensity) * 100);
  const sceneWhere = intensity === "intensa" ? `na abertura (~${scenePct}% do texto)` : `depois de ~${scenePct}% do texto`;
  const intimateLabel = intimateCount === 1 ? "1 imagem íntima" : `${intimateCount} imagens íntimas`;
  // Aviso quando a troca de intensidade reduziu a duração ao teto dela (ex.: intensa até 10 min).
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  // Teto por intensidade (intensa: 10 min), o mesmo da server action.
  const MAX_MINUTES = maxMinutesFor(intensity);
  // Campo livre: pode ficar vazio/fora da faixa enquanto a pessoa digita; a estimativa usa o valor válido mais próximo.
  const [minutesText, setMinutesText] = useState("10");
  const typed = Number(minutesText);
  const minutesValid = Number.isInteger(typed) && typed >= MIN_MINUTES && typed <= MAX_MINUTES;
  const minutes = minutesValid ? typed : opts.minutes;
  const plan = planParts(minutes, intensity);
  // Imagens extras do modo Ouvir (só com imagens + narração): ~1 por minuto, contando a de cena e as íntimas.
  const listenCount = opts.images && opts.narration ? listenImagesNeeded(minutes, 1 + intimateCount) : 0;
  const listenText =
    listenCount > 0
      ? `; mais ${listenCount} ${listenCount === 1 ? "imagem" : "imagens"} do modo Ouvir (~1 por minuto), espalhadas pela história`
      : opts.images && !opts.narration
        ? "; sem narração não há modo Ouvir, então não geramos as imagens extras"
        : "";
  const targets = translateTo.filter((c) => c !== original);
  const translateNarration = opts.narration && translateNarr;
  const translationLines = translationCostLines({ words: wordsForMinutes(minutes, original), languages: targets, narration: translateNarration, ttsModel });
  const cost = estimateCostUsd(
    { ...opts, minutes, ambientSeconds, intensity, acts: actsCount, language: original, translateTo: targets, translateNarration },
    { image: imageModel, tts: ttsModel, intimateImage: intimateImageModel, intimateEdit: intimateEditModel, sceneImage: sceneImageModel },
  );
  const setMinutes = (m: number) => {
    setMinutesText(String(m));
    setOpts({ ...opts, minutes: m });
    setClampNotice(null);
  };
  const changeIntensity = (next: typeof intensity) => {
    setIntensity(next);
    const max = maxMinutesFor(next);
    const current = Number(minutesText);
    if (Number.isFinite(current) && current > max) {
      setMinutesText(String(max));
      setOpts({ ...opts, minutes: max });
      setClampNotice(`${next === "intensa" ? "Intensa" : "Esta intensidade"}: até ${max} min. Ajustamos a duração.`);
    } else {
      if (opts.minutes > max) setOpts({ ...opts, minutes: max });
      setClampNotice(null);
    }
  };

  return (
    <form action={action} className="min-w-0 space-y-5">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Tema</span>
        <textarea
          name="theme"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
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
          value={context}
          onChange={(e) => setContext(e.target.value)}
          maxLength={4000}
          rows={6}
          placeholder={"Personagens, idades (18+), cidade, época, tom, ponto de vista, o que deve ou não acontecer, referências de estilo…"}
          className={textareaClass}
        />
        <span className="block text-xs text-muted">
          Regras fixas sempre valem: só adultos (18+), consentimento claro, nada de pessoas reais. O cenário é sempre uma cidade real e famosa: cite a sua no contexto ou a IA escolhe uma.
        </span>
      </label>

      <div className="space-y-3">
        <p id="gen-ethnicity-help" className="text-xs text-muted">
          Valem só para personagens novas criadas pela IA e são somadas ao prompt ao gerar; não alteram o texto acima. Sem escolha, a IA varia sozinha.
        </p>
        {ETHNICITY_GROUPS.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`gen-eth-${group.id}`} aria-describedby="gen-ethnicity-help" className="space-y-2">
            <p id={`gen-eth-${group.id}`} className="text-sm font-medium text-cream">
              {group.label}
            </p>
            <div className="flex flex-wrap gap-2">
              {group.options.map((o) => {
                const on = ethnicities.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={on}
                    disabled={hasCast}
                    onClick={() => setEthnicities(on ? ethnicities.filter((x) => x !== o.id) : [...ethnicities, o.id])}
                    className={cx(
                      "min-h-9 rounded-full border px-3 py-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose",
                      on ? "border-rose bg-rose/15 text-cream" : "border-line text-cream",
                      hasCast && "cursor-not-allowed opacity-50",
                    )}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {/* Com elenco existente o servidor ignora as etnias: não enviamos, mas o estado fica para quando o elenco for desmarcado. */}
        {!hasCast && ethnicities.map((id) => <input key={id} type="hidden" name="ethnicities" value={id} />)}
        {hasCast && (
          <p role="status" className="text-xs text-amber">
            Você escolheu personagens existentes no elenco: etnia e cabelo ficam como já estão cadastrados e estas opções são ignoradas.
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-1 text-sm font-medium text-cream">Formato</legend>
          <input type="hidden" name="format" value={format} />
          <div role="radiogroup" aria-label="Formato" className="flex flex-wrap gap-2">
            {(
              [
                ["story", "História"],
                ["anonymous", "Conto anônimo enviado"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={format === value}
                onClick={() => setFormat(value)}
                className={cx(
                  "min-h-9 rounded-full border px-3 py-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose",
                  format === value ? "border-rose bg-rose/15 text-cream" : "border-line text-cream",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted">Narrado por quem enviou, com assinatura (ex.: Sidney - Nova York).</p>
        </fieldset>

        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-1 text-sm font-medium text-cream">Ponto de vista</legend>
          <input type="hidden" name="point_of_view" value={effectivePov} />
          <div role="radiogroup" aria-label="Ponto de vista" className="flex flex-wrap gap-2">
            {(
              [
                ["third", "Terceira pessoa"],
                ["first", "Primeira pessoa"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={effectivePov === value}
                disabled={anonymous}
                onClick={() => setPov(value)}
                className={cx(
                  "min-h-9 rounded-full border px-3 py-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose",
                  effectivePov === value ? "border-rose bg-rose/15 text-cream" : "border-line text-cream",
                  anonymous && "cursor-not-allowed opacity-60",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {anonymous && <p className="text-xs text-muted">O conto anônimo é sempre contado em primeira pessoa.</p>}
        </fieldset>
      </div>

      {effectivePov === "first" && (
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Quem narra</span>
          <select name="narrator_id" value={narratorId} onChange={(e) => setNarratorChoice(e.target.value)} className={selectClass}>
            <option value="">A IA escolhe</option>
            {narratorOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="block text-xs text-muted">
            {narratorOptions.length
              ? "Escolha entre as personagens individuais do elenco marcado, ou deixe a IA decidir."
              : "Sem elenco individual marcado, a IA decide pela bíblia da história."}
          </span>
        </label>
      )}

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Paleta / direção de arte das imagens (opcional)</span>
        <textarea
          name="art_direction"
          value={artDirection}
          onChange={(e) => setArtDirection(e.target.value)}
          maxLength={600}
          rows={2}
          placeholder="Em inglês. Ex.: sea-mist blues, oxidized rust, dull teal, cream, flat grey morning light"
          className={textareaClass}
        />
        <span className="block text-xs text-muted">
          Vazio: a IA deriva do lugar e do clima da história. Para uma série, cole a paleta da parte anterior (aparece na bíblia da geração).
        </span>
      </label>

      {categories.length > 0 && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-1 text-sm font-medium text-cream">Categorias (até 10)</legend>
          <p className="text-xs text-muted">Opcional. A história nasce já ligada a estes temas (dá para mudar depois na edição da história).</p>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => {
              const checked = categoryIds.includes(c.id);
              const full = !checked && categoryIds.length >= 10;
              return (
                <label
                  key={c.id}
                  className={cx(
                    "flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-rose",
                    checked ? "border-rose bg-rose/15 text-cream" : "border-line text-cream",
                    full && "cursor-not-allowed opacity-50",
                  )}
                >
                  <input
                    type="checkbox"
                    name="category_ids"
                    value={c.id}
                    checked={checked}
                    disabled={full}
                    onChange={(e) => {
                      setCategoryIds(e.target.checked ? [...categoryIds, c.id] : categoryIds.filter((x) => x !== c.id));
                      setBriefNotice(null);
                    }}
                    className="sr-only"
                  />
                  {c.name}
                  {!c.published && <span className="text-xs text-amber">rascunho</span>}
                </label>
              );
            })}
          </div>
          {briefCategory && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line/60 bg-plum/60 px-3 py-2.5">
              {categoryIds.length > 1 && (
                <label className="flex items-center gap-2 text-sm text-cream">
                  <span className="text-muted">Briefing de</span>
                  <select value={briefCategory.id} onChange={(e) => setBriefId(e.target.value)} className={cx(inputStyles, "w-auto py-1.5")}>
                    {categoryIds.map((id) => (
                      <option key={id} value={id}>
                        {categories.find((c) => c.id === id)?.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button type="button" onClick={useBrief} disabled={!hasBrief} className={cx(buttonStyles.outline, "py-1.5 text-sm")}>
                <Icon name="sparkle" className="size-4" /> Usar briefing da categoria
              </button>
              <span className="text-xs text-muted" role="status">
                {briefNotice ??
                  (hasBrief
                    ? "Preenche Tema e Contexto com o briefing de " + briefCategory.name + " (substitui o que estiver escrito)."
                    : briefCategory.name + " não tem briefing cadastrado. Edite a categoria para adicionar.")}
              </span>
            </div>
          )}
        </fieldset>
      )}

      {characters.length > 0 && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-1 text-sm font-medium text-cream">Elenco existente (até 4)</legend>
          <p className="text-xs text-muted">
            Personagens já cadastradas voltam na nova história com o mesmo nome, idade e aparência. A IA pode criar outras novas, que nascem como rascunho.
          </p>
          <div className="-mx-1 flex snap-x gap-2 overflow-x-auto scroll-smooth px-1 pb-2 [scrollbar-width:thin] [scrollbar-color:var(--color-line)_transparent]">
            {characters.map((c) => {
              const checked = castIds.includes(c.id);
              const full = !checked && castIds.length >= 4;
              return (
                <label
                  key={c.id}
                  className={cx(
                    "flex min-h-9 shrink-0 cursor-pointer snap-start items-center gap-2 whitespace-nowrap rounded-full border py-1 pl-1 pr-3 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-rose",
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
                  <CastAvatar name={c.name} url={c.avatarUrl} />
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

      {tags.length > 0 && (
        <div className="space-y-4">
          {(
            [
              ["representation", "Representação"],
              ["style", "Estilo"],
            ] as const
          ).map(([kind, title]) => {
            const group = tags.filter((t) => t.kind === kind);
            if (!group.length) return null;
            return (
              <fieldset key={kind} className="space-y-2">
                <legend className="mb-1 text-sm font-medium text-cream">{title}</legend>
                <div className="flex flex-wrap gap-2">
                  {group.map((t) => {
                    const checked = tagSlugs.includes(t.slug);
                    return (
                      <label
                        key={t.slug}
                        className={cx(
                          "flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-rose",
                          checked ? "border-rose bg-rose/15 text-cream" : "border-line text-cream",
                        )}
                      >
                        <input
                          type="checkbox"
                          name="tag_slugs"
                          value={t.slug}
                          checked={checked}
                          onChange={(e) => {
                            setTagSlugs(e.target.checked ? [...tagSlugs, t.slug] : tagSlugs.filter((x) => x !== t.slug));
                            if (t.slug === "menage") {
                              // Troca de catálogo (casal <-> a três): descarta os atos do outro; se nada sobrar, sorteia o padrão.
                              const on = e.target.checked;
                              setActs((prev) => {
                                if (prev === null) return prev;
                                const kept = prev.filter((id) => isTrioAct(id) === on);
                                return kept.length || prev.length === 0 ? kept : defaultActs(Math.random, { menage: on });
                              });
                            }
                          }}
                          className="sr-only"
                        />
                        {t.name}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
          <p className="text-xs text-muted">
            Opcional. As tags marcadas orientam a história e ficam nela; a IA pode acrescentar outras, mas não remove estas.
          </p>
          {menage && (
            <p role="status" className="text-xs text-muted">
              Ménage pede 3 personagens no elenco; a IA cria as que faltam.
            </p>
          )}
          {tagConflict && (
            <p role="status" className="text-xs text-amber">
              Hétero junto com sáfico, lésbico ou gay se contradiz. Confira se é isso mesmo (ex.: um grupo com vários casais).
            </p>
          )}
        </div>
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
                setClampNotice(null);
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= MIN_MINUTES && n <= MAX_MINUTES) setOpts({ ...opts, minutes: n });
              }}
              aria-describedby="gen-minutes-hint"
              className={cx(inputStyles, "w-24")}
            />
            <div className="flex gap-1.5" role="group" aria-label="Atalhos de duração">
              {SHORTCUTS.filter((m) => m <= MAX_MINUTES).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMinutes(m)}
                  aria-pressed={minutesValid && typed === m}
                  className={cx(
                    "min-h-9 rounded-full border px-3 text-sm transition-[border-color]",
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
              : intensity === "intensa" && typed > MAX_MINUTES
                ? `Intensa: até ${MAX_MINUTES} min.`
                : `Entre ${MIN_MINUTES} e ${MAX_MINUTES} minutos.`}
          </span>
          {clampNotice && minutesValid && (
            <span role="status" className="block text-xs text-amber">
              {clampNotice}
            </span>
          )}
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Intensidade</span>
          <select
            name="intensity"
            value={intensity}
            onChange={(e) => changeIntensity(e.target.value as typeof intensity)}
            className={selectClass}
          >
            <option value="leve">Leve</option>
            <option value="media">Média</option>
            <option value="intensa">Intensa</option>
          </select>
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Época</span>
          <select name="era" defaultValue={DEFAULT_ERA} className={inputStyles}>
            {ERA_ORDER.map((e) => (
              <option key={e} value={e}>
                {ERA_HINT_PT[e]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Público-alvo</span>
          <select name="audience_min_age" defaultValue={""} className={inputStyles}>
            <option value="">Todos os adultos</option>
            {AUDIENCE_MIN_AGES.map((a) => (
              <option key={a} value={a}>
                Voltada para quem tem {a}+
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Estilo da capa</span>
        <select name="cover_style" defaultValue={DEFAULT_COVER_STYLE_CHOICE} className={inputStyles}>
          {COVER_STYLE_CHOICES.map((c) => (
            <option key={c} value={c}>
              {COVER_STYLE_LABELS_PT[c]}
            </option>
          ))}
        </select>
        <span className="block text-xs text-muted">
          Automático: cerca de 35% das histórias média/intensa saem com capa sensual (semi-nua, sugestiva); a leve nunca, a menos que você escolha.
        </span>
      </label>

      <ActsPicker acts={acts} onChange={setActs} intensity={intensity} menage={menage} />

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Modelo de texto</span>
        <select name="text_model" value={textModel} onChange={(e) => setTextModel(e.target.value)} className={selectClass}>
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

      <fieldset className="space-y-3 rounded-xl border border-line/60 bg-plum/40 p-4">
        <legend className="px-1 text-sm font-medium text-cream">Idiomas</legend>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Idioma original</span>
          <select
            name="language"
            value={original}
            onChange={(e) => {
              setOriginal(e.target.value);
              setTranslateTo(translateTo.filter((c) => c !== e.target.value));
            }}
            className={selectClass}
          >
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name === l.nativeName ? l.name : `${l.name} (${l.nativeName})`} · {l.code}
              </option>
            ))}
          </select>
          <span className="block text-xs text-muted">A história é escrita direto neste idioma. É o que fica em “Texto” na página da história.</span>
        </label>
        {languages.length > 1 && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-cream">Traduzir também para</p>
            <div className="flex flex-wrap gap-2">
              {languages
                .filter((l) => l.code !== original)
                .map((l) => {
                  const on = translateTo.includes(l.code);
                  return (
                    <label
                      key={l.code}
                      className={cx(
                        "flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm focus-within:ring-2 focus-within:ring-rose",
                        on ? "border-rose bg-rose/15 text-cream" : "border-line/60 text-muted hover:text-cream",
                      )}
                    >
                      <input
                        type="checkbox"
                        name="translate_to"
                        value={l.code}
                        checked={on}
                        onChange={(e) => setTranslateTo(e.target.checked ? [...translateTo, l.code] : translateTo.filter((c) => c !== l.code))}
                        className="size-4 accent-rose"
                      />
                      {l.name}
                    </label>
                  );
                })}
            </div>
            {targets.length > 0 && (
              <>
                <input type="hidden" name="translate_narration" value={translateNarration ? "on" : "off"} />
                <label className={cx("flex items-start gap-3 rounded-lg border border-line/60 bg-plum/60 px-3 py-2.5 text-sm", !opts.narration && "opacity-60")}>
                  <input
                    type="checkbox"
                    checked={translateNarration}
                    disabled={!opts.narration}
                    onChange={(e) => setTranslateNarr(e.target.checked)}
                    className="mt-0.5 size-4 accent-rose"
                  />
                  <span>
                    <span className="text-cream">Gerar também a narração nesses idiomas</span>{" "}
                    <span className="text-muted">· {opts.narration ? "cada idioma ganha a própria narração, com as mesmas vozes" : "ligue a narração da história para habilitar"}</span>
                  </span>
                </label>
                <ul className="space-y-0.5 text-xs text-muted" aria-label="Custo estimado por idioma">
                  {translationLines.map((l) => (
                    <li key={l.language}>
                      {languages.find((x) => x.code === l.language)?.name ?? l.language}: ~US$ {l.totalUsd.toFixed(2)}
                      {l.narrationUsd > 0 ? ` (texto ~US$ ${l.textUsd.toFixed(2)} + narração ~US$ ${l.narrationUsd.toFixed(2)})` : " (só texto)"}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-cream">Gerar também</legend>
        {(
          [
            [
              "images",
              intimate ? `Imagens: cena, ${intimateLabel} do casal e avatares` : "Imagem de cena e avatares",
              intimate
                ? `a cena entra ${sceneWhere} e ${intimateCount === 1 ? "a íntima entra no ponto da cena de sexo" : `as ${intimateCount} íntimas entram ao longo da cena de sexo`} (sempre fora da amostra grátis); cada personagem nova ganha um avatar${listenText}`
                : `a cena entra ${sceneWhere} (fora da amostra grátis); cada personagem nova ganha um avatar${listenText}`,
            ],
            [
              "narration",
              "Narração da história inteira",
              "uma única voz, a da narradora, só para quem tem acesso completo",
            ],
            ["ambient", "Som ambiente", `ambiente que acompanha a história (até ${AMBIENT_MAX_SEGMENTS} trechos de ~${ambientSeconds}s em loop, um por lugar); a leitora liga e desliga`],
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
        {minutesValid ? (
          <span className="text-cream">
            Custo estimado na Venice: <strong>~US$ {cost.toFixed(2)}</strong>
            <span className="text-muted">
              {" "}
              · {minutes} min · {intensity === "leve" ? "leve" : intensity === "media" ? "média" : "intensa"}
            </span>
          </span>
        ) : (
          // Duração fora da faixa: não mostra custo de uma duração que não vai ser gerada.
          <span className="text-cream">
            Custo estimado na Venice: <span className="text-amber">ajuste a duração ({MIN_MINUTES} a {MAX_MINUTES} min) para calcular</span>
          </span>
        )}
        {actsSummary && (
          <p className="w-full text-xs text-muted">
            <span className="text-cream">Cena íntima{intensity === "leve" ? " (só sugerida, sem detalhes)" : ""}:</span> {actsSummary}
          </p>
        )}
        <span className="text-xs text-muted">Leva alguns minutos. Mantenha a página aberta.</span>
      </div>

      <FormMessage error={state?.error} />
      <button type="submit" disabled={!enabled || pending || !minutesValid} className={cx(buttonStyles.primary, "w-full sm:w-auto")}>
        <Icon name="sparkle" /> {pending ? "Preparando…" : "Gerar história"}
      </button>
    </form>
  );
}

/** Avatar pequeno da pílula do elenco; sem imagem, a inicial do nome. */
function CastAvatar({ name, url }: { name: string; url: string | null }) {
  return (
    <span aria-hidden className="relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-wine font-serif text-xs text-cream ring-1 ring-line/60">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        [...name.trim()][0]?.toUpperCase()
      )}
    </span>
  );
}
