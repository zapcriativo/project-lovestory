import "server-only";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Arquivos do app (capas, fotos de personagem, mídia das histórias) num ÚNICO bucket S3-compatível
 * (Railway Bucket em produção, MinIO no dev local). Cada "bucket lógico" vira um prefixo da chave:
 * `story-media/`, `covers/`, `character-avatars/`, `act-references/` e `guided-media/`. O resto do código só fala em (bucket lógico, caminho);
 * o prefixo é aplicado aqui.
 *
 * Acesso:
 *  - O bucket S3 é PRIVADO. `covers` e `character-avatars` saem pela rota pública `app/media/...`;
 *  - `act-references` (imagens de pose dos atos, só admin) NUNCA sai por /media: só por URL assinada, depois de checar admin
 *    (`lib/data.ts` getActReferencesForAdmin) ou lida pelo servidor para a geração de imagens;
 *  - `story-media` só sai por URL assinada, e quem assina (`lib/story-media.ts`) antes pergunta ao banco,
 *    sob o papel da pessoa, se ela tem acesso completo;
 *  - `guided-media` (Prazer Guiado: ilustrações, falas e músicas) só sai por URL assinada depois de
 *    `readable_guided_media` no banco (`lib/guided-media.ts`). Este módulo NÃO decide acesso: upload/remove/list/download
 *    são para ações de admin e pipeline (que já passaram por `requireAdmin()`); `signedUrls` só para quem checou.
 *
 * Configuração por variáveis de ambiente (ver .env.example): S3_ENDPOINT, S3_REGION, S3_BUCKET,
 * S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE.
 *
 * Driver de teste em memória: só com `STORAGE_TEST_DRIVER=memory` e NUNCA em produção (a chamada lança erro). Os testes de storage de verdade rodam contra o MinIO.
 */

export type StorageResult<T = null> = { data: T; error: null } | { data: null; error: Error };

export const STORAGE_BUCKETS = ["story-media", "covers", "character-avatars", "act-references", "guided-media"] as const;
export type StorageBucketName = (typeof STORAGE_BUCKETS)[number];
/** Buckets lógicos que podem sair pela rota pública `/media`. `story-media` e `guided-media` NUNCA. */
export const PUBLIC_BUCKETS = ["covers", "character-avatars"] as const satisfies readonly StorageBucketName[];

type BucketRules = { maxBytes: number; mimes: readonly string[] };
const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
// Mesmas regras que o Supabase aplicava nos buckets (migrations 20261202, 20261205 e 20261207).
export const BUCKET_RULES: Record<StorageBucketName, BucketRules> = {
  "story-media": {
    maxBytes: 100 * 1024 * 1024,
    mimes: [...IMAGE_MIMES, "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm"],
  },
  covers: { maxBytes: 10 * 1024 * 1024, mimes: IMAGE_MIMES },
  "character-avatars": { maxBytes: 10 * 1024 * 1024, mimes: IMAGE_MIMES },
  "act-references": { maxBytes: 10 * 1024 * 1024, mimes: IMAGE_MIMES },
  // Prazer Guiado: ilustrações dos atos, áudio das falas e músicas (lib/guided-media.ts).
  "guided-media": { maxBytes: 50 * 1024 * 1024, mimes: [...IMAGE_MIMES, "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm"] },
};

type Body = Blob | Buffer | Uint8Array | ArrayBuffer;

export type StorageBucket = {
  upload(path: string, body: Body, opts?: { contentType?: string; upsert?: boolean }): Promise<StorageResult>;
  /** Apaga em lote (até 1000 por chamada ao S3; divide sozinho). Arquivo inexistente não é erro. */
  remove(paths: string[]): Promise<StorageResult>;
  /** Arquivos diretamente dentro de `prefix` (sem subpastas), em ordem de nome. `offset`/`limit` paginam. */
  list(prefix: string, opts?: { limit?: number; offset?: number }): Promise<StorageResult<{ name: string }[]>>;
  download(path: string): Promise<StorageResult<Blob>>;
  /** Cabeçalhos úteis para servir o arquivo (rota /media); `null` se não existe. */
  head(path: string): Promise<StorageResult<{ size: number; contentType: string; etag: string | null; lastModified: Date | null } | null>>;
  /** Leitura de um arquivo com suporte a `Range` (rota /media). `null` se não existe. */
  read(path: string, range?: string): Promise<StorageResult<StorageRead | null>>;
  /**
   * URLs assinadas (GET) de vários arquivos de uma vez, assinadas localmente (sem ida à rede). A URL aceita
   * `Range` (seek de áudio). Quem chama é responsável por já ter checado o acesso da pessoa.
   */
  signedUrls(paths: string[], ttlSeconds?: number): Promise<Map<string, string>>;
};

export type StorageRead = {
  body: ReadableStream<Uint8Array>;
  status: 200 | 206;
  contentType: string;
  contentLength: number | null;
  contentRange: string | null;
  etag: string | null;
  lastModified: Date | null;
};

const fail = <T = null>(message: string): StorageResult<T> => ({ data: null, error: new Error(message) });
const ok = <T>(data: T): StorageResult<T> => ({ data, error: null });

function isNotFound(e: unknown): boolean {
  const err = e as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return err?.name === "NoSuchKey" || err?.name === "NotFound" || err?.Code === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404;
}

/** Caminho relativo seguro: sem `..`, `.`, barras duplicadas, barra inicial ou caracteres de controle. */
export function isSafePath(path: string): boolean {
  if (!path || path.length > 512 || path.startsWith("/") || path.includes("\\")) return false;
  if (/[\u0000-\u001f]/.test(path)) return false;
  return path.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

async function toBytes(body: Body): Promise<Uint8Array> {
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
}

function bodySize(body: Body): number {
  if (body instanceof Blob) return body.size;
  return body.byteLength;
}

/** Valida tamanho e tipo antes de gravar (o Supabase fazia isso no bucket). */
export function validateUpload(bucket: StorageBucketName, path: string, size: number, contentType: string | undefined): string | null {
  const rules = BUCKET_RULES[bucket];
  if (!rules) return "Bucket desconhecido.";
  if (!isSafePath(path)) return "Caminho de arquivo inválido.";
  if (size <= 0) return "Arquivo vazio.";
  if (size > rules.maxBytes) return `Arquivo maior que o limite de ${Math.floor(rules.maxBytes / 1024 / 1024)} MiB.`;
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (!rules.mimes.includes(type)) return `Tipo de arquivo não aceito (${type || "desconhecido"}).`;
  return null;
}

// --- S3 ---------------------------------------------------------------------------------------
type S3Config = { client: S3Client; bucket: string };
const globalForS3 = globalThis as unknown as { __s3?: S3Config };

function s3(): S3Config {
  if (globalForS3.__s3) return globalForS3.__s3;
  const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE } = process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error("Armazenamento não configurado (S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY; ver .env.example).");
  }
  const client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION || "auto",
    credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
    forcePathStyle: S3_FORCE_PATH_STYLE ? ["1", "true", "yes"].includes(S3_FORCE_PATH_STYLE.toLowerCase()) : false,
    // Checksums só quando o servidor exige: provedores S3-compatíveis nem sempre aceitam o CRC32 padrão do SDK novo.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return (globalForS3.__s3 = { client, bucket: S3_BUCKET });
}

/** Só testes: descarta o cliente S3 em cache (para trocar variáveis entre testes). */
export function resetStorageClient() {
  globalForS3.__s3?.client.destroy();
  globalForS3.__s3 = undefined;
}

function s3Bucket(logical: StorageBucketName): StorageBucket {
  const key = (p: string) => `${logical}/${p}`;
  const wrap = async <T>(fn: () => Promise<T>, fallback: string): Promise<StorageResult<T>> => {
    try {
      return ok(await fn());
    } catch (e) {
      console.error(`[storage] ${fallback}:`, e instanceof Error ? e.message : e);
      return fail(fallback);
    }
  };
  return {
    async upload(path, body, opts) {
      const invalid = validateUpload(logical, path, bodySize(body), opts?.contentType);
      if (invalid) return fail(invalid);
      try {
        const { client, bucket } = s3();
        if (!opts?.upsert) {
          const exists = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key(path) })).then(
            () => true,
            (e) => (isNotFound(e) ? false : Promise.reject(e)),
          );
          if (exists) return fail("O arquivo já existe.");
        }
        await client.send(
          new PutObjectCommand({ Bucket: bucket, Key: key(path), Body: await toBytes(body), ContentType: opts?.contentType, CacheControl: "private, max-age=0" }),
        );
        return ok(null);
      } catch (e) {
        console.error("[storage] upload:", e instanceof Error ? e.message : e);
        return fail("Falha ao gravar o arquivo.");
      }
    },
    async remove(paths) {
      const safe = paths.filter(isSafePath);
      if (!safe.length) return ok(null);
      return wrap(async () => {
        const { client, bucket } = s3();
        for (let i = 0; i < safe.length; i += 1000) {
          const out = await client.send(
            new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: safe.slice(i, i + 1000).map((p) => ({ Key: key(p) })), Quiet: true } }),
          );
          if (out.Errors?.length) throw new Error(out.Errors[0].Message ?? "Falha ao apagar.");
        }
        return null;
      }, "Falha ao apagar os arquivos.");
    },
    async list(prefix, opts) {
      return wrap(async () => {
        const { client, bucket } = s3();
        const base = `${key(prefix.replace(/\/+$/, ""))}/`;
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 100;
        const names: { name: string }[] = [];
        let skipped = 0;
        let token: string | undefined;
        do {
          const out = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: base, Delimiter: "/", ContinuationToken: token }));
          for (const o of out.Contents ?? []) {
            if (!o.Key || o.Key === base) continue;
            if (skipped < offset) {
              skipped++;
              continue;
            }
            if (names.length < limit) names.push({ name: o.Key.slice(base.length) });
          }
          token = names.length >= limit ? undefined : out.NextContinuationToken;
        } while (token);
        return names;
      }, "Falha ao listar os arquivos.");
    },
    async download(path) {
      if (!isSafePath(path)) return fail("Caminho de arquivo inválido.");
      try {
        const { client, bucket } = s3();
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key(path) }));
        const bytes = await out.Body!.transformToByteArray();
        return ok(new Blob([bytes.slice().buffer as ArrayBuffer], { type: out.ContentType }));
      } catch (e) {
        if (!isNotFound(e)) console.error("[storage] download:", e instanceof Error ? e.message : e);
        return fail(isNotFound(e) ? "Arquivo não encontrado." : "Falha ao baixar o arquivo.");
      }
    },
    async head(path) {
      if (!isSafePath(path)) return ok(null);
      try {
        const { client, bucket } = s3();
        const out = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key(path) }));
        return ok({ size: out.ContentLength ?? 0, contentType: out.ContentType ?? "application/octet-stream", etag: out.ETag ?? null, lastModified: out.LastModified ?? null });
      } catch (e) {
        if (isNotFound(e)) return ok(null);
        console.error("[storage] head:", e instanceof Error ? e.message : e);
        return fail("Falha ao ler o arquivo.");
      }
    },
    async read(path, range) {
      if (!isSafePath(path)) return ok(null);
      try {
        const { client, bucket } = s3();
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key(path), Range: range }));
        return ok({
          body: out.Body!.transformToWebStream() as ReadableStream<Uint8Array>,
          status: out.ContentRange ? 206 : 200,
          contentType: out.ContentType ?? "application/octet-stream",
          contentLength: out.ContentLength ?? null,
          contentRange: out.ContentRange ?? null,
          etag: out.ETag ?? null,
          lastModified: out.LastModified ?? null,
        });
      } catch (e) {
        if (isNotFound(e)) return ok(null);
        if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 416) return fail("range");
        console.error("[storage] read:", e instanceof Error ? e.message : e);
        return fail("Falha ao ler o arquivo.");
      }
    },
    async signedUrls(paths, ttlSeconds = 3600) {
      const result = new Map<string, string>();
      if (!paths.length) return result;
      const { client, bucket } = s3();
      await Promise.all(
        paths.filter(isSafePath).map(async (p) => {
          result.set(p, await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key(p) }), { expiresIn: ttlSeconds }));
        }),
      );
      return result;
    },
  };
}

// --- memória (só testes) -----------------------------------------------------------------------
type MemoryObject = { bytes: Uint8Array; contentType: string };
const globalForMem = globalThis as unknown as { __testMemoryStorage?: Map<string, MemoryObject> };
const memory = () => (globalForMem.__testMemoryStorage ??= new Map());

/** Só testes: o que há no armazenamento em memória (`bucket/caminho` → tipo e tamanho). */
export function memoryObjects(): Map<string, { contentType: string; size: number }> {
  return new Map([...memory()].map(([k, v]) => [k, { contentType: v.contentType, size: v.bytes.byteLength }]));
}

/** Só testes: zera o armazenamento em memória. */
export function resetMemoryStorage() {
  memory().clear();
}

function memoryBucket(logical: StorageBucketName): StorageBucket {
  const key = (p: string) => `${logical}/${p}`;
  return {
    async upload(path, body, opts) {
      const invalid = validateUpload(logical, path, bodySize(body), opts?.contentType);
      if (invalid) return fail(invalid);
      if (memory().has(key(path)) && !opts?.upsert) return fail("O arquivo já existe.");
      memory().set(key(path), { bytes: (await toBytes(body)).slice(), contentType: opts?.contentType ?? "application/octet-stream" });
      return ok(null);
    },
    async remove(paths) {
      for (const p of paths) memory().delete(key(p));
      return ok(null);
    },
    async list(prefix, opts) {
      const base = `${key(prefix.replace(/\/+$/, ""))}/`;
      const names = [...memory().keys()]
        .filter((k) => k.startsWith(base) && !k.slice(base.length).includes("/"))
        .map((k) => ({ name: k.slice(base.length) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const offset = opts?.offset ?? 0;
      return ok(names.slice(offset, offset + (opts?.limit ?? 100)));
    },
    async download(path) {
      const hit = memory().get(key(path));
      if (!hit) return fail("Arquivo não encontrado.");
      return ok(new Blob([hit.bytes.slice().buffer as ArrayBuffer], { type: hit.contentType }));
    },
    async head(path) {
      const hit = memory().get(key(path));
      return ok(hit ? { size: hit.bytes.byteLength, contentType: hit.contentType, etag: `"mem-${hit.bytes.byteLength}"`, lastModified: null } : null);
    },
    async read(path) {
      const hit = memory().get(key(path));
      if (!hit) return ok(null);
      const bytes = hit.bytes;
      return ok({
        body: new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(bytes), c.close()) }),
        status: 200,
        contentType: hit.contentType,
        contentLength: bytes.byteLength,
        contentRange: null,
        etag: `"mem-${bytes.byteLength}"`,
        lastModified: null,
      });
    },
    async signedUrls(paths, ttl = 3600) {
      return new Map(paths.filter((p) => memory().has(key(p))).map((p) => [p, `memory://${logical}/${p}?ttl=${ttl}`]));
    },
  };
}

function memoryDriverEnabled(): boolean {
  if (process.env.STORAGE_TEST_DRIVER !== "memory") return false;
  if (process.env.NODE_ENV === "production") throw new Error("O driver de armazenamento em memória é só para testes e foi recusado em produção.");
  return true;
}

/** Bucket lógico (`story-media`, `covers`, `character-avatars`, `act-references`, `guided-media`). */
export function storage(bucket: StorageBucketName): StorageBucket {
  if (!STORAGE_BUCKETS.includes(bucket)) throw new Error(`Bucket desconhecido: ${bucket}`);
  return memoryDriverEnabled() ? memoryBucket(bucket) : s3Bucket(bucket);
}
