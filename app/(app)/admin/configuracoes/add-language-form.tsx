"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { createLanguage } from "@/lib/actions/languages";
import { parseSortOrder } from "@/components/admin-translations";
import { buttonStyles, Field, FormMessage } from "@/components/ui";

/** Cadastra um idioma novo (nasce ativo, no fim da lista). */
export function AddLanguageForm() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  function submit(formData: FormData) {
    setMessage(null);
    // Ordem vazia = no fim da lista (o campo vazio viraria 0 no servidor).
    if (parseSortOrder(String(formData.get("sort_order") ?? "")) === null) formData.delete("sort_order");
    start(async () => {
      const r = await createLanguage(formData);
      if (r.ok) {
        setMessage({ success: `Idioma ${r.code} cadastrado. Já dá para traduzir histórias para ele.` });
        formRef.current?.reset();
        router.refresh();
      } else setMessage({ error: r.error });
    });
  }

  return (
    <section aria-labelledby="add-language-title" className="space-y-3">
      <h2 id="add-language-title" className="font-serif text-2xl text-cream">
        Adicionar idioma
      </h2>
      <form ref={formRef} action={submit} className="grid gap-3 rounded-xl border border-line/60 bg-plum p-4 sm:grid-cols-2">
        <Field label="Código" name="code" required maxLength={35} placeholder="it" hint="BCP-47, ex.: it, de, fr-CA, zh-Hans." autoCapitalize="none" />
        <Field label="Nome (em português)" name="name" required maxLength={60} placeholder="Italiano" />
        <Field label="Nome no próprio idioma" name="native_name" required maxLength={60} placeholder="Italiano" />
        <Field label="Código de voz (TTS)" name="tts_language" required maxLength={16} placeholder="it" hint="Enviado ao serviço de voz (narração)." />
        <Field label="Ordem (opcional)" name="sort_order" type="number" hint="Vazio = no fim da lista." />
        <div className="flex items-end">
          <button type="submit" disabled={pending} className={buttonStyles.primary}>
            {pending ? "Cadastrando…" : "Cadastrar idioma"}
          </button>
        </div>
        <div className="sm:col-span-2" aria-live="polite">
          {message && <FormMessage error={message.error} success={message.success} />}
        </div>
      </form>
    </section>
  );
}
