"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { acknowledgeAge, confirmAge, type AccountFormState } from "@/lib/actions/auth";
import { decideUrlLogin } from "@/components/auth-url";
import { Modal } from "@/components/modal";
import { SignInForm } from "@/components/sign-in-form";
import { SignUpForm } from "@/components/sign-up-form";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

type Tab = "signin" | "signup";
type OpenOptions = { next?: string; tab?: Tab };
type Ctx = { openLogin: (options?: OpenOptions) => void; signedIn: boolean };

const AuthDialogContext = createContext<Ctx | null>(null);

/** Abre o pop-up de login/cadastro. Fora do provider (páginas /entrar, /termos…) cai para a página /entrar. */
export function useAuthDialog(): Ctx {
  const ctx = useContext(AuthDialogContext);
  return (
    ctx ?? {
      signedIn: false,
      openLogin: (options) => window.location.assign(options?.next ? `/entrar?next=${encodeURIComponent(options.next)}` : "/entrar"),
    }
  );
}

// Parâmetros que só servem para abrir o pop-up: saem da URL ao fechar.
const DIALOG_PARAMS = ["entrar", "next", "sessao"];

/** Caminho interno seguro vindo da URL (a action revalida; aqui só evita lixo e `//host`). */
function safeNext(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return null;
  return value;
}

/**
 * Camadas globais do site aberto: modal de 18+ (visitante sem o cookie) e pop-up de login/cadastro. Envolve o app
 * (app/(app)/layout.tsx), irmão de `#app-shell`.
 */
export function AuthDialogs({
  needsAge,
  signupsOpen,
  signedIn,
  children,
}: {
  needsAge: boolean;
  signupsOpen: boolean;
  signedIn: boolean;
  children: ReactNode;
}) {
  // Fechar é local (o cookie já foi gravado); `needsAge` do servidor vira false após o router.refresh().
  const [ageDismissed, setAgeDismissed] = useState(false);
  const ageOpen = needsAge && !ageDismissed;
  // Lembra que o portão apareceu nesta visita (needsAge vira false após o refresh): "Prosseguir" não abre o login sozinho.
  const [ageWasShown] = useState(needsAge);
  const [login, setLogin] = useState<{ next: string | null; tab: Tab; fromUrl: boolean } | null>(null);

  const openLogin = useCallback(
    (options?: OpenOptions) => {
      if (signedIn) return;
      setLogin({ next: safeNext(options?.next) ?? null, tab: options?.tab ?? "signin", fromUrl: false });
    },
    [signedIn],
  );
  const value = useMemo(() => ({ openLogin, signedIn }), [openLogin, signedIn]);

  return (
    <AuthDialogContext.Provider value={value}>
      {children}
      {ageOpen && <AgeGateDialog onDone={() => setAgeDismissed(true)} />}
      {!ageOpen && login && (
        <LoginDialog
          key="login"
          signupsOpen={signupsOpen}
          initialTab={login.tab}
          next={login.next}
          fromUrl={login.fromUrl}
          onClose={() => setLogin(null)}
        />
      )}
      {/* useSearchParams precisa de Suspense; o gatilho por URL só liga o estado acima. */}
      <Suspense fallback={null}>
        <UrlTrigger signedIn={signedIn} ageOpen={ageOpen} ageWasShown={ageWasShown} onOpen={(next) => setLogin({ next, tab: "signin", fromUrl: true })} />
      </Suspense>
    </AuthDialogContext.Provider>
  );
}

/** `?entrar=1&next=<caminho>` (e `?sessao=expirada`) abrem o pop-up. Quem já está logada só tem a URL limpa. */
function UrlTrigger({
  signedIn,
  ageOpen,
  ageWasShown,
  onOpen,
}: {
  signedIn: boolean;
  ageOpen: boolean;
  ageWasShown: boolean;
  onOpen: (next: string | null) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const wants = params.get("entrar") === "1";
  const next = params.get("next");
  const search = params.toString();
  useEffect(() => {
    if (!wants) return;
    if (signedIn) {
      router.replace(safeNext(next) ?? pathname);
      return;
    }
    const decision = decideUrlLogin({ wants, hasValidNext: safeNext(next) !== null, ageOpen, ageWasShown });
    if (decision === "open") {
      onOpen(safeNext(next));
    } else if (decision === "clean") {
      // A pessoa só aceitou o 18+: a home fica aberta, sem login. Tira os parâmetros do pop-up da URL.
      const sp = new URLSearchParams(search);
      for (const key of DIALOG_PARAMS) sp.delete(key);
      const q = sp.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    }
    // Reavalia por mudança de URL ou quando o portão de 18+ fecha.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wants, search, signedIn, ageOpen]);
  return null;
}

function AgeGateDialog({ onDone }: { onDone: () => void }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const here = pathname + (params.toString() ? `?${params.toString()}` : "");

  const confirm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPending(true);
    setFailed(false);
    try {
      const result = await acknowledgeAge();
      if (!result.ok) throw new Error("age");
      onDone();
      router.refresh();
    } catch {
      setFailed(true);
      setPending(false);
    }
  };

  return (
    <Modal labelledBy="age-gate-title" backdropClassName="bg-night/95 backdrop-blur-md" panelClassName="max-w-md p-7 text-center sm:p-9">
      <span className="mx-auto flex size-20 items-center justify-center rounded-full border-2 border-rose font-serif text-3xl text-rose" aria-hidden>
        18+
      </span>
      <h2 id="age-gate-title" className="mt-5 font-serif text-3xl text-cream">
        {t("ageGate.title")}
      </h2>
      <p className="mt-3 text-muted">{t("ageGate.text")}</p>
      {/* Sem JavaScript este formulário (action do servidor) faz o mesmo e volta para a mesma página. */}
      <form action={confirmAge} onSubmit={confirm} className="mt-7 flex flex-col gap-3">
        <input type="hidden" name="next" value={here} />
        <button type="submit" disabled={pending} data-autofocus className={buttonStyles.primary}>
          {t("ageGate.proceed")}
        </button>
        <a href="https://www.google.com" className={buttonStyles.ghost}>
          {t("ageGate.cancel")}
        </a>
        {failed && (
          <p role="alert" className="text-sm text-rose">
            {t("errors.generic")}
          </p>
        )}
      </form>
    </Modal>
  );
}

function LoginDialog({
  signupsOpen,
  initialTab,
  next,
  fromUrl,
  onClose,
}: {
  signupsOpen: boolean;
  initialTab: Tab;
  next: string | null;
  fromUrl: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(initialTab);
  const expired = fromUrl && params.get("sessao") === "expirada";
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ signin: null, signup: null });

  // Página atual sem os parâmetros que abriram o pop-up.
  const cleaned = useMemo(() => {
    const sp = new URLSearchParams(params.toString());
    for (const key of DIALOG_PARAMS) sp.delete(key);
    const q = sp.toString();
    return q ? `${pathname}?${q}` : pathname;
  }, [params, pathname]);
  const target = next ?? cleaned;

  const clearUrl = () => {
    if (fromUrl) router.replace(cleaned, { scroll: false });
  };
  const close = () => {
    onClose();
    clearUrl();
  };
  const done = (state: NonNullable<AccountFormState>) => {
    onClose();
    const dest = state.next ?? target;
    if (dest !== cleaned) {
      router.replace(dest);
    } else {
      clearUrl();
      router.refresh();
    }
  };

  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const nextTab: Tab = e.key === "ArrowLeft" || e.key === "Home" ? "signin" : "signup";
    setTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: "signin", label: t("authModal.tabSignIn") },
    { id: "signup", label: t("authModal.tabSignUp") },
  ];

  return (
    <Modal labelledBy="auth-dialog-title" onClose={close} panelClassName="max-w-md p-6 sm:p-8">
      <button
        type="button"
        onClick={close}
        aria-label={t("common.close")}
        className="absolute right-3 top-3 rounded-lg p-2 text-muted transition hover:bg-wine hover:text-cream focus-visible:outline-2 focus-visible:outline-rose"
      >
        <Icon name="x" />
      </button>
      <h2 id="auth-dialog-title" className="sr-only">
        {t("authModal.aria")}
      </h2>

      <div role="tablist" aria-label={t("authModal.tabs")} onKeyDown={onTabKey} className="mb-6 mr-10 grid grid-cols-2 gap-1 rounded-xl bg-night/60 p-1">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            ref={(el) => {
              tabRefs.current[tb.id] = el;
            }}
            type="button"
            role="tab"
            id={`auth-tab-${tb.id}`}
            aria-selected={tab === tb.id}
            aria-controls={`auth-panel-${tb.id}`}
            tabIndex={tab === tb.id ? 0 : -1}
            onClick={() => setTab(tb.id)}
            className={cx(
              "rounded-lg px-3 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-rose",
              tab === tb.id ? "bg-wine text-cream" : "text-muted hover:text-cream",
            )}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === "signin" ? (
        <div role="tabpanel" id="auth-panel-signin" aria-labelledby="auth-tab-signin" className="space-y-5">
          <div className="space-y-1.5">
            <p className="font-serif text-3xl text-cream">{t("auth.signInTitle")}</p>
            <p className="text-sm text-muted">{t("auth.signInSubtitle")}</p>
          </div>
          {expired && (
            <p role="status" className="rounded-lg border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-cream">
              {t("auth.sessionExpired")}
            </p>
          )}
          <SignInForm next={target} inline onDone={done} autoFocus />
          <p className="text-sm text-muted">
            {signupsOpen ? t("auth.noAccount") : t("auth.signupsSoonShort")}{" "}
            {signupsOpen && (
              <button type="button" onClick={() => setTab("signup")} className="font-medium text-rose hover:underline">
                {t("auth.createFree")}
              </button>
            )}
          </p>
        </div>
      ) : (
        <div role="tabpanel" id="auth-panel-signup" aria-labelledby="auth-tab-signup" className="space-y-5">
          {signupsOpen ? (
            <>
              <div className="space-y-1.5">
                <p className="font-serif text-3xl text-cream">{t("auth.signUpTitle")}</p>
                <p className="text-sm text-muted">{t("auth.signUpSubtitle")}</p>
              </div>
              <SignUpForm next={target} inline onDone={done} />
              <p className="text-sm text-muted">
                {t("auth.haveAccount")}{" "}
                <button type="button" onClick={() => setTab("signin")} className="font-medium text-rose hover:underline">
                  {t("auth.signInSubmit")}
                </button>
              </p>
            </>
          ) : (
            <>
              <p className="font-serif text-3xl text-cream">{t("auth.signUpSoonTitle")}</p>
              <p role="status" data-autofocus tabIndex={-1} className="rounded-lg border border-rose/40 bg-rose/10 px-4 py-3 text-cream">
                {t("auth.signUpSoonMessage")}
              </p>
              <button type="button" onClick={() => setTab("signin")} className={`${buttonStyles.primary} w-full`}>
                {t("auth.signInSubmit")}
              </button>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
