import type { Metadata } from "next";
import Link from "next/link";
import { characterAvatarUrl, getAdminCategories, getAdminCharacters, getGenerationOverview, getLanguages } from "@/lib/data";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { textModelOptions } from "@/lib/ai/models";
import { formatReleaseDate } from "@/lib/format";
import { Badge, FormMessage } from "@/components/ui";
import { CHOOSABLE_TAG_KINDS } from "@/lib/ai/tags";
import { GenerateForm } from "./generate-form";

export const metadata: Metadata = { title: "Gerar com IA" };

const statusLabel = { running: "Gerando", paused: "Pausada", done: "Pronta para revisar", failed: "Falhou", canceled: "Cancelada" } as const;

export default async function GeneratePage() {
  const [characters, categories, languages] = await Promise.all([getAdminCharacters(), getAdminCategories(), getLanguages({ enabledOnly: true })]);
  const { tagRows, jobs } = await getGenerationOverview(CHOOSABLE_TAG_KINDS);

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
      <div className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="font-serif text-3xl text-cream">Gerar história com IA</h1>
          <p className="text-muted">
            Informe o tema, o contexto e a duração. A IA cria título, chamada, sinopse, tags, capa e o texto completo, com imagem de cena,
            narração (uma voz só, a da narradora) e som ambiente se você quiser. Tudo fica como <strong className="text-cream">rascunho</strong>{" "}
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
          intimateEditModel={veniceModels.intimateEdit()}
          sceneImageModel={veniceModels.sceneImage()}
          ttsModel={veniceModels.tts()}
          categories={categories.map((c) => ({ id: c.id, name: c.name, published: c.published, briefTheme: c.brief_theme, briefContext: c.brief_context }))}
          languages={languages.map((l) => ({ code: l.code, name: l.name, nativeName: l.native_name }))}
          tags={(tagRows ?? []).map((t) => ({ slug: t.slug, name: t.name, kind: t.kind as "representation" | "style" }))}
          characters={characters
            .filter((c) => c.kind === "individual")
            .map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status, stories: c.published_stories ?? 0, avatarUrl: characterAvatarUrl(c.avatar_path) }))}
        />
        <p className="text-xs text-muted">
          Outros modelos: capa e avatares <code>{veniceModels.image()}</code> · imagem de cena <code>{veniceModels.sceneImage()}</code> · cena de sexo{" "}
          <code>{veniceModels.intimateEdit()}</code> · voz <code>{veniceModels.tts()}</code> (
          {veniceModels.ttsVoice()}) · som <code>{veniceModels.sfx()}</code>. Troque no .env.local.
        </p>
        <p className="text-xs text-muted">
          Imagens íntimas: partem dos avatares com o Seedream de edição mais barato (<code>seedream-v4-edit</code> com os 2 avatares, com ou sem pose de
          referência; <code>seedream-v5-5-edit</code> só com 1 imagem base). Sem avatar, ou com alguém com menos de 21 anos, a imagem é gerada do zero no <code>seedream-v5-5</code>. Se vier borrada,
          bloqueada ou com erro, refazemos no <code>qwen-image-3-pro</code>.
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
