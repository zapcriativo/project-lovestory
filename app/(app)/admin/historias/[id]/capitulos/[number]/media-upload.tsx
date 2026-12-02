"use client";

import { useActionState } from "react";
import { uploadChapterAsset } from "@/lib/actions/admin";
import { buttonStyles, cx, FormMessage } from "@/components/ui";

const config = {
  narration: { label: "Enviar narração", accept: "audio/*", caption: false },
  image: { label: "Enviar imagem de cena", accept: "image/png,image/jpeg,image/webp", caption: true },
  audio: { label: "Enviar áudio de cena", accept: "audio/*", caption: true },
  ambient: { label: "Enviar som ambiente (loop)", accept: "audio/*", caption: false },
} as const;

export function MediaUpload({ chapterId, purpose }: { chapterId: string; purpose: keyof typeof config }) {
  const [state, action, pending] = useActionState(uploadChapterAsset, null);
  const c = config[purpose];
  return (
    <form action={action} className="space-y-2 border-t border-line/40 pt-3">
      <input type="hidden" name="chapter_id" value={chapterId} />
      <input type="hidden" name="purpose" value={purpose} />
      <input
        type="file"
        name="file"
        accept={c.accept}
        required
        className="block w-full text-xs text-muted file:mr-2 file:rounded-md file:border-0 file:bg-wine-soft file:px-2.5 file:py-1 file:text-cream"
      />
      {c.caption && (
        <input
          name="caption"
          placeholder="Legenda / descrição (opcional)"
          maxLength={200}
          className="w-full rounded-md border border-line bg-night px-2.5 py-1.5 text-xs text-cream"
        />
      )}
      <button type="submit" disabled={pending} className={cx(buttonStyles.outline, "w-full py-1.5 text-xs")}>
        {pending ? "Enviando…" : c.label}
      </button>
      <FormMessage error={state?.error} success={state?.success} />
    </form>
  );
}
