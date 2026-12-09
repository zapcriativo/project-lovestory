"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setLanguageEnabled, updateLanguage } from "@/lib/actions/languages";
import { Badge, buttonStyles, Field, FormMessage } from "@/components/ui";

export type LanguageView = { code: string; name: string; nativeName: string; ttsLanguage: string; enabled: boolean; sortOrder: number; isDefault: boolean };

/** Uma linha da lista de idiomas: ativar/desativar (o padrão fica travado) e editar nomes, código de voz e ordem. */
export function LanguageRow({ language: l }: { language: LanguageView }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  function toggle() {
    setMessage(null);
    start(async () => {
      const r = await setLanguageEnabled(l.code, !l.enabled);
      if (r.ok) router.refresh();
      else setMessage({ error: r.error });
    });
  }

  function save(formData: FormData) {
    setMessage(null);
    start(async () => {
      const r = await updateLanguage(formData);
      if (r.ok) {
        setMessage({ success: "Salvo." });
        setEditing(false);
        router.refresh();
      } else setMessage({ error: r.error });
    });
  }

  return (
    <li className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-40 flex-1">
          <p className="font-medium text-cream">
            {l.name}{l.nativeName !== l.name && <span className="font-normal text-muted"> · {l.nativeName}</span>}
          </p>
          <p className="text-xs text-muted">
            código <code className="text-cream">{l.code}</code> · voz (TTS) <code className="text-cream">{l.ttsLanguage}</code> · ordem {l.sortOrder}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {l.isDefault && <Badge tone="lilac">Padrão</Badge>}
          <Badge tone={l.enabled ? "rose" : "muted"}>{l.enabled ? "Ativo" : "Desativado"}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing} aria-label={`Editar ${l.name}`} className={buttonStyles.ghost}>
            {editing ? "Fechar" : "Editar"}
          </button>
          <button
            type="button"
            onClick={toggle}
            disabled={pending || l.isDefault}
            title={l.isDefault ? "O idioma padrão não pode ser desativado." : undefined}
            aria-label={`${l.enabled ? "Desativar" : "Ativar"} ${l.name}`}
            className={buttonStyles.outline}
          >
            {l.isDefault ? "Sempre ativo" : l.enabled ? "Desativar" : "Ativar"}
          </button>
        </div>
      </div>

      {editing && (
        <form action={save} className="grid gap-3 border-t border-line/50 pt-4 sm:grid-cols-2">
          <input type="hidden" name="code" value={l.code} />
          <Field label="Nome (em português)" name="name" defaultValue={l.name} required maxLength={60} />
          <Field label="Nome no próprio idioma" name="native_name" defaultValue={l.nativeName} required maxLength={60} />
          <Field label="Código de voz (TTS)" name="tts_language" defaultValue={l.ttsLanguage} required hint="Enviado ao serviço de voz, ex.: pt-BR, en, es-ES." />
          <Field label="Ordem" name="sort_order" type="number" defaultValue={l.sortOrder} hint="Menor aparece primeiro no seletor." />
          <div className="sm:col-span-2">
            <button type="submit" disabled={pending} className={buttonStyles.primary}>
              {pending ? "Salvando…" : "Salvar idioma"}
            </button>
          </div>
        </form>
      )}

      <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>
    </li>
  );
}
