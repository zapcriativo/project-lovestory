import { getAdminTaxonomyTranslations, getLanguages } from "@/lib/data";
import { veniceEnabled } from "@/lib/venice/client";
import { taxonomyValues, type TaxonomyKind } from "@/components/admin-translations";
import { TaxonomyTranslations } from "@/components/admin-taxonomy-translations";

/** Painel "Traduções" de um registro (carrega idiomas ativos e traduções salvas; o idioma padrão é o original). */
export async function TaxonomyTranslationsPanel({ kind, id, compact = false }: { kind: TaxonomyKind; id: string; compact?: boolean }) {
  const [languages, rows] = await Promise.all([getLanguages({ enabledOnly: true }), getAdminTaxonomyTranslations(kind, id)]);
  const initial = Object.fromEntries(rows.map((r) => [r.language, taxonomyValues(kind, r as Record<string, unknown>)]));
  return (
    <TaxonomyTranslations
      kind={kind}
      id={id}
      languages={languages.filter((l) => !l.is_default).map((l) => ({ code: l.code, name: l.name }))}
      initial={initial}
      veniceEnabled={veniceEnabled()}
      compact={compact}
    />
  );
}
