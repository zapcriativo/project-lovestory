import type { Metadata } from "next";
import Link from "next/link";
import { getGuidedAdminOverview } from "@/lib/data";
import { buttonStyles } from "@/components/ui";
import { ActList, ConvertImagesPanel, MissingPanel, PoolSummary } from "./overview";

export const metadata: Metadata = { title: "Prazer Guiado" };
export const maxDuration = 300;

export default async function GuidedAdminPage() {
  const o = await getGuidedAdminOverview();
  const toItem = (a: (typeof o.acts)[number]) => ({
    id: a.id,
    name: a.name,
    category: a.category,
    published: a.published,
    hasImage: Boolean(a.imageUrl),
    imageUrl: a.imageUrl,
    levels: a.levels,
  });
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">
          Para uma sessão funcionar, o ato precisa estar publicado, ter imagem e falas publicadas com áudio (instrução e, nos atos, incentivo). Conta Premium: {o.acts.filter((a) => a.published).length} de {o.acts.length} publicados.
        </p>
        <Link href="/admin/prazer-guiado/novo" className={buttonStyles.primary}>
          Novo ato ou passo
        </Link>
      </div>

      <MissingPanel />

      <ConvertImagesPanel />

      <section aria-labelledby="warm-title" className="space-y-3">
        <h2 id="warm-title" className="font-serif text-2xl text-cream">
          Aquecimento
        </h2>
        <ActList items={o.acts.filter((a) => a.phase === "aquecimento").map(toItem)} others={o.acts.filter((a) => a.phase !== "aquecimento").map(toItem)} phase="aquecimento" />
      </section>

      <section aria-labelledby="acts-title" className="space-y-3">
        <h2 id="acts-title" className="font-serif text-2xl text-cream">
          Atos
        </h2>
        <ActList items={o.acts.filter((a) => a.phase === "ato").map(toItem)} others={o.acts.filter((a) => a.phase !== "ato").map(toItem)} phase="ato" />
      </section>

      <PoolSummary pool={o.pool} />

      <p className="text-xs text-muted">
        {o.linesWithoutAudio > 0 ? `${o.linesWithoutAudio} fala(s) ainda sem áudio. ` : ""}
        {o.linesOldStyle > 0 ? `${o.linesOldStyle} fala(s) no estilo antigo — gere de novo para deixar mais natural (em cada ato ou em Falas gerais, com “Substituir as falas”). ` : ""}
        {o.linesWithStaleVoice > 0 ? `${o.linesWithStaleVoice} fala(s) com a voz antiga da narradora (renarre na aba da narradora ou na edição de cada ato). ` : ""}
      </p>
    </div>
  );
}
