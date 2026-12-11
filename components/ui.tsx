import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export const buttonStyles = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-rose px-5 py-2.5 font-semibold text-night shadow-lg shadow-rose/10 transition hover:bg-rose-strong disabled:opacity-50 disabled:pointer-events-none",
  outline:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-rose/60 px-5 py-2.5 font-medium text-cream transition hover:border-rose hover:bg-rose/10 disabled:opacity-50 disabled:pointer-events-none",
  ghost:
    "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-muted transition hover:bg-wine hover:text-cream disabled:opacity-50",
  icon: "inline-flex size-11 items-center justify-center rounded-lg border border-rose/60 text-cream transition hover:bg-rose/10",
};

/** Classes de campos soltos (select, textarea, input fora do <Field>). */
export const inputStyles =
  "w-full rounded-lg border border-line bg-plum px-3.5 py-2.5 text-cream placeholder:text-muted/60 focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30 disabled:opacity-60";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-serif text-2xl text-cream", className)}>
      <svg viewBox="0 0 32 32" className="size-7 text-rose" aria-hidden fill="none" stroke="currentColor" strokeWidth="2">
        <path transform="translate(2.4 4.2) scale(1.13)" d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" />
        <path d="M6.5 12C4.8 9.5 5 6.4 6.6 4.2c.3 2.6 1.9 4.5 4.5 5.4M25.5 12c1.7-2.5 1.5-5.6-.1-7.8-.3 2.6-1.9 4.5-4.5 5.4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M18.8 26c3.4 1.6 6.9.3 7.7-3" strokeLinecap="round" />
        <path d="M26.4 19.3l2.5 4.1-4.9.3Z" fill="currentColor" strokeLinejoin="round" strokeWidth="1" />
      </svg>
      Entrelinhas
    </span>
  );
}

export function Chip({ active, href, title, children }: { active?: boolean; href: string; title?: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      title={title}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={cx(
        "shrink-0 rounded-full border px-4 py-1.5 text-sm transition",
        active ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70",
      )}
    >
      {children}
    </Link>
  );
}

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "rose" | "amber" | "lilac" }) {
  const tones = {
    muted: "bg-wine-soft/80 text-cream",
    rose: "bg-rose text-night",
    amber: "bg-amber text-night",
    // Lilás = "Grátis" (sempre grátis); âmbar fica para a "Grátis do mês".
    lilac: "bg-lilac text-night",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-xs font-medium", tones[tone])}>{children}</span>;
}

export function Field({ label, hint, ...props }: ComponentProps<"input"> & { label: string; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-cream">{label}</span>
      <input
        {...props}
        className="w-full rounded-lg border border-line bg-plum px-3.5 py-2.5 text-cream placeholder:text-muted/60 focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30"
      />
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function FormMessage({ error, success }: { error?: string | null; success?: string | null }) {
  if (error) return <p role="alert" className="rounded-lg border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p>;
  if (success) return <p role="status" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-amber">{success}</p>;
  return null;
}

export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  const common = { className, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "search":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
    case "bell":
      return <svg viewBox="0 0 24 24" {...common}><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
    case "user":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="12" cy="12" r="10" /><circle cx="12" cy="10" r="3" /><path d="M6.2 18.4a7 7 0 0 1 11.6 0" /></svg>;
    case "bookmark":
      return <svg viewBox="0 0 24 24" {...common}><path d="M6 3h12v18l-6-4-6 4z" /></svg>;
    case "bookmark-filled":
      return <svg viewBox="0 0 24 24" {...common} fill="currentColor"><path d="M6 3h12v18l-6-4-6 4z" /></svg>;
    case "arrow-right":
      return <svg viewBox="0 0 24 24" {...common}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
    case "arrow-left":
      return <svg viewBox="0 0 24 24" {...common}><path d="M19 12H5M11 6l-6 6 6 6" /></svg>;
    case "arrow-down":
      return <svg viewBox="0 0 24 24" {...common}><path d="M12 5v14M6 13l6 6 6-6" /></svg>;
    case "lock":
      return <svg viewBox="0 0 24 24" {...common}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
    case "unlock":
      return <svg viewBox="0 0 24 24" {...common}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.7-1.5" /></svg>;
    case "play":
      return <svg viewBox="0 0 24 24" {...common} fill="currentColor"><path d="M7 4v16l13-8z" /></svg>;
    case "pause":
      return <svg viewBox="0 0 24 24" {...common} fill="currentColor"><path d="M7 4h3v16H7zM14 4h3v16h-3z" /></svg>;
    case "book":
      return <svg viewBox="0 0 24 24" {...common}><path d="M2 5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v15a2 2 0 0 0-2-2H2zM22 5a2 2 0 0 0-2-2h-6a2 2 0 0 0-2 2v15a2 2 0 0 1 2-2h8z" /></svg>;
    case "refresh":
      return <svg viewBox="0 0 24 24" {...common}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>;
    case "check":
      return <svg viewBox="0 0 24 24" {...common}><path d="m5 12 5 5 9-10" /></svg>;
    case "headphones":
      return <svg viewBox="0 0 24 24" {...common}><path d="M3 18v-6a9 9 0 0 1 18 0v6" /><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z" /></svg>;
    case "home":
      return <svg viewBox="0 0 24 24" {...common}><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>;
    case "users":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></svg>;
    case "heart":
      return <svg viewBox="0 0 24 24" {...common}><path d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" /></svg>;
    case "heart-filled":
      return <svg viewBox="0 0 24 24" {...common} fill="currentColor"><path d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" /></svg>;
    case "sparkle":
      return <svg viewBox="0 0 24 24" {...common}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></svg>;
    case "clock":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "back-15":
      return <svg viewBox="0 0 24 24" {...common}><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" /><text x="12" y="15.5" textAnchor="middle" fontSize="7.5" fill="currentColor" stroke="none" fontFamily="system-ui">15</text></svg>;
    case "forward-15":
      return <svg viewBox="0 0 24 24" {...common}><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4" /><text x="12" y="15.5" textAnchor="middle" fontSize="7.5" fill="currentColor" stroke="none" fontFamily="system-ui">15</text></svg>;
    case "back-30":
      return <svg viewBox="0 0 24 24" {...common}><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" /><text x="12" y="15.5" textAnchor="middle" fontSize="7.5" fill="currentColor" stroke="none" fontFamily="system-ui">30</text></svg>;
    case "forward-30":
      return <svg viewBox="0 0 24 24" {...common}><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4" /><text x="12" y="15.5" textAnchor="middle" fontSize="7.5" fill="currentColor" stroke="none" fontFamily="system-ui">30</text></svg>;
    case "x":
      return <svg viewBox="0 0 24 24" {...common}><path d="M6 6l12 12M18 6 6 18" /></svg>;
    case "image":
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-8 8" /></svg>;
    case "gift":
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M5 12v8h14v-8M12 8v12M12 8S10.5 3 8 4s0 4 4 4M12 8s1.5-5 4-4 0 4-4 4" /></svg>;
    case "calendar":
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
    case "mic":
      return <svg viewBox="0 0 24 24" {...common}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>;
    // Coração diabinho (chifres e rabinho com ponta de seta): marca o nível de intensidade da história.
    case "heart-flame":
      return <svg viewBox="0 0 24 24" {...common} fill="currentColor" strokeWidth={1} strokeLinejoin="round"><path transform="translate(1.8 3.2) scale(.85)" d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" /><path d="M4.9 9C3.6 7 3.8 4.6 5 3c.2 2 1.4 3.4 3.4 4ZM19.1 9C20.4 7 20.2 4.6 19 3c-.2 2-1.4 3.4-3.4 4Z" /><path fill="none" strokeWidth={1.5} d="M14 19.6c2.6 1.2 5.2.2 5.8-2.2" /><path strokeWidth={.6} d="M19.8 14.6l1.9 3.1-3.7.2Z" /></svg>;
    case "heart-flame-outline":
      return <svg viewBox="0 0 24 24" {...common} strokeWidth={1.4} strokeLinejoin="round"><path transform="translate(1.8 3.2) scale(.85)" strokeWidth={1.8} d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" /><path d="M4.9 9C3.6 7 3.8 4.6 5 3c.2 2 1.4 3.4 3.4 4M19.1 9C20.4 7 20.2 4.6 19 3c-.2 2-1.4 3.4-3.4 4" /><path d="M14 19.6c2.6 1.2 5.2.2 5.8-2.2" /><path strokeWidth={1} d="M19.8 14.6l1.9 3.1-3.7.2Z" /></svg>;
    case "eye":
      return <svg viewBox="0 0 24 24" {...common}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
    case "music":
      return <svg viewBox="0 0 24 24" {...common}><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg>;
    case "globe":
      return <svg viewBox="0 0 24 24" {...common}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" /></svg>;
    case "eye-off":
      return <svg viewBox="0 0 24 24" {...common}><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" /></svg>;
  }
}

export type IconName =
  | "search" | "bell" | "user" | "bookmark" | "bookmark-filled" | "arrow-right" | "arrow-left" | "arrow-down"
  | "lock" | "unlock" | "play" | "pause" | "book" | "refresh" | "check" | "headphones" | "home" | "sparkle" | "users" | "heart" | "heart-filled"
  | "clock" | "back-15" | "forward-15" | "gift" | "calendar" | "mic" | "heart-flame" | "heart-flame-outline" | "eye" | "eye-off" | "music" | "back-30" | "forward-30" | "x" | "image" | "globe";
