import Link from "next/link";
import type { AdminLanguageRow } from "@/components/admin-translations";
import { Badge } from "@/components/ui";
import { RemoveTranslationButton } from "./remove-translation-button";

/**
 * Painel "Idiomas" da história: por idioma ativo, o original, se o texto e a narração estão prontos e se a tradução ficou
 * desatualizada (o original mudou depois dela). Os botões de gerar ficam em "Texto e mídia" e em "Vozes da narração".
 */
export function LanguagesPanel({ storyId, rows }: { storyId: string; rows: AdminLanguageRow[] }) {
  const outdated = rows.filter((r) => r.outdated);
  return (
    <section aria-labelledby="languages-title" id="idiomas" className="scroll-mt-24 space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="space-y-1">
        <h2 id="languages-title" className="font-serif text-2xl text-cream">
          Idiomas
        </h2>
        <p className="text-xs text-muted">
          Imagens, capa, ambiente, música e regras de acesso são os mesmos em todos os idiomas; só o texto, a amostra grátis e a narração mudam.
          Para gerar, use “Traduzir texto” em Texto e mídia e “Gerar narração em outros idiomas” em Vozes da narração.
        </p>
      </div>

      {outdated.length > 0 && (
        <p role="status" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-amber">
          O texto original mudou depois de {outdated.map((r) => r.name).join(", ")}. Traduza de novo ou revise e salve o texto traduzido para tirar o aviso.
        </p>
      )}

      {rows.length <= 1 ? (
        <p className="text-sm text-muted">Só há um idioma ativo. Ative ou cadastre outros em Configurações.</p>
      ) : (
        <ul className="divide-y divide-line/50 overflow-hidden rounded-lg border border-line/50">
          {rows.map((r) => (
            <li key={r.code} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
              <span className="min-w-36 flex-1">
                <span className="font-medium text-cream">{r.name}</span> <span className="text-muted">· {r.nativeName !== r.name ? `${r.nativeName} · ` : ""}{r.code}</span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {r.original && <Badge tone="lilac">Idioma original</Badge>}
                <Badge tone={r.hasText ? "rose" : "muted"}>{r.hasText ? "Texto pronto" : "Sem texto"}</Badge>
                <Badge tone={r.hasNarration ? "rose" : "muted"}>{r.hasNarration ? "Narração pronta" : "Sem narração"}</Badge>
                {r.outdated && <Badge tone="amber">Desatualizada</Badge>}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link
                  href={r.original ? `/admin/historias/${storyId}/texto` : `/admin/historias/${storyId}/texto?lang=${encodeURIComponent(r.code)}`}
                  className="text-xs text-rose hover:underline"
                  aria-label={`${r.hasText ? "Editar" : "Escrever"} o texto em ${r.name}`}
                >
                  {r.hasText ? "Editar texto" : "Escrever à mão"}
                </Link>
                {!r.original && <RemoveTranslationButton storyId={storyId} language={r.code} languageName={r.name} hasText={r.hasText} hasNarration={r.hasNarration} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
