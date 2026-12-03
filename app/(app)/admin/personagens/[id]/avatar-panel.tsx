"use client";

/* eslint-disable @next/next/no-img-element -- prévias em data URL */
import { useActionState, useState, useTransition } from "react";
import { generateCharacterAvatars, saveGeneratedCharacterAvatar, uploadCharacterAvatar } from "@/lib/actions/admin-characters";
import { buttonStyles, cx, FormMessage, Icon } from "@/components/ui";

export function AvatarPanel({ characterId, veniceEnabled }: { characterId: string; veniceEnabled: boolean }) {
  const [uploadState, uploadAction, uploading] = useActionState(uploadCharacterAvatar, null);
  const [images, setImages] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  const generate = () =>
    start(async () => {
      setMessage(null);
      setSelected(null);
      const result = await generateCharacterAvatars(characterId);
      if ("error" in result) {
        setImages([]);
        setMessage({ error: result.error });
      } else {
        setImages(result.images);
      }
    });

  const save = () =>
    start(async () => {
      if (selected === null) return;
      const result = await saveGeneratedCharacterAvatar(characterId, images[selected]);
      setMessage(result);
      if (result?.success) setImages([]);
    });

  return (
    <div className="space-y-5 rounded-xl border border-line/60 bg-plum p-4">
      <form action={uploadAction} className="space-y-2">
        <input type="hidden" name="character_id" value={characterId} />
        <label htmlFor="avatar-file" className="block text-sm font-medium text-cream">
          Enviar foto de perfil
        </label>
        <input
          id="avatar-file"
          type="file"
          name="file"
          accept="image/png,image/jpeg,image/webp"
          className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-wine-soft file:px-3 file:py-1.5 file:text-cream"
        />
        <button type="submit" disabled={uploading} className={cx(buttonStyles.outline, "w-full py-2 text-sm")}>
          {uploading ? "Enviando…" : "Enviar"}
        </button>
        <FormMessage error={uploadState?.error} success={uploadState?.success} />
      </form>

      <div className="space-y-2 border-t border-line/60 pt-4">
        <p className="flex items-center gap-2 text-sm font-medium text-cream">
          <Icon name="sparkle" className="size-4 text-amber" /> Gerar com Venice AI
        </p>
        <p className="text-xs text-muted">Usa a aparência cadastrada (no casal, a dos dois membros). Salve o formulário antes se mudou o visual.</p>
        <button type="button" onClick={generate} disabled={!veniceEnabled || pending} className={cx(buttonStyles.primary, "w-full py-2 text-sm")}>
          {pending && !images.length ? "Gerando…" : "Gerar 2 opções"}
        </button>
        {!veniceEnabled && <p className="text-xs text-amber">Defina VENICE_API_KEY no .env.local para ativar.</p>}
      </div>

      {images.length > 0 && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {images.map((src, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setSelected(i)}
                aria-pressed={selected === i}
                aria-label={`Opção ${i + 1}`}
                className={cx("overflow-hidden rounded-full ring-2 ring-offset-2 ring-offset-plum", selected === i ? "ring-rose" : "ring-transparent")}
              >
                <img src={src} alt={`Opção ${i + 1}`} className="aspect-square w-full object-cover" />
              </button>
            ))}
          </div>
          <button type="button" onClick={save} disabled={selected === null || pending} className={cx(buttonStyles.primary, "w-full py-2 text-sm")}>
            Usar esta foto
          </button>
        </div>
      )}
      <FormMessage error={message?.error} success={message?.success} />
    </div>
  );
}
