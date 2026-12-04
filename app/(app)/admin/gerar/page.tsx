import type { Metadata } from "next";
import Link from "next/link";
import { getAdminCharacters } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { textModelOptions } from "@/lib/ai/models";
import { formatReleaseDate } from "@/lib/format";
import { Badge, FormMessage } from "@/components/ui";
import { CHOOSABLE_TAG_KINDS } from "@/lib/ai/tags";
import { GenerateForm } from "./generate-form";

export const metadata: Metadata = { title: "Gerar com IA" };

const statusLabel = { running: "Gerando", paused: "Pausada", done: "Pronta para revisar", failed: "Falhou", canceled: "Cancelada" } as const;

export default async function GeneratePage() {
  const supabase = await createClient();
  const characters = await getAdminCharacters();
  const { data: tagRows } = await supabase
    .from("tags")
    .select("slug, name, kind")
    .in("kind", [...CHOOSABLE_TAG_KINDS])
    .order("sort_order");
  const { data: jobs } = await supabase
    .from("generation_jobs")
    .select("id, theme, status, created_at, cost_usd, settings, stories(title)")
    .order("created_at", { ascending: false })
    .limit(10);

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
      <div className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="font-serif text-3xl text-cream">Gerar história com IA</h1>
          <p className="text-muted">
            Informe o tema, o contexto e a duração. A IA cria título, chamada, sinopse, tags, capa e o texto completo, com imagem de cena,
            narração (uma voz por personagem) e som ambiente se você quiser. Tudo fica como <strong className="text-cream">rascunho</strong>{" "}
            para revisar antes de publicar.
          </p>
        </div>
        {!veniceEnabled() && <FormMessage error="Defina VENICE_API_KEY no .env.local para ativar a geração." />}
        <GenerateForm
          enabled={veniceEnabled()}
          ambientSeconds={veniceModels.sfxSeconds()}
          textModels={textModelOptions(veniceModels.text())}
          defaultTextModel={veniceModels.text()}
          imageModel={veniceModels.image()}
          intimateImageModel={veniceModels.intimateImage()}
          ttsModel={veniceModels.tts()}
          tags={(tagRows ?? []).map((t) => ({ slug: t.slug, name: t.name, kind: t.kind as "representation" | "style" }))}
          characters={characters
            .filter((c) => c.kind === "individual")
            .map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status, stories: c.published_stories ?? 0 }))}
        />
        <p className="text-xs text-muted">
          Outros modelos: imagem <code>{veniceModels.image()}</code> · imagem íntima <code>{veniceModels.intimateImage()}</code> · voz <code>{veniceModels.tts()}</code> (
          {veniceModels.ttsVoice()}) · som <code>{veniceModels.sfx()}</code>. Troque no .env.local.
        </p>
      </div>

      <aside className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-muted">Gerações recentes</h2>
        {(jobs ?? []).length === 0 && <p className="text-sm text-muted">Nenhuma ainda.</p>}
        <ul className="space-y-2">
          {(jobs ?? []).map((j) => {
            const story = j.stories as unknown as { title: string } | null;
            return (
              <li key={j.id}>
                <Link href={`/admin/gerar/${j.id}`} className="block space-y-1 rounded-xl border border-line/60 bg-plum p-3 hover:border-rose/50">
                  <p className="truncate text-sm text-cream">{story?.title ?? j.theme}</p>
                  <p className="truncate text-xs text-muted">{(j.settings as { textModel?: string } | null)?.textModel ?? "—"}</p>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted">
                    <Badge tone={j.status === "done" ? "rose" : j.status === "failed" ? "amber" : "muted"}>{statusLabel[j.status]}</Badge>
                    <span>{formatReleaseDate(j.created_at)}</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
