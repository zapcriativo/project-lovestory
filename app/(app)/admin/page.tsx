import type { Metadata } from "next";
import Link from "next/link";
import { getAdminStoryList } from "@/lib/data";
import { StoryCover } from "@/components/story-cover";
import { buttonStyles } from "@/components/ui";
import { StoriesTable } from "./stories-table";

export const metadata: Metadata = { title: "Admin" };
// "Refazer capa" em lote chama a action uma história por vez a partir desta página.
export const maxDuration = 300;

export default async function AdminHome() {
  const stories = await getAdminStoryList();
  const now = new Date();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl text-cream">Histórias</h1>
        <div className="flex gap-2">
          <Link href="/admin/gerar" className={buttonStyles.outline}>
            Gerar com IA
          </Link>
          <Link href="/admin/historias/nova" className={buttonStyles.primary}>
            Nova história
          </Link>
        </div>
      </div>
      <StoriesTable
        nowIso={now.toISOString()}
        stories={(stories ?? []).map((s) => ({
          ...s,
          cover: <StoryCover story={s} showTitle={false} className="w-10 shrink-0 rounded-md" sizes="40px" />,
        }))}
      />
    </div>
  );
}
