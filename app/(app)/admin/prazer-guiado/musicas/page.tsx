import type { Metadata } from "next";
import { getGuidedAdminOverview } from "@/lib/data";
import { MusicPanel } from "../music-panel";

export const metadata: Metadata = { title: "Músicas · Prazer Guiado" };
export const maxDuration = 300;

export default async function GuidedMusicPage() {
  const o = await getGuidedAdminOverview();
  return (
    <MusicPanel
      items={o.music.map((m) => ({ id: m.id, title: m.title, prompt: m.prompt, seconds: m.seconds, published: m.published, generating: m.generating, audioUrl: m.audioUrl }))}
    />
  );
}
