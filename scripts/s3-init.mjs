// Cria o bucket S3 local (privado) se ainda não existir. Usa as variáveis S3_* (padrão: o S3 de dev do
// docker-compose.db.yml) e RECUSA endpoints que não sejam locais: nunca cria nada no Railway/AWS.
// Uso: node scripts/s3-init.mjs   (chamado por `pnpm db:pg:up` e `db:pg:reset`)
import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

const endpoint = process.env.S3_ENDPOINT || "http://127.0.0.1:56900";
if (!["127.0.0.1", "localhost"].includes(new URL(endpoint).hostname)) {
  console.error("s3-init só cria bucket em endpoint local (127.0.0.1/localhost).");
  process.exit(2);
}
const bucket = process.env.S3_BUCKET || "entrelinhas-media";
const client = new S3Client({
  endpoint,
  region: process.env.S3_REGION || "us-east-1",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID || "entrelinhas-dev",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "entrelinhas-dev-local-secret",
  },
});

for (let attempt = 1; attempt <= 40; attempt++) {
  try {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
      console.log(`Bucket ${bucket} já existe em ${endpoint}.`);
    } catch {
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
      console.log(`Bucket ${bucket} criado em ${endpoint}.`);
    }
    process.exit(0);
  } catch (e) {
    if (attempt === 40) {
      console.error(`S3 local indisponível em ${endpoint}: ${e instanceof Error ? e.message : e}`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
