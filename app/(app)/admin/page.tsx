import type { Metadata } from "next";
import Link from "next/link";
import { getAdminStoryList } from "@/lib/data";
import { StoryCover } from "@/components/story-cover";
import { IntensityFlames } from "@/components/story-badges";
import { Badge, buttonStyles } from "@/components/ui";
import { formatReleaseDate } from "@/lib/format";
import { languageBadgeCodes, shortCode } from "@/components/admin-translations";
import { durationLabel, intensityOf, launchLabel } from "@/components/story-meta";
import { DeleteStoryButton } from "./historias/[id]/delete-story-button";

export const metadata: Metadata = { title: "Admin" };

export default async function AdminHome() {
  const stories = await getAdminStoryList();
  const now = new Date();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl text-cream">Histórias</h1>
        <div className="flex gap-2">
          <Link href="/admin/gerar" className={buttonStyles.outline}>
            Gerar com IA
          </Link>
          <Link href="/admin/historias/nova" className={buttonStyles.primary}>
            Nova história
          </Link>
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-line/60">
        <table className="w-full text-sm">
          <thead className="bg-wine text-left text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Título</th>
              <th className="hidden px-4 py-3 md:table-cell">Grátis</th>
              <th className="hidden px-4 py-3 md:table-cell">Intensidade</th>
              <th className="px-4 py-3">Status</th>
              <th className="hidden px-4 py-3 md:table-cell">Duração</th>
              <th className="hidden px-4 py-3 lg:table-cell">Lançamento</th>
              <th className="px-4 py-3">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/50 bg-plum/60">
            {!stories?.length && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted">
                  Nenhuma história ainda. Crie uma ou gere com IA.
                </td>
              </tr>
            )}
            {(stories ?? []).map((s) => (
              <tr key={s.id} className="hover:bg-wine/60">
                <td className="px-4 py-3">
                  <Link href={`/admin/historias/${s.id}`} className="flex items-center gap-3">
                    <StoryCover story={s} showTitle={false} className="w-10 shrink-0 rounded-md" sizes="40px" />
                    <span className="min-w-0">
                      <span className="block font-medium text-cream">{s.title}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1" aria-label={`Idiomas com texto: ${languageBadgeCodes(s.original_language, s.translated_languages).join(", ")}`}>
                        {languageBadgeCodes(s.original_language, s.translated_languages).map((code, i) => (
                          <span
                            key={code}
                            title={i === 0 ? `Idioma original: ${code}` : `Traduzida: ${code}`}
                            className={i === 0 ? "rounded border border-rose/50 px-1.5 text-[10px] font-semibold text-rose" : "rounded border border-line px-1.5 text-[10px] font-medium text-muted"}
                          >
                            {shortCode(code)}
                          </span>
                        ))}
                      </span>
                      {(s.always_free || s.is_free_now || intensityOf(s.tags)) && (
                        <span className="mt-1 flex flex-wrap items-center gap-1 md:hidden">
                          <IntensityFlames tags={s.tags} withLabel size="xs" />
                          {s.always_free && <Badge tone="lilac">Sempre grátis</Badge>}
                          {s.is_free_now && <Badge tone="amber">Grátis do mês</Badge>}
                        </span>
                      )}
                    </span>
                  </Link>
                </td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {s.always_free || s.is_free_now ? (
                    <span className="flex flex-wrap gap-1">
                      {s.always_free && <Badge tone="lilac">Sempre grátis</Badge>}
                      {s.is_free_now && <Badge tone="amber">Do mês, agora</Badge>}
                    </span>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {intensityOf(s.tags) ? <IntensityFlames tags={s.tags} withLabel size="xs" /> : <span className="text-muted">—</span>}
                </td>
                <td className="px-4 py-3">
                  {s.status === "draft" ? (
                    <Badge>Rascunho</Badge>
                  ) : !s.publish_at ? (
                    <Badge tone="amber">Sem data</Badge>
                  ) : new Date(s.publish_at) <= now ? (
                    <span className="whitespace-nowrap">
                      <Badge tone="rose">No ar</Badge>
                    </span>
                  ) : (
                    <span className="flex flex-col items-start gap-1">
                      <Badge tone="amber">Agendada</Badge>
                      <span className="whitespace-nowrap text-xs text-muted">{launchLabel(s.publish_at)}</span>
                    </span>
                  )}
                </td>
                <td className="hidden px-4 py-3 text-muted md:table-cell">
                  {s.word_count ? `${durationLabel(s)} · ${s.word_count.toLocaleString("pt-BR")} palavras` : "Sem texto"}
                  {s.has_narration ? " · narrada" : ""}
                </td>
                <td className="hidden px-4 py-3 text-muted lg:table-cell">{s.publish_at ? formatReleaseDate(s.publish_at) : "—"}</td>
                <td className="px-4 py-3 text-right">
                  {s.status === "draft" && <DeleteStoryButton id={s.id} title={s.title} compact />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
