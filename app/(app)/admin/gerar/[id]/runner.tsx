"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { runGenerationStep } from "@/lib/actions/generation";

const WAIT_MS = 5000;

/** Dirige a geração: pede um passo por vez enquanto a página está aberta. */
export function GenerationRunner({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [status, setStatus] = useState("Gerando…");
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (!active.current) return;
      try {
        const outcome = await runGenerationStep(jobId);
        if (!active.current) return;
        router.refresh();
        if (outcome.state === "advanced") {
          setStatus("Gerando…");
          timer = setTimeout(tick, 300);
        } else if (outcome.state === "waiting") {
          setStatus("Aguardando a Venice…");
          timer = setTimeout(tick, WAIT_MS);
        } else {
          active.current = false;
        }
      } catch {
        // Queda de rede ou timeout: tenta de novo; o passo é retomado de onde parou.
        setStatus("Conexão instável, tentando de novo…");
        timer = setTimeout(tick, WAIT_MS);
      }
    };
    tick();

    return () => {
      active.current = false;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, router]);

  return (
    <p className="flex items-center gap-2 text-sm text-cream" role="status">
      <span className="size-2 animate-pulse rounded-full bg-rose" aria-hidden />
      {status} <span className="text-muted">Mantenha esta página aberta; se fechar, ao voltar a geração continua.</span>
    </p>
  );
}
