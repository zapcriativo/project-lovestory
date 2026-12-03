"use client";

import { deleteCharacter } from "@/lib/actions/admin-characters";

export function DeleteCharacterButton({ id, name }: { id: string; name: string }) {
  return (
    <form
      action={deleteCharacter}
      onSubmit={(e) => {
        if (!window.confirm(`Excluir ${name}? Ela sai de todas as histórias e perde os seguidores. Não dá para desfazer.`)) e.preventDefault();
      }}
      className="border-t border-line/60 pt-6"
    >
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="text-sm text-muted underline-offset-2 hover:text-rose hover:underline">
        Excluir personagem (sai das histórias e dos seguidores)
      </button>
    </form>
  );
}
