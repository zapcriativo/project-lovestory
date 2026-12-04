import "server-only";
import { sql } from "drizzle-orm";
import { withViewer } from "@/lib/db/client";
import { isSafePath, storage } from "@/lib/storage";

/** TTL padrão das URLs assinadas de `story-media` (1 hora). */
export const SIGNED_URL_TTL_SECONDS = 60 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * URLs assinadas de `story-media` (narração, imagens, imagens íntimas, imagens do modo Ouvir, ambiente, música).
 *
 * A REGRA DE ACESSO VIVE NO BANCO: antes de assinar qualquer arquivo, pergunta `public.can_read_story_media(path)`
 * (que olha `can_read_full` da história: Premium, sempre grátis, grátis do mês na janela, ou admin) numa
 * transação com o papel da pessoa (`withViewer`). Arquivo de história que a pessoa não pode ler simplesmente
 * não entra no resultado (sem erro, sem pista). Visitante (`viewerId` nulo) nunca recebe nada, e nem consulta
 * o banco. Qualquer falha na checagem nega.
 *
 * O S3 é privado: sem URL assinada por aqui, não há como alcançar o arquivo.
 */
export async function signStoryMediaFor(viewerId: string | null, paths: string[], ttlSeconds = SIGNED_URL_TTL_SECONDS): Promise<Map<string, string>> {
  const unique = [...new Set(paths)].filter((p) => isSafePath(p) && UUID.test(p.split("/")[0] ?? ""));
  if (!viewerId || !unique.length) return new Map();

  // Uma pergunta por história (pasta), não por arquivo: a regra só depende da pasta.
  const folders = new Map<string, string>(); // pasta -> um caminho representativo
  for (const p of unique) folders.set(p.split("/")[0], p);

  let allowedFolders: Set<string>;
  try {
    allowedFolders = await withViewer(viewerId, async (tx) => {
      const allowed = new Set<string>();
      for (const [folder, sample] of folders) {
        const { rows } = await tx.execute<{ ok: boolean | null }>(sql`select public.can_read_story_media(${sample}::text) as ok`);
        if (rows[0]?.ok === true) allowed.add(folder);
      }
      return allowed;
    });
  } catch (e) {
    console.error("[story-media] checagem de acesso falhou; nada será assinado:", e instanceof Error ? e.message : e);
    return new Map();
  }

  const permitted = unique.filter((p) => allowedFolders.has(p.split("/")[0]));
  if (!permitted.length) return new Map();
  try {
    return await storage("story-media").signedUrls(permitted, ttlSeconds);
  } catch (e) {
    console.error("[story-media] não foi possível assinar as URLs:", e instanceof Error ? e.message : e);
    return new Map();
  }
}
