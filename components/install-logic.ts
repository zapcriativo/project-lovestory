// Regras puras do convite para instalar o app (PWA).

export const SNOOZE_DAYS = 14;
export const SHOW_DELAY_MS = 5000;
export const SNOOZE_KEY = "entrelinhas:install-snooze";
export const INSTALLED_KEY = "entrelinhas:installed";

/** Telas da área logada onde o convite pode aparecer (fora admin, leitura/modo ouvir e história com player). */
const BLOCKED_PREFIXES = ["/admin", "/ler", "/historia"];

export function isInstallRoute(pathname: string): boolean {
  return !BLOCKED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export type InstallPlatform = "prompt" | "ios" | "none";

export type PlatformInput = {
  userAgent: string;
  maxTouchPoints?: number;
  platform?: string;
  /** Já recebemos o evento beforeinstallprompt. */
  hasPromptEvent: boolean;
};

/** iPhone/iPad (inclui iPadOS que se anuncia como Mac com toque) no Safari. */
export function isIosSafari({ userAgent, maxTouchPoints = 0, platform = "" }: Omit<PlatformInput, "hasPromptEvent">): boolean {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1 && !/Android/i.test(userAgent));
  if (!ios) return false;
  // Chrome, Firefox, Edge e outros no iOS não instalam; só o Safari.
  return !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(userAgent);
}

export function detectPlatform(input: PlatformInput): InstallPlatform {
  if (input.hasPromptEvent) return "prompt";
  if (isIosSafari(input)) return "ios";
  return "none";
}

export function isSnoozed(raw: string | null, now: number): boolean {
  if (!raw) return false;
  const until = Number(raw);
  return Number.isFinite(until) && until > now;
}

export function snoozeUntil(now: number): number {
  return now + SNOOZE_DAYS * 24 * 60 * 60 * 1000;
}

export function shouldShowInstall(opts: {
  pathname: string;
  platform: InstallPlatform;
  standalone: boolean;
  installed: boolean;
  snoozedRaw: string | null;
  now: number;
}): boolean {
  if (opts.standalone || opts.installed) return false;
  if (opts.platform === "none") return false;
  if (!isInstallRoute(opts.pathname)) return false;
  return !isSnoozed(opts.snoozedRaw, opts.now);
}
