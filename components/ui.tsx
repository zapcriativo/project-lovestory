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

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-serif text-2xl text-cream", className)}>
      <svg viewBox="0 0 32 32" className="size-7 text-rose" aria-hidden fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M16 27s-10-6.2-10-13.3A5.7 5.7 0 0 1 16 10a5.7 5.7 0 0 1 10 3.7C26 20.8 16 27 16 27Z" />
        <path d="M6 9c3-1 6 0 8 2M26 9c-3-1-6 0-8 2" strokeLinecap="round" />
      </svg>
      Entrelinhas
    </span>
  );
}

export function Chip({ active, href, children }: { active?: boolean; href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      className={cx(
        "shrink-0 rounded-full border px-4 py-1.5 text-sm transition",
        active ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70",
      )}
    >
      {children}
    </Link>
  );
}

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "rose" | "amber" }) {
  const tones = {
    muted: "bg-wine-soft/80 text-cream",
    rose: "bg-rose text-night",
    amber: "bg-amber text-night",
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
    case "sparkle":
      return <svg viewBox="0 0 24 24" {...common}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></svg>;
  }
}

export type IconName =
  | "search" | "bell" | "user" | "bookmark" | "bookmark-filled" | "arrow-right" | "arrow-left" | "arrow-down"
  | "lock" | "play" | "pause" | "book" | "refresh" | "check" | "headphones" | "home" | "sparkle";
