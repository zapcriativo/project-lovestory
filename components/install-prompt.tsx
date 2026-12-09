"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { buttonStyles, Icon } from "@/components/ui";
import {
  INSTALLED_KEY,
  SHOW_DELAY_MS,
  SNOOZE_KEY,
  detectPlatform,
  isInstallRoute,
  shouldShowInstall,
  snoozeUntil,
  type InstallPlatform,
} from "@/components/install-logic";
import { useT } from "@/lib/i18n/client";
import { rich } from "@/lib/i18n/rich";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* modo privado: sem persistência */
  }
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Convite discreto para instalar o app (Chrome/Edge/Android via evento; iPhone/iPad com instruções). */
export function InstallPrompt() {
  const t = useT();
  const pathname = usePathname();
  const promptEvent = useRef<BeforeInstallPromptEvent | null>(null);
  const [platform, setPlatform] = useState<InstallPlatform>("none");
  const [open, setOpen] = useState(false);

  // Detecta a plataforma e escuta os eventos de instalação.
  useEffect(() => {
    const onBefore = (e: Event) => {
      e.preventDefault();
      promptEvent.current = e as BeforeInstallPromptEvent;
      setPlatform("prompt");
    };
    const onInstalled = () => {
      writeStorage(INSTALLED_KEY, "1");
      promptEvent.current = null;
      setOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onBefore);
    window.addEventListener("appinstalled", onInstalled);
    setPlatform(
      detectPlatform({
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        maxTouchPoints: navigator.maxTouchPoints,
        hasPromptEvent: promptEvent.current !== null,
      }),
    );
    return () => {
      window.removeEventListener("beforeinstallprompt", onBefore);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Espera alguns segundos (a cada tela) para não aparecer de cara.
  useEffect(() => {
    const id = setTimeout(() => {
      setOpen(
        shouldShowInstall({
          pathname,
          platform,
          standalone: isStandalone(),
          installed: readStorage(INSTALLED_KEY) === "1",
          snoozedRaw: readStorage(SNOOZE_KEY),
          now: Date.now(),
        }),
      );
    }, SHOW_DELAY_MS);
    return () => clearTimeout(id);
  }, [pathname, platform]);

  const snooze = useCallback(() => {
    writeStorage(SNOOZE_KEY, String(snoozeUntil(Date.now())));
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") snooze();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, snooze]);

  async function install() {
    const ev = promptEvent.current;
    if (!ev) return;
    promptEvent.current = null;
    await ev.prompt();
    const { outcome } = await ev.userChoice;
    if (outcome === "accepted") {
      writeStorage(INSTALLED_KEY, "1");
      setOpen(false);
    } else {
      snooze();
    }
  }

  if (!open || !isInstallRoute(pathname)) return null;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="install-title"
      aria-describedby="install-desc"
      className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 px-3 md:inset-x-auto md:bottom-6 md:right-6 md:w-96 md:px-0"
    >
      <div className="animate-[fade_0.4s_ease] rounded-2xl border border-line bg-plum p-4 shadow-2xl shadow-black/50">
        <div className="flex items-start gap-3">
          <Image src="/icons/icon-192.png" alt="" width={48} height={48} unoptimized className="size-12 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1">
            <h2 id="install-title" className="font-serif text-lg leading-tight text-cream">
              {t("install.title")}
            </h2>
            <p id="install-desc" className="mt-1 text-sm text-muted">
              {platform === "ios" ? t("install.descIos") : t("install.desc")}
            </p>
          </div>
          <button
            type="button"
            onClick={snooze}
            aria-label={t("install.closeAria")}
            className="-mr-1 -mt-1 rounded-lg p-1.5 text-muted hover:bg-wine hover:text-cream focus-visible:outline-2 focus-visible:outline-rose"
          >
            <Icon name="x" className="size-4" />
          </button>
        </div>

        {platform === "ios" ? (
          <>
            <ol className="mt-3 space-y-2 rounded-xl bg-wine/60 p-3 text-sm text-cream">
              <li className="flex items-center gap-2.5">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-night text-xs">1</span>
                <span>
                  {rich(t("install.step1"), { strong: (c) => <strong className="font-semibold">{c}</strong> })}
                  <ShareGlyph />
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-night text-xs">2</span>
                <span>
                  {rich(t("install.step2"), { strong: (c) => <strong className="font-semibold">{c}</strong> })}
                  <AddGlyph />
                </span>
              </li>
            </ol>
            <button type="button" onClick={snooze} className={`${buttonStyles.ghost} mt-2 w-full`}>
              {t("install.understood")}
            </button>
          </>
        ) : (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={install} className={`${buttonStyles.primary} flex-1`}>
              {t("install.install")}
            </button>
            <button type="button" onClick={snooze} className={buttonStyles.ghost}>
              {t("install.notNow")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="ml-1.5 inline size-5 align-text-bottom text-rose" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 15V4m0 0L8.5 7.5M12 4l3.5 3.5M6 11H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

function AddGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="ml-1.5 inline size-5 align-text-bottom text-rose" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}
