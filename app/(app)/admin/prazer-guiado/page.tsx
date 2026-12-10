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
  const of = (phase: (typeof o.acts)[number]["phase"]) => o.acts.filter((a) => a.phase === phase).map(toItem);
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
        <ActList items={of("aquecimento")} before={[]} after={[...of("ato"), ...of("final")]} />
      </section>

      <section aria-labelledby="acts-title" className="space-y-3">
        <h2 id="acts-title" className="font-serif text-2xl text-cream">
          Atos
        </h2>
        <p className="max-w-2xl text-sm text-muted">Na sessão a ordem é por categoria: exibição, masturbação mútua, sexo oral, posições e anal (depois do aquecimento e antes do final). O tempo de cada ato diminui nas sessões curtas.</p>
        <ActList items={of("ato")} before={of("aquecimento")} after={of("final")} />
      </section>

      <section aria-labelledby="final-title" className="space-y-3">
        <h2 id="final-title" className="font-serif text-2xl text-cream">
          Finais
        </h2>
        <p className="max-w-2xl text-sm text-muted">A sessão termina sempre em um destes (sorteado entre os publicados que a pessoa não recusou). Têm imagem, instruções e incentivos como os atos.</p>
        <ActList items={of("final")} before={[...of("aquecimento"), ...of("ato")]} after={[]} />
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
