// Configura o CORS do bucket S3 de PRODUÇÃO (Railway). O painel do Railway não tem essa opção; só a API S3 (PutBucketCors).
// Necessário para a música de fundo tocar no iPhone (Web Audio baixa o arquivo direto do bucket).
//
//   export PROD_S3_ENDPOINT='https://t3.storageapi.dev'     # o da aba Credentials do bucket
//   export PROD_S3_REGION='auto'
//   export PROD_S3_BUCKET='<nome do bucket S3>'
//   export PROD_S3_ACCESS_KEY_ID='...'  PROD_S3_SECRET_ACCESS_KEY='...'
//   export PROD_S3_FORCE_PATH_STYLE=false
//   export PROD_CORS_ORIGINS='https://project-lovestory.vercel.app'   # opcional; várias separadas por vírgula
//   node scripts/prod/set-bucket-cors.mjs            # dry-run: mostra as regras atuais e as novas
//   node scripts/prod/set-bucket-cors.mjs --apply    # aplica (pede para digitar o host)
//
// ATENÇÃO: PutBucketCors SUBSTITUI todas as regras. O dry-run mostra as atuais para você conferir.
import { GetBucketCorsCommand, PutBucketCorsCommand, S3Client } from "@aws-sdk/client-s3";
import { banner, confirmHost, die, need, parseArgs } from "./_lib.mjs";

const opts = parseArgs();
banner("set-bucket-cors", opts);

const endpoint = need("PROD_S3_ENDPOINT");
const bucket = need("PROD_S3_BUCKET");
let host;
try {
  host = new URL(endpoint).hostname;
} catch {
  die("PROD_S3_ENDPOINT não é uma URL válida.");
}

const origins = (process.env.PROD_CORS_ORIGINS || "https://project-lovestory.vercel.app")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);
for (const o of origins) {
  if (o === "*") die('Origem "*" não é permitida: liste os domínios do site.');
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)) die(`Origem inválida: ${o} (use https://dominio, sem caminho).`);
}

const s3 = new S3Client({
  endpoint,
  region: process.env.PROD_S3_REGION || "auto",
  forcePathStyle: /^(1|true|yes)$/i.test(process.env.PROD_S3_FORCE_PATH_STYLE || ""),
  credentials: { accessKeyId: need("PROD_S3_ACCESS_KEY_ID"), secretAccessKey: need("PROD_S3_SECRET_ACCESS_KEY") },
});

const rules = [
  {
    AllowedOrigins: origins,
    AllowedMethods: ["GET", "HEAD"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
    MaxAgeSeconds: 3600,
  },
];

console.log(`Bucket: ${bucket} @ ${host}`);
try {
  const cur = await s3.send(new GetBucketCorsCommand({ Bucket: bucket }));
  console.log("\nRegras atuais:\n" + JSON.stringify(cur.CORSRules, null, 2));
} catch (e) {
  if (e.name === "NoSuchCORSConfiguration" || e.$metadata?.httpStatusCode === 404) console.log("\nRegras atuais: nenhuma.");
  else die(`Não consegui ler o CORS atual (${e.name}: ${e.message}). Confira endpoint, bucket e credenciais.`);
}
console.log("\nRegras novas (substituem as atuais):\n" + JSON.stringify(rules, null, 2));

if (!opts.apply) {
  console.log("\nDRY-RUN: nada foi escrito. Rode com --apply para aplicar.");
  process.exit(0);
}
await confirmHost(host, "no bucket em");
try {
  await s3.send(new PutBucketCorsCommand({ Bucket: bucket, CORSConfiguration: { CORSRules: rules } }));
} catch (e) {
  die(`O servidor recusou o PutBucketCors (${e.name}: ${e.message}). Se o Railway não suportar CORS em buckets, o plano B é o <audio> comum (sem música no iPhone).`);
}
const after = await s3.send(new GetBucketCorsCommand({ Bucket: bucket }));
console.log("\n✓ CORS aplicado. Regras agora:\n" + JSON.stringify(after.CORSRules, null, 2));
console.log('\nConfira com uma URL assinada: curl -I -H "Origin: ' + origins[0] + '" "<URL assinada>"  (procure access-control-allow-origin)');
