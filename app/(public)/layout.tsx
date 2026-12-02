import Link from "next/link";
import { Logo } from "@/components/ui";

export default function PublicLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,rgba(236,127,160,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(195,164,214,0.12),transparent_50%)]"
      />
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Link href="/" aria-label="Entrelinhas, início">
          <Logo />
        </Link>
        <span className="rounded-full border border-rose/50 px-3 py-1 text-xs font-semibold tracking-widest text-rose">18+</span>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 pb-12">{children}</main>
      <footer className="mx-auto w-full max-w-6xl px-6 py-6 text-xs text-muted">
        Conteúdo adulto de ficção, exclusivo para maiores de 18 anos. ·{" "}
        <Link href="/termos" className="underline underline-offset-2 hover:text-cream">
          Termos e privacidade
        </Link>
      </footer>
    </div>
  );
}
