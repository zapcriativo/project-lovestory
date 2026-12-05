import type { Metadata } from "next";
import { getActReferencesForAdmin } from "@/lib/data";
import { ACT_GROUP_LABELS, type ActGroup } from "@/lib/ai/acts";
import { ActsManager } from "./acts-manager";

export const metadata: Metadata = { title: "Atos e posições" };

export default async function AdminActsPage() {
  const acts = await getActReferencesForAdmin();
  const groups = (Object.keys(ACT_GROUP_LABELS) as ActGroup[])
    .map((g) => ({ id: g, label: ACT_GROUP_LABELS[g], acts: acts.filter((a) => a.group === g) }))
    .filter((g) => g.acts.length > 0);

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-3xl text-cream">Atos e posições</h1>
      <div className="space-y-3 text-sm text-muted">
        <p>
          As imagens de cada ato servem só de referência da <strong className="text-cream">posição dos corpos</strong> para gerar e editar imagens íntimas. A IA não copia rosto, corpo, roupa nem cenário.
        </p>
        <p role="note" className="rounded-lg border border-amber/60 bg-amber/10 px-4 py-3 font-medium text-amber">
          Use desenhos, manequins 3D ou bonecos de pose. Não use fotos de pessoas reais.
        </p>
      </div>
      <ActsManager groups={groups} />
    </div>
  );
}
