// Apoio dos testes de integração com o MinIO LOCAL (docker-compose.db.yml). Recusa qualquer endpoint que não seja local.
import { CreateBucketCommand, DeleteObjectsCommand, HeadBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";

const endpoint = process.env.S3_ENDPOINT || "http://127.0.0.1:56900";
if (!["127.0.0.1", "localhost"].includes(new URL(endpoint).hostname)) throw new Error("Teste de integração só roda contra o MinIO local.");

/** Define as variáveis S3 do processo (dev local) antes de importar `lib/storage`. */
export function configureLocalS3() {
  process.env.S3_ENDPOINT = endpoint;
  process.env.S3_REGION = process.env.S3_REGION || "us-east-1";
  process.env.S3_BUCKET = process.env.S3_BUCKET || "entrelinhas-media";
  process.env.S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID || "entrelinhas-dev";
  process.env.S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY || "entrelinhas-dev-local-secret";
  process.env.S3_FORCE_PATH_STYLE = "true";
  delete process.env.STORAGE_TEST_DRIVER;
}

export function rawClient() {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  });
}

/** Garante que o bucket existe (o `pnpm db:pg:up` já cria; isto só evita falha em ambiente novo). */
export async function ensureBucket() {
  const c = rawClient();
  try {
    await c.send(new HeadBucketCommand({ Bucket: process.env.S3_BUCKET! }));
  } catch {
    await c.send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET! }));
  }
}

/** Chaves reais (com o prefixo do bucket lógico) que começam com `prefix`. */
export async function rawKeys(prefix: string): Promise<string[]> {
  const c = rawClient();
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const out = await c.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET!, Prefix: prefix, ContinuationToken: token }));
    keys.push(...(out.Contents ?? []).map((o) => o.Key!));
    token = out.NextContinuationToken;
  } while (token);
  return keys;
}

export async function rawDeletePrefix(prefix: string) {
  const keys = await rawKeys(prefix);
  for (let i = 0; i < keys.length; i += 1000) {
    await rawClient().send(new DeleteObjectsCommand({ Bucket: process.env.S3_BUCKET!, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) } }));
  }
}
