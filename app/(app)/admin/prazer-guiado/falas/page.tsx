import type { Metadata } from "next";
import { getGuidedAdminPool } from "@/lib/data";
import { GUIDED_POOL_KINDS } from "@/lib/guided/options";
import { GUIDED_INTRO_EXAMPLE } from "@/lib/guided/prompts";
import { LinesPanel } from "../lines-panel";

export const metadata: Metadata = { title: "Falas gerais · Prazer Guiado" };
export const maxDuration = 300;

export default async function GuidedPoolPage() {
  const lines = await getGuidedAdminPool();
  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted">
        Falas que não pertencem a um ato: introdução, transição entre atos, final e falas de brinquedo (a narradora usa quando o casal tem o brinquedo e o ato combina), preenchimento (“continuar”, tocadas entre as instruções) e as ditas ao pular para o próximo. A introdução é a única parte que contas sem Premium ouvem.
      </p>
      <LinesPanel actId={null} lines={lines} kinds={GUIDED_POOL_KINDS} introExample={GUIDED_INTRO_EXAMPLE} />
    </div>
  );
}
