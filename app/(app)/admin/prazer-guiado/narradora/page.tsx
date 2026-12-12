import type { Metadata } from "next";
import { getGuidedAdminOverview } from "@/lib/data";
import { getGuidedVoiceCatalog } from "@/lib/actions/admin-guided";
import { NarratorsPanel } from "../narrator-panel";

export const metadata: Metadata = { title: "Narradora · Prazer Guiado" };
export const maxDuration = 300;

export default async function GuidedNarratorPage() {
  const [o, catalog] = await Promise.all([getGuidedAdminOverview(), getGuidedVoiceCatalog()]);
  return (
    <NarratorsPanel
      stale={o.linesWithStaleVoice}
      catalog={catalog}
      items={o.narrators.map((n) => ({
        id: n.id,
        name: n.name,
        description: n.description,
        visual: n.visual,
        voice: n.voice,
        tts_model: n.tts_model,
        speed: n.speed,
        avatarUrl: n.avatarUrl,
        avatar_alt: n.avatar_alt,
        published: n.published,
        is_default: n.is_default,
      }))}
    />
  );
}
