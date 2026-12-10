"use client";
/* eslint-disable @next/next/no-img-element -- imagens assinadas/temporárias e prévias em data URL. */

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { estimateGuidedActImage, generateGuidedActImage, saveGuidedActImage, uploadGuidedActImage } from "@/lib/actions/admin-guided";
import { buttonStyles, FormMessage } from "@/components/ui";
import { CostAction, Panel, usd } from "./admin-parts";

/** Ilustração do ato: gera 2 variantes para escolher (nada é gravado até escolher) ou envia uma imagem. */
export function ImagePanel({ actId, imageUrl }: { actId: string; imageUrl: string | null }) {
  const router = useRouter();
  const [variants, setVariants] = useState<string[]>([]);
  const [current, setCurrent] = useState(imageUrl);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const choose = (dataUrl: string) => {
    setError(null);
    start(async () => {
      const r = await saveGuidedActImage(actId, dataUrl);
      if (!r.ok) return setError(r.error);
      setCurrent(r.imageUrl);
      setVariants([]);
      setOk("Imagem salva.");
      router.refresh();
    });
  };

  return (
    <Panel title="Ilustração" description="Estilo fixo de desenho (traços rosa claro sobre fundo roxo escuro; imagens com fundo claro são convertidas ao salvar). A imagem aparece em tela cheia durante o ato. Escolha uma das duas variantes geradas ou envie a sua (PNG, JPG ou WEBP até 10 MB).">
      <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
        <div className="aspect-[3/4] w-56 overflow-hidden rounded-xl bg-night ring-1 ring-line">
          {current ? <img src={current} alt="Ilustração atual do ato" className="size-full object-cover" /> : <p className="flex size-full items-center justify-center p-4 text-center text-sm text-muted">Sem imagem</p>}
        </div>
        <div className="space-y-4">
          <CostAction
            label={current ? "Gerar nova imagem (2 variantes)" : "Gerar imagem (2 variantes)"}
            estimate={async () => {
              const e = await estimateGuidedActImage();
              return e.ok ? { ok: true, costUsd: e.costUsd, detail: "Duas variantes. Nada é gravado até você escolher." } : e;
            }}
            run={async () => {
              const r = await generateGuidedActImage(actId);
              if (!r.ok) return r;
              setVariants(r.images);
              return { ok: true, message: `Variantes prontas (custo ${usd(r.costUsd)}). Escolha uma abaixo.` };
            }}
          />
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              const file = fileRef.current?.files?.[0];
              if (!file) return setError("Escolha uma imagem.");
              const fd = new FormData();
              fd.set("actId", actId);
              fd.set("file", file);
              setError(null);
              start(async () => {
                const r = await uploadGuidedActImage(fd);
                if (!r.ok) return setError(r.error);
                setCurrent(r.imageUrl);
                setOk("Imagem enviada.");
                if (fileRef.current) fileRef.current.value = "";
                router.refresh();
              });
            }}
          >
            <label className="block space-y-1">
              <span className="text-sm font-medium text-cream">Enviar imagem própria</span>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-wine file:px-3 file:py-2 file:text-cream" />
            </label>
            <button type="submit" disabled={pending} className={buttonStyles.outline}>
              Enviar
            </button>
          </form>
          <FormMessage error={error} success={ok} />
        </div>
      </div>

      {variants.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-cream">Escolha a ilustração</p>
          <div className="grid grid-cols-2 gap-3 md:max-w-xl">
            {variants.map((src, i) => (
              <div key={i} className="space-y-2">
                <img src={src} alt={`Variante ${i + 1}`} className="aspect-[3/4] w-full rounded-xl object-cover ring-1 ring-line" />
                <button type="button" disabled={pending} onClick={() => choose(src)} className={buttonStyles.primary + " w-full"}>
                  Usar esta
                </button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setVariants([])} className={buttonStyles.ghost}>
            Descartar variantes
          </button>
        </div>
      )}
    </Panel>
  );
}
