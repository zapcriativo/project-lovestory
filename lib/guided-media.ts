import "server-only";
import { sql } from "drizzle-orm";
import { withViewer, type Tx } from "@/lib/db/client";
import { isSafePath, storage } from "@/lib/storage";

/** TTL das URLs assinadas do Prazer Guiado: uma sessão de até 45 min com folga (3 horas). */
export const GUIDED_SIGNED_URL_TTL_SECONDS = 3 * 60 * 60;

/**
 * URLs assinadas de `guided-media/` (ilustrações dos atos, áudio das falas, músicas).
 *
 * A REGRA DE ACESSO VIVE NO BANCO: antes de assinar, pergunta `public.readable_guided_media(paths)` numa transação com o
 * papel da pessoa (`withViewer`):
 *  - admin: tudo que algum ato, fala ou música referencia (publicado ou não);
 *  - adulta com Premium (assinatura ou concessão): o que está publicado;
 *  - adulta sem Premium, SÓ na transação que acabou de registrar a sua sessão grátis (`signGuidedMediaIn`): o que está publicado;
 *  - adulta sem Premium, de resto: só o áudio das introduções publicadas;
 *  - o resto: nada.
 * Arquivo não permitido simplesmente não entra no resultado. Visitante (`viewerId` nulo) nunca recebe nada e nem consulta
 * o banco. Qualquer falha na checagem nega.
 */
/** Dos caminhos dados, os que a pessoa da transação `tx` pode ler (`readable_guided_media`). Lança se a checagem falhar. */
export async function readableGuidedPaths(tx: Tx, paths: string[]): Promise<string[]> {
  const unique = [...new Set(paths)].filter((p) => typeof p === "string" && isSafePath(p));
  if (!unique.length) return [];
  const { rows } = await tx.execute<{ path: string }>(
    sql`select p as path from public.readable_guided_media(array[${sql.join(
      unique.map((p) => sql`${p}`),
      sql`, `,
    )}]::text[]) as p`,
  );
  const allowed = new Set(rows.map((r) => r.path));
  return unique.filter((p) => allowed.has(p));
}

/**
 * Igual a `signGuidedMediaFor`, mas DENTRO de uma transação já aberta (a que acabou de registrar a sessão: é a única em que a
 * conta grátis enxerga os arquivos completos, `guided_free_delivering()`) e ESTRITO: falha na checagem ou na assinatura lança em vez de devolver vazio,
 * para quem chama desfazer a transação (a cota da sessão grátis só é gasta se o roteiro chegar assinado).
 */
export async function signGuidedMediaIn(tx: Tx, paths: string[], ttlSeconds = GUIDED_SIGNED_URL_TTL_SECONDS): Promise<Map<string, string>> {
  const permitted = await readableGuidedPaths(tx, paths);
  if (!permitted.length) return new Map();
  return storage("guided-media").signedUrls(permitted, ttlSeconds);
}

export async function signGuidedMediaFor(
  viewerId: string | null,
  paths: string[],
  ttlSeconds = GUIDED_SIGNED_URL_TTL_SECONDS,
): Promise<Map<string, string>> {
  const unique = [...new Set(paths)].filter((p) => typeof p === "string" && isSafePath(p));
  if (!viewerId || !unique.length) return new Map();

  let permitted: string[];
  try {
    permitted = await withViewer(viewerId, (tx) => readableGuidedPaths(tx, unique));
  } catch (e) {
    console.error("[guided-media] checagem de acesso falhou; nada será assinado:", e instanceof Error ? e.message : e);
    return new Map();
  }

  if (!permitted.length) return new Map();
  try {
    return await storage("guided-media").signedUrls(permitted, ttlSeconds);
  } catch (e) {
    console.error("[guided-media] não foi possível assinar as URLs:", e instanceof Error ? e.message : e);
    return new Map();
  }
}
