"use client";
/* eslint-disable @next/next/no-img-element -- avatares vêm de /media e não passam pelo otimizador. */

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { startGuidedSession, type GuidedSession } from "@/lib/actions/guided";
import type { GuidedErrorCode } from "@/lib/guided/access";
import { useAuthDialog } from "@/components/auth-dialogs";
import { useT } from "@/lib/i18n/client";
import type { getGuidedSetup } from "@/lib/data";
import { createGuidedAudioKit, disposeGuidedAudioKit, GuidedPlayer, type GuidedAudioKit } from "@/components/guided-player";
import { Badge, buttonStyles, cx, FormMessage, Icon } from "@/components/ui";

type Setup = Awaited<ReturnType<typeof getGuidedSetup>>;
type MusicMode = "random" | "pick" | "none";

type Choices = {
  furniture: string[];
  exclude: string[];
  toys: string[];
  narratorId: string | null;
  level: 1 | 2;
  minutes: number;
  musicMode: MusicMode;
  musicId: string | null;
};

const STORAGE_KEY = "entrelinhas:guided:v1";

const ERROR_CODES: readonly string[] = ["not_signed_in", "not_adult", "invalid", "guided_free_used", "no_content", "error"];

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Cartão de escolha: um <input> de verdade (radio ou checkbox) escondido; o rótulo inteiro é o alvo de toque. */
function Choice({
  type,
  name,
  checked,
  onChange,
  disabled,
  children,
  className,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label
      className={cx(
        "relative flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-4 py-2.5 text-sm transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-rose",
        checked ? "border-rose bg-rose/15 text-cream" : "border-line bg-plum text-cream hover:border-rose/60",
        disabled && "cursor-not-allowed opacity-45 hover:border-line",
        className,
      )}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} disabled={disabled} className="peer sr-only" />
      {checked && <Icon name="check" className="size-4 shrink-0 text-rose" />}
      {children}
    </label>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-2xl border border-line/60 bg-plum/60 p-4 md:p-5">
      <legend className="sr-only">{title}</legend>
      <div aria-hidden className="space-y-0.5">
        <h2 className="font-serif text-xl text-cream">{title}</h2>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {hint && <p className="sr-only">{hint}</p>}
      {children}
    </fieldset>
  );
}

export function GuidedForm({ setup }: { setup: Setup }) {
  const readyMusic = setup.music.filter((m) => m.ready);
  const defaultNarrator = setup.narrators.find((n) => n.isDefault)?.id ?? setup.narrators[0]?.id ?? null;
  // Tolerante: aceita o campo `canChooseNarrator` (se o back-end passar a devolver) e, sem ele, decide pela quantidade.
  const canChooseNarrator = ((setup as { canChooseNarrator?: boolean }).canChooseNarrator ?? true) && setup.narrators.length > 1;
  const usableFurniture = setup.furniture.filter((f) => f.acts > 0).map((f) => f.id);

  const [choices, setChoices] = useState<Choices>({
    furniture: setup.defaults.furniture.filter((f) => usableFurniture.includes(f)),
    exclude: [...setup.defaults.exclude] as string[],
    toys: [],
    narratorId: defaultNarrator,
    level: 1,
    minutes: 15,
    musicMode: "random",
    musicId: null,
  });
  const t = useT();
  const { openLogin } = useAuthDialog();
  const [error, setError] = useState<GuidedErrorCode | null>(null);
  /** Aceite de que a sessão grátis é única e sem retomada. */
  const [ack, setAck] = useState(false);
  /** A sessão grátis acabou de ser gasta (ou o servidor disse que já foi): a tela vira o convite. */
  const [usedNow, setUsedNow] = useState(false);
  const [pending, startTransition] = useTransition();
  const [active, setActive] = useState<{ session: GuidedSession; kit: GuidedAudioKit } | null>(null);
  const startingRef = useRef(false);
  const activeKitRef = useRef<GuidedAudioKit | null>(null);
  useEffect(() => {
    activeKitRef.current = active?.kit ?? null;
  }, [active]);
  // Saiu da página (histórico) com a sessão aberta: fecha o áudio.
  useEffect(
    () => () => {
      if (activeKitRef.current) disposeGuidedAudioKit(activeKitRef.current);
    },
    [],
  );

  // Lembra as últimas escolhas deste aparelho (lido só depois de montar, para não divergir do HTML do servidor).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Choices> | null;
      if (!saved) return;
      const valid = (list: unknown, allowed: string[]) => (Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && allowed.includes(x)) : []);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setChoices((c) => ({
        furniture: valid(saved.furniture, usableFurniture),
        // Escolhas salvas antes de existir "Anal nele": quem recusou "Anal" continua recusando o anal nele (opt-in).
        exclude: (() => {
          const ex = valid(saved.exclude, setup.restrictions.map((r) => r.id));
          return ex.includes("anal") && !ex.includes("anal_ele") && setup.restrictions.some((r) => r.id === "anal_ele") ? [...ex, "anal_ele"] : ex;
        })(),
        toys: valid(saved.toys, setup.toys.map((t) => t.id)),
        narratorId: setup.narrators.some((n) => n.id === saved.narratorId) ? (saved.narratorId ?? c.narratorId) : c.narratorId,
        level: saved.level === 2 ? 2 : 1,
        minutes: setup.durations.some((d) => d === saved.minutes) ? (saved.minutes as number) : c.minutes,
        musicMode: saved.musicMode === "none" ? "none" : saved.musicMode === "pick" && readyMusic.some((m) => m.id === saved.musicId) ? "pick" : "random",
        musicId: readyMusic.some((m) => m.id === saved.musicId) ? (saved.musicId ?? null) : null,
      }));
    } catch {
      // armazenamento indisponível ou conteúdo antigo: segue com os padrões
    }
    // Só na montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = <K extends keyof Choices>(key: K, value: Choices[K]) => setChoices((c) => ({ ...c, [key]: value }));

  if (setup.actsReady === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-line/60 bg-plum p-8 text-center">
        <Icon name="heart-flame" className="mx-auto size-10 text-rose" />
        <h2 className="font-serif text-2xl text-cream">Em breve</h2>
        <p className="text-muted">Estamos preparando as primeiras sessões. Volte em alguns dias.</p>
      </div>
    );
  }

  const freeAvailable = setup.guidedAccess === "free_available" && !usedNow;
  const used = setup.guidedAccess === "free_used" || usedNow;

  const run = () => {
    if (startingRef.current || active) return;
    startingRef.current = true;
    setError(null);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
    } catch {
      // sem armazenamento: só não lembra
    }
    // Dentro do clique (regra do iOS): cria e destrava o áudio ANTES de esperar o servidor.
    const kit = createGuidedAudioKit();
    startTransition(async () => {
      let result;
      try {
        result = await startGuidedSession({
          couple: "hetero",
          furniture: choices.furniture as never,
          exclude: choices.exclude as never,
          toys: choices.toys as never,
          level: choices.level,
          minutes: choices.minutes as 15 | 30 | 45,
          narratorId: choices.narratorId,
          music: choices.musicMode === "none" ? "none" : choices.musicMode === "pick" && choices.musicId ? choices.musicId : "random",
        });
      } catch {
        result = { ok: false as const, code: "error" as const, error: "" };
      }
      startingRef.current = false;
      if (!result.ok) {
        disposeGuidedAudioKit(kit);
        const code: GuidedErrorCode = ERROR_CODES.includes(result.code) ? result.code : "error";
        if (code === "not_signed_in") openLogin();
        if (code === "guided_free_used") {
          setUsedNow(true);
        }
        setError(code);
        return;
      }
      // A sessão grátis é gasta ao iniciar: se a tela voltar, já mostra o convite .
      if (result.freeTrial) {
        setUsedNow(true);
      }
      setActive({ session: result, kit });
    });
  };

  const leave = () => {
    if (active) disposeGuidedAudioKit(active.kit);
    activeKitRef.current = null;
    setActive(null);
  };

  const canStart = setup.isAdult && !pending && (!freeAvailable || ack);
  const player = active && <GuidedPlayer session={active.session} kit={active.kit} onExit={leave} />;
  const errorBox = error && (
    <div role="alert" className="space-y-2 rounded-lg border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">
      <p>{t(`guided.errors.${error}`)}</p>
      {(error === "error" || error === "no_content") && freeAvailable && <p className="text-cream">{t("guided.notSpent")}</p>}
      {(error === "error" || error === "not_signed_in") && (
        <button type="button" onClick={() => (error === "not_signed_in" ? openLogin() : run())} disabled={pending} className={buttonStyles.outline}>
          {error === "not_signed_in" ? t("nav.signIn") : t("guided.retry")}
        </button>
      )}
    </div>
  );

  if (used) {
    return (
      <div className="space-y-5">
        <div className="space-y-4 rounded-2xl border border-amber/40 bg-amber/10 p-5 md:p-6">
          <Badge tone="amber">
            <Icon name="lock" className="size-3.5" /> Premium
          </Badge>
          <h2 className="font-serif text-2xl text-cream">{t("guided.usedTitle")}</h2>
          <p className="text-sm text-cream">{t("guided.usedBody")}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Link href="/assinatura" className={buttonStyles.primary}>
              {t("guided.premiumCta")}
            </Link>
          </div>
        </div>
        {errorBox}
        {player}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {freeAvailable && (
        <p role="note" className="rounded-2xl border border-amber/40 bg-amber/10 p-4 text-sm text-cream">
          {t("guided.freeNotice")}
        </p>
      )}

      {!setup.isAdult && <FormMessage error="Confirme sua idade para usar o Prazer Guiado." />}

      <Section title="Tipo de casal">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo de casal">
          {setup.couples.map((c) => (
            <Choice key={c.id} type="radio" name="couple" checked onChange={() => {}}>
              {c.label}
            </Choice>
          ))}
        </div>
        <p className="text-xs text-muted">Por enquanto, as sessões são para casais de homem e mulher.</p>
      </Section>

      <Section title="Ambiente" hint="Marquem os móveis que têm por perto. As posições se adaptam ao que escolherem.">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {setup.furniture.map((f) => (
            <Choice
              key={f.id}
              type="checkbox"
              name="furniture"
              checked={choices.furniture.includes(f.id)}
              disabled={f.acts === 0 && !choices.furniture.includes(f.id)}
              onChange={() => set("furniture", toggle(choices.furniture, f.id))}
            >
              {f.label}
            </Choice>
          ))}
        </div>
        <p className="text-xs text-muted">Sem nenhum marcado, a sessão usa posições que valem em qualquer lugar.</p>
      </Section>

      <Section title="Não queremos" hint="O que estiver marcado fica de fora da sessão. Anal já vem marcado: desmarquem se quiserem incluir.">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {setup.restrictions.map((r) => (
            <Choice key={r.id} type="checkbox" name="exclude" checked={choices.exclude.includes(r.id)} onChange={() => set("exclude", toggle(choices.exclude, r.id))}>
              {r.label}
            </Choice>
          ))}
        </div>
      </Section>

      <Section title="Brinquedos" hint="Os que vocês têm à mão. A narradora os usa quando combinam com o momento.">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {setup.toys.map((tt) => (
            <Choice key={tt.id} type="checkbox" name="toys" checked={choices.toys.includes(tt.id)} onChange={() => set("toys", toggle(choices.toys, tt.id))}>
              {tt.label}
            </Choice>
          ))}
        </div>
      </Section>

      {setup.narrators.length > 0 && (
        <Section title="Narradora">
          <div className="grid gap-2 sm:grid-cols-2">
            {setup.narrators.map((n) => {
              const body = (
                <>
                  {n.avatarUrl ? (
                    <img src={n.avatarUrl} alt={n.avatarAlt ?? ""} className="size-14 shrink-0 rounded-full object-cover ring-1 ring-line" />
                  ) : (
                    <span className="inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-wine">
                      <Icon name="mic" />
                    </span>
                  )}
                  <span className="min-w-0 space-y-0.5">
                    <span className="block font-medium">{n.name}</span>
                    {n.description && <span className="block text-xs text-muted">{n.description}</span>}
                  </span>
                </>
              );
              return canChooseNarrator ? (
                <Choice key={n.id} type="radio" name="narrator" checked={choices.narratorId === n.id} onChange={() => set("narratorId", n.id)} className="items-start gap-3 py-3">
                  {body}
                </Choice>
              ) : (
                <div key={n.id} className="flex items-start gap-3 rounded-xl border border-line bg-plum px-4 py-3 text-sm text-cream sm:col-span-2">
                  {body}
                </div>
              );
            })}
          </div>
        </Section>
      )}

      <Section title="Nível">
        <div className="grid gap-2 sm:grid-cols-2">
          {setup.levels.map((l) => (
            <Choice key={l.id} type="radio" name="level" checked={choices.level === l.id} onChange={() => set("level", l.id)} className="items-start py-3">
              <span className="space-y-0.5">
                <span className="block font-medium">{l.label}</span>
                <span className="block text-xs text-muted">{l.hint}</span>
              </span>
            </Choice>
          ))}
        </div>
        <p className="text-xs text-muted">A diferença está só nas palavras da narradora: as posições e a duração são as mesmas nos dois níveis.</p>
      </Section>

      <Section title="Duração">
        <div className="flex flex-wrap gap-2">
          {setup.durations.map((d) => (
            <Choice key={d} type="radio" name="minutes" checked={choices.minutes === d} onChange={() => set("minutes", d)}>
              {d} min
            </Choice>
          ))}
        </div>
      </Section>

      <Section title="Música">
        <div className="flex flex-wrap gap-2">
          <Choice type="radio" name="music" checked={choices.musicMode === "random"} onChange={() => set("musicMode", "random")}>
            Todas, em sequência
          </Choice>
          {readyMusic.length > 0 && (
            <Choice type="radio" name="music" checked={choices.musicMode === "pick"} onChange={() => setChoices((c) => ({ ...c, musicMode: "pick", musicId: c.musicId ?? readyMusic[0].id }))}>
              Escolher
            </Choice>
          )}
          <Choice type="radio" name="music" checked={choices.musicMode === "none"} onChange={() => set("musicMode", "none")}>
            Sem música
          </Choice>
        </div>
        {choices.musicMode === "pick" && (
          <div className="space-y-1.5">
            <label htmlFor="guided-music" className="text-sm font-medium text-cream">
              Faixa
            </label>
            <select
              id="guided-music"
              value={choices.musicId ?? ""}
              onChange={(e) => set("musicId", e.target.value)}
              className="w-full rounded-lg border border-line bg-plum px-3.5 py-2.5 text-cream focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30"
            >
              {readyMusic.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </Section>

      <div className="space-y-2">
        {errorBox}
        {freeAvailable && (
          <div className="space-y-3 rounded-xl border border-amber/40 bg-amber/10 p-3 text-sm">
            <p className="text-cream">{t("guided.freeConfirm")}</p>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-cream has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-rose">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-rose" />
              <span>{t("guided.freeAck")}</span>
            </label>
          </div>
        )}
        <button type="button" onClick={run} disabled={!canStart} className={cx(buttonStyles.primary, "w-full py-3.5 text-base")}>
          <Icon name="play" className="size-5" />
          {pending ? t("guided.preparing") : freeAvailable ? t("guided.startFree") : t("guided.start")}
        </button>
        <p className="text-center text-xs text-muted">Use fones ou um volume confortável. A tela fica acesa durante a sessão.</p>
      </div>

      {player}
    </div>
  );
}
