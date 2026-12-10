import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getGuidedAdminAct } from "@/lib/data";
import { GUIDED_ACT_KINDS } from "@/lib/guided/options";
import { Icon } from "@/components/ui";
import { ActForm } from "../act-form";
import { ImagePanel } from "../image-panel";
import { LinesPanel } from "../lines-panel";

export const metadata: Metadata = { title: "Editar ato · Prazer Guiado" };
export const maxDuration = 300;

export default async function EditGuidedActPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getGuidedAdminAct(id);
  if (!data) notFound();
  const a = data.act;
  return (
    <div className="space-y-8">
      <Link href="/admin/prazer-guiado" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Atos
      </Link>
      <h2 className="font-serif text-3xl text-cream">{a.name}</h2>
      <ActForm
        initial={{
          id: a.id,
          slug: a.slug,
          name: a.name,
          phase: a.phase,
          category: a.category,
          description: a.description,
          furniture: a.furniture,
          tags: a.tags,
          toys: a.toys,
          requiredToy: a.required_toy,
          minSeconds: a.min_seconds,
          maxSeconds: a.max_seconds,
          imagePrompt: a.image_prompt,
          storyActId: a.story_act_id,
          published: a.published,
        }}
      />
      <ImagePanel actId={a.id} imageUrl={a.imageUrl} />
      <div className="space-y-2">
        <h2 className="font-serif text-2xl text-cream">Falas</h2>
        <p className="text-sm text-muted">
          Instruções abrem o {a.phase === "aquecimento" ? "passo" : a.phase === "final" ? "ato final" : "ato"}; incentivos se repetem durante. Falas novas nascem como rascunho e sem áudio. Editar o texto descarta o áudio.
        </p>
      </div>
      <LinesPanel actId={a.id} lines={data.lines} kinds={a.phase === "aquecimento" ? ["instrucao"] : GUIDED_ACT_KINDS} />
    </div>
  );
}
