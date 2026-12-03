import { redirect } from "next/navigation";

// Links antigos de capítulo (/ler/<slug>/<n>) levam ao texto único da história.
export default async function LegacyChapterRedirect({ params }: PageProps<"/ler/[slug]/[n]">) {
  const { slug } = await params;
  redirect(`/ler/${slug}`);
}
