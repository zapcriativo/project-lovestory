import Link from "next/link";
import { requireAdmin } from "@/lib/data";
import type { Metadata } from "next";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireAdmin();
  return (
    <div className="space-y-6 pt-6">
      <div className="flex flex-wrap items-center gap-4 border-b border-line/60 pb-4">
        <span className="rounded-md bg-amber px-2 py-0.5 text-xs font-bold text-night">ADMIN</span>
        <Link href="/admin" className="text-sm text-cream hover:text-rose">
          Histórias
        </Link>
        <Link href="/admin/gerar" className="text-sm text-cream hover:text-rose">
          Gerar com IA
        </Link>
        <Link href="/admin/personagens" className="text-sm text-cream hover:text-rose">
          Personagens
        </Link>
        <Link href="/admin/categorias" className="text-sm text-cream hover:text-rose">
          Categorias
        </Link>
        <Link href="/admin/series" className="text-sm text-cream hover:text-rose">
          Séries
        </Link>
        <Link href="/admin/atos" className="text-sm text-cream hover:text-rose">
          Atos
        </Link>
        <Link href="/admin/prazer-guiado" className="text-sm text-cream hover:text-rose">
          Prazer Guiado
        </Link>
        <Link href="/admin/tags" className="text-sm text-cream hover:text-rose">
          Tags
        </Link>
        <Link href="/admin/usuarias" className="text-sm text-cream hover:text-rose">
          Usuárias
        </Link>
        <Link href="/admin/configuracoes" className="text-sm text-cream hover:text-rose">
          Configurações
        </Link>
      </div>
      {children}
    </div>
  );
}
