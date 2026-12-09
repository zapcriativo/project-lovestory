import type { Metadata } from "next";
import Link from "next/link";
import { getAdminSeries } from "@/lib/data";
import { Badge, buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Séries" };

export default async function AdminSeriesPage() {
  const list = await getAdminSeries();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-serif text-3xl text-cream">Séries</h1>
          <p className="text-sm text-muted">
            Grupos de histórias que se completam, em ordem (Parte 1, 2, 3…). Cada parte é uma história completa; o acesso segue sendo por história.
          </p>
        </div>
        <Link href="/admin/series/nova" className={buttonStyles.primary}>
          Nova série
        </Link>
      </div>
      <div className="overflow-hidden rounded-xl border border-line/60">
        <table className="w-full text-sm">
          <thead className="bg-wine text-left text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Série</th>
              <th className="hidden px-4 py-3 md:table-cell">Dono</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Lançadas / total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/50 bg-plum/60">
            {list.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-muted">
                  Nenhuma série ainda. Crie a primeira.
                </td>
              </tr>
            )}
            {list.map((s) => (
              <tr key={s.id} className="hover:bg-wine/60">
                <td className="px-4 py-3">
                  <Link href={`/admin/series/${s.id}`} className="block rounded-md focus-visible:outline-2 focus-visible:outline-rose">
                    <span className="block font-medium text-cream">{s.title}</span>
                    <code className="block text-xs text-muted">/serie/{s.slug}</code>
                    {s.owner_name && <span className="block text-xs text-muted md:hidden">{s.owner_name}</span>}
                  </Link>
                </td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {s.owner_name ? (
                    <>
                      {s.owner_name}
                      {s.owner_kind === "couple" && <span className="text-muted"> · casal</span>}
                    </>
                  ) : (
                    <span className="text-muted">Sem dono</span>
                  )}
                </td>
                <td className="px-4 py-3">{s.published ? <Badge tone="rose">Publicada</Badge> : <Badge>Rascunho</Badge>}</td>
                <td className="px-4 py-3 text-right text-cream">
                  {s.published_stories ?? 0} / {s.total_stories}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
