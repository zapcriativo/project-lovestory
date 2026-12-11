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
 * A REGRA DE ACESSO VIVE NO BANCO: antes de assinar qualquer arquivo, pergunta `public.readable_story_media(paths)`
 * (a mesma regra de `can_read_story_media`) numa transação com o papel da pessoa (`withViewer`):
 *  - acesso completo à história (Premium, sempre grátis, grátis do mês na janela, ou admin): todos os arquivos dela;
 *  - acesso de amostra (conta grátis): só as imagens COMUNS (cena e modo ouvir não íntimas) cujo parágrafo cai
 *    dentro da amostra (migration 20261216000000); íntimas, áudio e o resto, nada;
 *  - sem acesso: nada.
 * `lang`: idioma do texto em tela; a amostra grátis (que decide quais imagens saem) é recalculada por idioma sobre o texto
 * traduzido. A narração de tradução (`<story_id>/<lang>/narracao-xxxx.mp3`) segue a mesma regra do resto: só com acesso completo.
 * Arquivo que a pessoa não pode ler simplesmente não entra no resultado (sem erro, sem pista). Visitante
 * (`viewerId` nulo) nunca recebe nada, e nem consulta o banco. Qualquer falha na checagem nega.
 *
 * O S3 é privado: sem URL assinada por aqui, não há como alcançar o arquivo.
 */
export async function signStoryMediaFor(
  /** Id da conta, ou null para visitante (papel anon). */
  viewerId: string | null,
  paths: string[],
  ttlSeconds = SIGNED_URL_TTL_SECONDS,
  lang?: string | null,
): Promise<Map<string, string>> {
  const unique = [...new Set(paths)].filter((p) => isSafePath(p) && UUID.test(p.split("/")[0] ?? ""));
  if (!unique.length) return new Map();

  let permitted: string[];
  try {
    // viewerId nulo = visitante: withViewer(null) abre a transação como `anon` e o banco decide igual.
    permitted = await withViewer(viewerId, async (tx) => {
      const { rows } = await tx.execute<{ path: string }>(sql`select p as path from public.readable_story_media(array[${sql.join(
          unique.map((p) => sql`${p}`),
          sql`, `,
        )}]::text[], ${lang ?? null}::text) as p`);
      const allowed = new Set(rows.map((r) => r.path));
      return unique.filter((p) => allowed.has(p));
    });
  } catch (e) {
    console.error("[story-media] checagem de acesso falhou; nada será assinado:", e instanceof Error ? e.message : e);
    return new Map();
  }

  if (!permitted.length) return new Map();
  try {
    return await storage("story-media").signedUrls(permitted, ttlSeconds);
  } catch (e) {
    console.error("[story-media] não foi possível assinar as URLs:", e instanceof Error ? e.message : e);
    return new Map();
  }
}
