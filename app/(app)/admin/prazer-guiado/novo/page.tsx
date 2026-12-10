import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/ui";
import { ActForm, EMPTY_ACT } from "../act-form";

export const metadata: Metadata = { title: "Novo ato · Prazer Guiado" };

export default function NewGuidedActPage() {
  return (
    <div className="space-y-6">
      <Link href="/admin/prazer-guiado" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Atos
      </Link>
      <h2 className="font-serif text-3xl text-cream">Novo ato ou passo</h2>
      <p className="text-sm text-muted">Depois de criar, gere a imagem e as falas na própria página do ato.</p>
      <ActForm initial={EMPTY_ACT} />
    </div>
  );
}
