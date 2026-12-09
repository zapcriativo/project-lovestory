import type { Metadata } from "next";
import Link from "next/link";
import { getAdminCharacters } from "@/lib/data";
import { Icon } from "@/components/ui";
import { SeriesForm } from "../series-form";

export const metadata: Metadata = { title: "Nova série" };

export default async function NewSeriesPage() {
  const characters = await getAdminCharacters();
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <Link href="/admin/series" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
          <Icon name="arrow-left" className="size-4" /> Séries
        </Link>
        <h1 className="font-serif text-3xl text-cream">Nova série</h1>
        <p className="text-sm text-muted">Primeiro os dados da série; depois de criar você escolhe as histórias e a ordem das partes.</p>
      </div>
      <SeriesForm
        owners={characters.map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status }))}
        values={{ title: "", slug: "", synopsis: "", cover_alt: "", character_id: "", published: false, sort_order: 0 }}
      />
    </div>
  );
}
