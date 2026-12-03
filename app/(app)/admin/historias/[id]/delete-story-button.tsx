"use client";

import { deleteStory } from "@/lib/actions/admin";

export function DeleteStoryButton({ id, title }: { id: string; title: string }) {
  return (
    <form
      action={deleteStory}
      onSubmit={(e) => {
        if (!window.confirm(`Excluir "${title}"? Apaga texto, narração, mídias, progresso e bibliotecas. Não dá para desfazer.`)) e.preventDefault();
      }}
      className="border-t border-line/60 pt-6"
    >
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="text-sm text-muted underline-offset-2 hover:text-rose hover:underline">
        Excluir história (apaga texto, mídia, progresso e bibliotecas)
      </button>
    </form>
  );
}
