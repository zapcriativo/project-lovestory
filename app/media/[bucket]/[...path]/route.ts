import { PUBLIC_BUCKETS, isSafePath, storage, type StorageBucketName } from "@/lib/storage";

/**
 * Entrega pública, somente leitura, das capas (`covers`) e das fotos de personagem (`character-avatars`).
 * O bucket S3 é privado, então o app serve estes arquivos. `story-media` (áudio, imagens íntimas, modo Ouvir,
 * música) NUNCA passa por aqui: só por URL assinada depois da checagem de acesso no banco (lib/story-media.ts).
 *
 * Qualquer coisa fora do combinado responde 404 (bucket desconhecido ou não público, caminho com `..`, barra
 * escondida, arquivo que não é imagem), sem dizer se o arquivo existe.
 */

type Ctx = { params: Promise<{ bucket: string; path: string[] }> };

const NOT_FOUND = () => new Response("Não encontrado.", { status: 404, headers: { "Cache-Control": "no-store" } });
// Nome gerado pelo app: `<id>/<Date.now()>.<ext>`. Nunca é regravado, então o conteúdo nunca muda.
const VERSIONED_NAME = /^\d{10,}\.(webp|png|jpe?g)$/;

function resolve(bucket: string, segments: string[]): { bucket: StorageBucketName; path: string } | null {
  if (!(PUBLIC_BUCKETS as readonly string[]).includes(bucket)) return null;
  // `%2F` decodificado vira "/" dentro do segmento: também recusado.
  if (!segments.length || segments.some((s) => s === "" || s === "." || s === ".." || s.includes("/") || s.includes("\\"))) return null;
  const path = segments.join("/");
  if (!isSafePath(path)) return null;
  return { bucket: bucket as StorageBucketName, path };
}

function baseHeaders(path: string, contentType: string, etag: string | null, lastModified: Date | null): Headers {
  const h = new Headers();
  h.set("Content-Type", contentType);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Accept-Ranges", "bytes");
  h.set("Cache-Control", VERSIONED_NAME.test(path.split("/").pop() ?? "") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
  if (etag) h.set("ETag", etag);
  if (lastModified) h.set("Last-Modified", lastModified.toUTCString());
  return h;
}

async function handle(request: Request, ctx: Ctx, headOnly: boolean): Promise<Response> {
  const { bucket, path: segments } = await ctx.params;
  const target = resolve(bucket, segments);
  if (!target) return NOT_FOUND();
  const files = storage(target.bucket);

  const head = await files.head(target.path);
  if (head.error) return new Response("Erro ao ler o arquivo.", { status: 502, headers: { "Cache-Control": "no-store" } });
  const meta = head.data;
  if (!meta || !meta.contentType.startsWith("image/")) return NOT_FOUND();

  const headers = baseHeaders(target.path, meta.contentType, meta.etag, meta.lastModified);
  const ifNoneMatch = request.headers.get("if-none-match");
  if (meta.etag && ifNoneMatch && ifNoneMatch.split(",").some((t) => t.trim() === meta.etag || t.trim() === `W/${meta.etag}`)) {
    return new Response(null, { status: 304, headers });
  }
  if (headOnly) {
    headers.set("Content-Length", String(meta.size));
    return new Response(null, { status: 200, headers });
  }

  const range = request.headers.get("range") ?? undefined;
  const read = await files.read(target.path, range);
  if (read.error) {
    if (read.error.message === "range") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${meta.size}` } });
    return new Response("Erro ao ler o arquivo.", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  if (!read.data) return NOT_FOUND();
  if (read.data.contentLength !== null) headers.set("Content-Length", String(read.data.contentLength));
  if (read.data.contentRange) headers.set("Content-Range", read.data.contentRange);
  return new Response(read.data.body, { status: read.data.status, headers });
}

export async function GET(request: Request, ctx: Ctx) {
  return handle(request, ctx, false);
}

export async function HEAD(request: Request, ctx: Ctx) {
  return handle(request, ctx, true);
}
