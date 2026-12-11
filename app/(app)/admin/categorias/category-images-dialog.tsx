"use client";

import { estimateCategoryImages, generateCategoryImages } from "@/lib/actions/admin-categories";
import { BulkImagesDialog } from "@/components/admin-bulk-images-dialog";

/** Gerar capas de categoria com IA (3:4, gouache): usa o diálogo genérico `BulkImagesDialog`. `ids` null = todas. */
export function CategoryImagesDialog({
  ids,
  scopeLabel,
  allowOnlyMissing,
  onClose,
}: {
  ids: string[] | null;
  scopeLabel: string;
  allowOnlyMissing: boolean;
  onClose: () => void;
}) {
  return (
    <BulkImagesDialog
      ids={ids}
      title="Gerar imagens com IA"
      description="Capa 3:4 em gouache para:"
      scopeLabel={scopeLabel}
      nounPlural="categorias"
      onlyMissingLabel="Só categorias sem imagem"
      allowOnlyMissing={allowOnlyMissing}
      onClose={onClose}
      estimate={async (scope, onlyMissing) => {
        const r = await estimateCategoryImages({ ...(scope ? { categoryIds: scope } : {}), onlyMissing });
        if (!r.ok) return r;
        return { ok: true, model: r.model, perItemUsd: r.perCategoryUsd, worstCasePerItemUsd: r.worstCasePerCategoryUsd, items: r.items, count: r.count, totalUsd: r.totalUsd };
      }}
      generateOne={(item, onlyMissing) => generateCategoryImages({ categoryIds: [item.id], onlyMissing, confirmedCostUsd: item.costUsd })}
    />
  );
}
