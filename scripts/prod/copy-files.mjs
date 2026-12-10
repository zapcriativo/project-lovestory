// Copia os ARQUIVOS (S3 local -> bucket de produção) referenciados pelo conteúdo copiado, com conferência.
//
//   # origem: padrão = S3 local de desenvolvimento (127.0.0.1:56900, bucket entrelinhas-media); troque com LOCAL_S3_*
//   export LOCAL_DATABASE_URL_SERVICE=...        # opcional (padrão = banco de desenvolvimento); define QUAIS arquivos
//   # destino (Railway Bucket) — valores da aba Credentials do bucket:
//   export PROD_S3_ENDPOINT='https://t3.storageapi.dev'
//   export PROD_S3_REGION='auto'                 # o que a aba Credentials mostrar
//   export PROD_S3_BUCKET='<nome do bucket S3>'
//   export PROD_S3_ACCESS_KEY_ID='...'  PROD_S3_SECRET_ACCESS_KEY='...'
//   export PROD_S3_FORCE_PATH_STYLE=false        # Railway: false (endereço virtual-hosted); true só se a aba Credentials disser path-style
//   node scripts/prod/copy-files.mjs             # dry-run: lista o que copiaria, sem gravar
//   node scripts/prod/copy-files.mjs --apply     # copia (pede o host do endpoint)
//
// Só copia o que as tabelas copiadas referenciam: stories.cover_path (covers/), stories.narration_path e story_assets.path
// (story-media/), characters.avatar_path e guided_narrators.avatar_path (character-avatars/), e do Prazer Guiado
// guided_acts.image_path, guided_lines.audio_path (e os `path` de guided_lines.audio_parts) e guided_music.audio_path (guided-media/). Chave no bucket = <prefixo>/<caminho>, igual ao lib/storage.ts.
// Confere tamanho e MD5 (ETag) de cada arquivo e imprime contagem/bytes por prefixo; lista os arquivos que a origem não tem.
import crypto from "node:crypto";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { banner, confirmHost, connect, die, isLocalHost, need, parseArgs } from "./_lib.mjs";
import { readAsService, readFileRefs, readScope, sourceUrl } from "./_scope.mjs";

const opts = parseArgs();
banner("copy-files", opts);

const isNotFound = (e) => e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
const truthy = (v) => ["1", "true", "yes"].includes(String(v ?? "").toLowerCase());
const md5 = (buf) => crypto.createHash("md5").update(buf).digest("hex");
const plainEtag = (e) => (e ? e.replace(/"/g, "") : null);

// origem: sempre local
const srcEndpoint = process.env.LOCAL_S3_ENDPOINT || "http://127.0.0.1:56900";
if (!isLocalHost(new URL(srcEndpoint).hostname)) die("LOCAL_S3_ENDPOINT precisa ser local (a origem dos arquivos).");
const srcBucket = process.env.LOCAL_S3_BUCKET || "entrelinhas-media";
const srcS3 = new S3Client({
  endpoint: srcEndpoint,
  region: process.env.LOCAL_S3_REGION || "us-east-1",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.LOCAL_S3_ACCESS_KEY_ID || "entrelinhas-dev",
    secretAccessKey: process.env.LOCAL_S3_SECRET_ACCESS_KEY || "entrelinhas-dev-local-secret",
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

// destino: remoto, exceto com --simulate (que exige local e bucket entrelinhas-sim*)
const dstEndpoint = need("PROD_S3_ENDPOINT");
const dstHost = new URL(dstEndpoint).hostname;
const dstBucket = need("PROD_S3_BUCKET");
if (opts.simulate && !isLocalHost(dstHost)) die(`--simulate só vale para endpoint local (recebido ${dstHost}).`);
if (!opts.simulate && isLocalHost(dstHost)) die(`PROD_S3_ENDPOINT aponta para um host LOCAL (${dstHost}). Para produção use o endpoint do Railway; para ensaio use --simulate.`);
if (opts.simulate && !dstBucket.startsWith("entrelinhas-sim")) die('No modo --simulate o bucket de destino precisa começar com "entrelinhas-sim".');
if (!opts.simulate && dstBucket.startsWith("entrelinhas-sim")) die("Nome de bucket de simulação em produção.");
if (new URL(srcEndpoint).host === new URL(dstEndpoint).host && srcBucket === dstBucket) die("Origem e destino são o MESMO bucket.");
const dstS3 = new S3Client({
  endpoint: dstEndpoint,
  region: process.env.PROD_S3_REGION || "auto",
  forcePathStyle: truthy(process.env.PROD_S3_FORCE_PATH_STYLE),
  credentials: { accessKeyId: need("PROD_S3_ACCESS_KEY_ID"), secretAccessKey: need("PROD_S3_SECRET_ACCESS_KEY") },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

// quais arquivos
const db = await connect(sourceUrl());
let refs;
try {
  refs = await readAsService(db, async (c) => readFileRefs(c, await readScope(c, opts)));
} finally {
  await db.end();
}
const byKey = new Map();
for (const r of refs) {
  const key = `${r.bucket}/${r.path}`;
  if (!byKey.has(key)) byKey.set(key, { ...r, key, refs: [] });
  byKey.get(key).refs.push(r.ref);
}
console.log(`Arquivos referenciados: ${byKey.size} (origem ${srcEndpoint}/${srcBucket} -> destino ${dstHost}/${dstBucket})`);

const head = async (client, bucket, key) => {
  try {
    const o = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: o.ContentLength ?? 0, etag: plainEtag(o.ETag), type: o.ContentType };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
};

const missing = [];
const plan = [];
for (const f of byKey.values()) {
  const s = await head(srcS3, srcBucket, f.key);
  if (!s) {
    missing.push(f);
    continue;
  }
  const d = await head(dstS3, dstBucket, f.key);
  const same = d && d.size === s.size && s.etag && d.etag === s.etag;
  plan.push({ ...f, src: s, dst: d, same: !!same });
}
const todo = plan.filter((p) => !p.same);
console.log(`Já idênticos no destino: ${plan.length - todo.length} | a copiar: ${todo.length} | ausentes na origem: ${missing.length}`);
for (const p of todo) console.log(`  ${p.dst ? "atualizar" : "copiar   "} ${p.key} (${p.src.size} bytes, ${p.src.type})`);

let copied = 0;
let failed = 0;
if (opts.apply && todo.length) {
  await confirmHost(dstHost, "no bucket em");
  for (const p of todo) {
    try {
      const got = await srcS3.send(new GetObjectCommand({ Bucket: srcBucket, Key: p.key }));
      const body = Buffer.from(await got.Body.transformToByteArray());
      const sum = md5(body);
      if (body.length !== p.src.size) throw new Error(`tamanho lido (${body.length}) difere do HEAD (${p.src.size})`);
      await dstS3.send(new PutObjectCommand({ Bucket: dstBucket, Key: p.key, Body: body, ContentLength: body.length, ContentType: p.src.type || "application/octet-stream" }));
      const after = await head(dstS3, dstBucket, p.key);
      if (!after || after.size !== body.length) throw new Error("conferência de tamanho falhou");
      if (after.etag && /^[0-9a-f]{32}$/.test(after.etag) && after.etag !== sum) throw new Error("ETag do destino difere do MD5 da origem");
      if ((after.type || "").split(";")[0] !== (p.src.type || "").split(";")[0]) throw new Error(`Content-Type no destino: ${after.type}`);
      copied++;
    } catch (e) {
      failed++;
      console.error(`  ✗ ${p.key}: ${e.message}`);
    }
  }
}

// conferência final: por prefixo, contagem e bytes (só dos arquivos referenciados)
if (opts.apply) {
  const agg = {};
  for (const p of plan) {
    const d = await head(dstS3, dstBucket, p.key);
    const a = (agg[p.bucket] ??= { prefixo: p.bucket, origem: 0, destino: 0, bytes_origem: 0, bytes_destino: 0, divergentes: 0 });
    a.origem++;
    a.bytes_origem += p.src.size;
    if (d) {
      a.destino++;
      a.bytes_destino += d.size;
      if (d.size !== p.src.size || (d.etag && p.src.etag && d.etag !== p.src.etag)) a.divergentes++;
    }
  }
  console.table(Object.values(agg));
  if (Object.values(agg).some((a) => a.origem !== a.destino || a.bytes_origem !== a.bytes_destino || a.divergentes)) failed++;
}

if (missing.length) {
  console.error(`\nFaltantes (referenciados no banco, ausentes no S3 local) — ${missing.length}:`);
  for (const m of missing) console.error(`  - ${m.key}   <- ${m.refs.join("; ")}`);
}
if (!opts.apply) console.log("\nDRY-RUN: nada foi gravado. Rode com --apply.");
else console.log(`\nCopiados agora: ${copied}/${todo.length}. Falhas: ${failed}.`);
if (failed || missing.length) {
  console.error(failed ? "\nHouve falhas na cópia/conferência." : "\nHá referências sem arquivo na origem: corrija (regenere/remova) antes de publicar.");
  process.exit(1);
}
if (opts.apply) console.log("✓ Arquivos copiados e conferidos (tamanho e MD5).");
