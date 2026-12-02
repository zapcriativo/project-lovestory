import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { StoryCover } from "@/components/story-cover";
import { Badge, buttonStyles } from "@/components/ui";
import { formatReleaseDate } from "@/lib/format";

export const metadata: Metadata = { title: "Admin" };

export default async function AdminHome() {
  const supabase = await createClient();
  const { data: stories } = await supabase.from("story_catalog").select("*").order("created_at", { ascending: false });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-serif text-3xl text-cream">Novelinhas</h1>
        <div className="flex gap-2">
          <Link href="/admin/gerar" className={buttonStyles.outline}>
            Gerar com IA
          </Link>
          <Link href="/admin/historias/nova" className={buttonStyles.primary}>
            Nova novelinha
          </Link>
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-line/60">
        <table className="w-full text-sm">
          <thead className="bg-wine text-left text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Título</th>
              <th className="hidden px-4 py-3 md:table-cell">Plano</th>
              <th className="px-4 py-3">Status</th>
              <th className="hidden px-4 py-3 md:table-cell">Capítulos</th>
              <th className="hidden px-4 py-3 lg:table-cell">Próximo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/50 bg-plum/60">
            {(stories ?? []).map((s) => (
              <tr key={s.id} className="hover:bg-wine/60">
                <td className="px-4 py-3">
                  <Link href={`/admin/historias/${s.id}`} className="flex items-center gap-3">
                    <StoryCover story={s} showTitle={false} className="w-10 shrink-0 rounded-md" sizes="40px" />
                    <span className="font-medium text-cream">{s.title}</span>
                  </Link>
                </td>
                <td className="hidden px-4 py-3 md:table-cell">{s.tier === "premium" ? <Badge tone="amber">Premium</Badge> : "Grátis"}</td>
                <td className="px-4 py-3">
                  {s.status === "draft" ? <Badge>Rascunho</Badge> : s.is_complete ? "Completa" : "Em publicação"}
                </td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {s.published_chapters}/{s.total_chapters}
                </td>
                <td className="hidden px-4 py-3 text-muted lg:table-cell">{s.next_publish_at ? formatReleaseDate(s.next_publish_at) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
