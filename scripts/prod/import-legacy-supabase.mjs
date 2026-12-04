// Importa o CONTEÚDO editorial do Supabase LOCAL antigo (Postgres + Storage) para o Postgres e o S3 LOCAIS novos.
// É a ponte entre o ambiente antigo e a cadeia prod:copy-content / prod:copy-files. Só LÊ a origem (transação read only;
// Storage só por GET) e só escreve em destino LOCAL.
//
//   export LEGACY_DATABASE_URL='postgres://postgres:<senha local>@127.0.0.1:56322/postgres'
//   export LEGACY_SUPABASE_URL='http://127.0.0.1:56321'
//   export LEGACY_SUPABASE_SERVICE_KEY='<chave de serviço do Supabase local (sb_secret_...), em .env.local: SUPABASE_SECRET_KEY>'
//   # destino (opcionais; padrão = ambiente de desenvolvimento novo): LOCAL_DATABASE_URL_SERVICE, LOCAL_S3_ENDPOINT,
//   #   LOCAL_S3_BUCKET, LOCAL_S3_REGION, LOCAL_S3_ACCESS_KEY_ID, LOCAL_S3_SECRET_ACCESS_KEY
//   node scripts/prod/import-legacy-supabase.mjs                      # dry-run: transação desfeita, nada gravado
//   node scripts/prod/import-legacy-supabase.mjs --apply              # grava banco (e confere) e depois os arquivos
//   node scripts/prod/import-legacy-supabase.mjs --backup-dir=<dir>   # só copia TODOS os objetos do Storage antigo para <dir> (fora do repo)
//
// Banco (UUIDs preservados, ordem de FKs, upsert idempotente): tags, characters, stories, character_members, story_contents,
// story_assets, story_tags, story_characters, monthly_free_stories. Inclui rascunhos (o copy-content filtra o que vai a produção).
// NÃO copia: profiles/usuárias/assinaturas/biblioteca/progresso/seguidas (dados de conta), generation_jobs/steps (histórico de
// geração e custos). created_by vira NULL (perfis não são copiados). story_contents.sample é coluna gerada: recalculada pelo banco.
// Arquivos: só os referenciados (stories.cover_path -> covers/, narration_path e story_assets.path -> story-media/,
// characters.avatar_path -> character-avatars/), com a mesma chave <prefixo>/<caminho> do lib/storage.ts e o Content-Type original.
// Lixo (pedaços tmp-*, órfãos) é listado e ignorado.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { ROOT, banner, confirmHost, connect, die, isLocalHost, need, parseArgs } from "./_lib.mjs";
import { sourceUrl } from "./_scope.mjs";

const argv = process.argv.slice(2);
const backupFlag = argv.find((a) => a.startsWith("--backup-dir="));
const opts = parseArgs(argv.filter((a) => a !== backupFlag));
banner("import-legacy-supabase", opts);

const md5 = (buf) => crypto.createHash("md5").update(buf).digest("hex");
const isNotFound = (e) => e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;

// ---------- origem (sempre local, somente leitura) ----------
const legacyUrl = need("LEGACY_DATABASE_URL");
const lu = new URL(legacyUrl);
if (!isLocalHost(lu.hostname)) die(`LEGACY_DATABASE_URL: só aceito host local (recebido ${lu.hostname}).`);
const legacyApi = need("LEGACY_SUPABASE_URL").replace(/\/+$/, "");
if (!isLocalHost(new URL(legacyApi).hostname)) die("LEGACY_SUPABASE_URL: só aceito host local.");
const legacyKey = need("LEGACY_SUPABASE_SERVICE_KEY");

const legacyGet = async (bucket, p) => {
  const url = `${legacyApi}/storage/v1/object/${bucket}/${p.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetch(url, { headers: { apikey: legacyKey, Authorization: `Bearer ${legacyKey}` } });
  if (!res.ok) throw new Error(`Storage antigo respondeu ${res.status} para ${bucket}/${p}`);
  return Buffer.from(await res.arrayBuffer());
};

const src = await connect(legacyUrl);
await src.query("begin read only");

// ---------- backup do Storage antigo ----------
if (backupFlag) {
  const dir = path.resolve(backupFlag.slice("--backup-dir=".length).replace(/^~(?=\/)/, os.homedir()));
  if (dir === ROOT || dir.startsWith(ROOT + path.sep)) die("O diretório de backup precisa ficar FORA do repositório.");
  const objs = (await src.query("select bucket_id, name, metadata->>'mimetype' as mime from storage.objects order by bucket_id, name")).rows;
  const manifest = [];
  for (const o of objs) {
    const body = await legacyGet(o.bucket_id, o.name);
    const target = path.join(dir, "storage", o.bucket_id, o.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body);
    manifest.push({ bucket: o.bucket_id, name: o.name, mime: o.mime, size: body.length, md5: md5(body) });
  }
  fs.writeFileSync(path.join(dir, "storage-manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Backup do Storage: ${manifest.length} objetos, ${manifest.reduce((s, m) => s + m.size, 0)} bytes em ${dir}`);
  await src.query("rollback");
  await src.end();
  process.exit(0);
}

// ---------- destino (sempre local) ----------
const dstUrl = sourceUrl(); // LOCAL_DATABASE_URL_SERVICE (padrão: dev novo) e já recusa host remoto
const dst = new URL(dstUrl);
if (dst.hostname === lu.hostname && (dst.port || "5432") === (lu.port || "5432")) die("Origem e destino são o MESMO servidor de banco.");

const s3Endpoint = process.env.LOCAL_S3_ENDPOINT || "http://127.0.0.1:56900";
if (!isLocalHost(new URL(s3Endpoint).hostname)) die("LOCAL_S3_ENDPOINT precisa ser local.");
const s3Bucket = process.env.LOCAL_S3_BUCKET || "entrelinhas-media";
const s3 = new S3Client({
  endpoint: s3Endpoint,
  region: process.env.LOCAL_S3_REGION || "us-east-1",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.LOCAL_S3_ACCESS_KEY_ID || "entrelinhas-dev",
    secretAccessKey: process.env.LOCAL_S3_SECRET_ACCESS_KEY || "entrelinhas-dev-local-secret",
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});
const head = async (key) => {
  try {
    const o = await s3.send(new HeadObjectCommand({ Bucket: s3Bucket, Key: key }));
    return { size: o.ContentLength ?? 0, etag: (o.ETag || "").replace(/"/g, ""), type: o.ContentType };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
};

// ordem respeita FKs e gatilhos
const TABLES = [
  { t: "tags", pk: ["id"] },
  { t: "characters", pk: ["id"] },
  { t: "stories", pk: ["id"] },
  { t: "character_members", pk: ["couple_id", "member_id"], prune: true },
  { t: "story_contents", pk: ["story_id"] },
  { t: "story_assets", pk: ["id"], prune: true },
  { t: "story_tags", pk: ["story_id", "tag_id"], prune: true },
  { t: "story_characters", pk: ["story_id", "character_id"], prune: true },
  { t: "monthly_free_stories", pk: ["id"], prune: true, nullify: ["created_by"] },
];
const IGNORED_IN_HASH = ["updated_at"]; // gatilhos *_updated_at renovam a data ao gravar
const BATCH = 100;
const colInfo = async (c, t) => (await c.query("select column_name, is_generated = 'ALWAYS' as gen from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position", [t])).rows;
const cols = async (c, t) => (await colInfo(c, t)).map((r) => r.column_name);
const hashSql = (t, pk, nullify = []) => {
  const drop = [...IGNORED_IN_HASH, ...nullify].map((c) => `- '${c}'`).join(" ");
  return `select count(*)::int n, coalesce(md5(string_agg((to_jsonb(x) ${drop})::text, '|' order by ${pk.map((c) => `x.${c}::text`).join(", ")})), '') h from public.${t} x`;
};

const dstDb = await connect(dstUrl);
let failed = false;
const report = [];
let refs = [];
try {
  await dstDb.query("begin");
  await dstDb.query("set local role service_role");

  for (const spec of TABLES) {
    const sc = await cols(src, spec.t);
    const dc = await cols(dstDb, spec.t);
    if (sc.join() !== dc.join()) die(`Colunas de ${spec.t} diferem. Origem: ${sc.join(",")} | Destino: ${dc.join(",")}.`);
    const rows = (await src.query(`select coalesce(jsonb_agg(to_jsonb(x) order by ${spec.pk.map((c) => `x.${c}::text`).join(", ")}), '[]'::jsonb) r from public.${spec.t} x`)).rows[0].r;
    if (spec.nullify) for (const r of rows) for (const c of spec.nullify) r[c] = null;

    if (spec.t === "tags") {
      // o seed criou as tags com UUIDs próprios: alinha o id da linha do mesmo slug ao da origem (se ainda não está em uso)
      for (const r of rows) {
        const clash = (await dstDb.query("select id from public.tags where slug = $1 and id <> $2", [r.slug, r.id])).rows[0];
        if (!clash) continue;
        const used = (await dstDb.query("select 1 from public.story_tags where tag_id = $1 limit 1", [clash.id])).rowCount;
        if (used) die(`A tag "${r.slug}" já existe no destino com outro id e já está em uso: resolva manualmente.`);
        await dstDb.query("update public.tags set id = $1 where id = $2", [r.id, clash.id]);
      }
    }

    const insCols = (await colInfo(dstDb, spec.t)).filter((r) => !r.gen).map((r) => r.column_name);
    const setCols = insCols.filter((c) => !spec.pk.includes(c));
    let inserted = 0;
    let updated = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const res = await dstDb.query(
        `insert into public.${spec.t} (${insCols.join(", ")}) select ${insCols.join(", ")} from jsonb_populate_recordset(null::public.${spec.t}, $1::jsonb)
         on conflict (${spec.pk.join(", ")}) ${setCols.length ? `do update set ${setCols.map((c) => `${c} = excluded.${c}`).join(", ")}` : "do nothing"}
         returning (xmax = 0) as ins`,
        [JSON.stringify(rows.slice(i, i + BATCH))],
      );
      for (const r of res.rows) {
        if (r.ins) inserted++;
        else updated++;
      }
    }
    let pruned = 0;
    if (spec.prune) {
      // remove no destino o que a origem não tem (a tabela do destino fica espelhando a origem)
      pruned = (
        await dstDb.query(
          `delete from public.${spec.t} x where (${spec.pk.map((c) => `x.${c}`).join(", ")}) not in (select ${spec.pk.join(", ")} from jsonb_populate_recordset(null::public.${spec.t}, $1::jsonb))`,
          [JSON.stringify(rows.map((r) => Object.fromEntries(spec.pk.map((c) => [c, r[c]]))))],
        )
      ).rowCount;
    }
    const a = (await src.query(hashSql(spec.t, spec.pk, spec.nullify))).rows[0];
    // tags: o destino pode ter tags extras do seed que a origem não tem; compara só as da origem
    const dstHashSql = spec.t === "tags" ? hashSql(spec.t, spec.pk, spec.nullify) + " where x.id = any($1::uuid[])" : hashSql(spec.t, spec.pk, spec.nullify);
    const b = (await dstDb.query(dstHashSql, spec.t === "tags" ? [rows.map((r) => r.id)] : [])).rows[0];
    const same = a.n === b.n && a.h === b.h;
    if (!same) failed = true;
    report.push({ tabela: spec.t, origem: a.n, destino: b.n, novas: inserted, atualizadas: updated, removidas: pruned, hash: same ? "ok" : "DIVERGE" });
  }
  console.table(report);
  if (failed) {
    await dstDb.query("rollback");
    die("Conferência divergiu: NADA foi gravado.", 1);
  }

  // arquivos referenciados pelo conteúdo importado (lidos do destino, já dentro da transação)
  const add = (bucket, p, ref) => p && refs.push({ bucket, path: p, ref, key: `${bucket}/${p}` });
  for (const r of (await dstDb.query("select id, cover_path, narration_path from public.stories")).rows) {
    add("covers", r.cover_path, `stories.cover_path ${r.id}`);
    add("story-media", r.narration_path, `stories.narration_path ${r.id}`);
  }
  for (const r of (await dstDb.query("select id, path from public.story_assets")).rows) add("story-media", r.path, `story_assets.path ${r.id}`);
  for (const r of (await dstDb.query("select id, avatar_path from public.characters")).rows) add("character-avatars", r.avatar_path, `characters.avatar_path ${r.id}`);

  if (opts.apply) {
    await confirmHost(dst.hostname, "no banco e no S3 LOCAIS novos em");
    await dstDb.query("commit");
    console.log("\n✓ Banco gravado e conferido (contagem e hash por tabela iguais).");
  } else {
    await dstDb.query("rollback");
    console.log("\nDRY-RUN: tabelas executadas numa transação DESFEITA; a conferência passou.");
  }

  // ---------- arquivos ----------
  const legacyObjs = (await src.query("select bucket_id, name, metadata->>'mimetype' as mime, (metadata->>'size')::bigint as size from storage.objects")).rows;
  const byKey = new Map(legacyObjs.map((o) => [`${o.bucket_id}/${o.name}`, o]));
  const wanted = new Map();
  for (const r of refs) (wanted.get(r.key) ?? wanted.set(r.key, { ...r, refs: [] }).get(r.key)).refs.push(r.ref);
  const missing = [...wanted.values()].filter((w) => !byKey.has(w.key));
  const ignored = legacyObjs.filter((o) => !wanted.has(`${o.bucket_id}/${o.name}`));
  const tmp = ignored.filter((o) => /(^|\/)tmp-/.test(o.name));
  console.log(`\nArquivos: ${wanted.size} referenciados | ${ignored.length} ignorados (${tmp.length} pedaços tmp-, ${ignored.length - tmp.length} órfãos) | ${missing.length} referenciados sem arquivo na origem`);
  for (const o of ignored.filter((o) => !/(^|\/)tmp-/.test(o.name))) console.log(`  ignorado (órfão): ${o.bucket_id}/${o.name}`);
  for (const m of missing) console.error(`  FALTA na origem: ${m.key} <- ${m.refs.join("; ")}`);

  let copied = 0;
  let same = 0;
  let bad = 0;
  const bytes = {};
  for (const w of wanted.values()) {
    const o = byKey.get(w.key);
    if (!o) continue;
    const key = w.key;
    const d = await head(key);
    if (d && d.size === Number(o.size)) {
      // já existe com o mesmo tamanho: confere o conteúdo (ETag = MD5 em S3 simples)
      const body = await legacyGet(o.bucket_id, o.name);
      if (/^[0-9a-f]{32}$/.test(d.etag) && d.etag === md5(body) && (d.type || "").split(";")[0] === (o.mime || "").split(";")[0]) {
        same++;
        const a = (bytes[o.bucket_id] ??= { prefixo: o.bucket_id, arquivos: 0, bytes: 0 });
        a.arquivos++;
        a.bytes += body.length;
        continue;
      }
    }
    if (!opts.apply) {
      console.log(`  copiaria ${key} (${o.size} bytes, ${o.mime})`);
      continue;
    }
    try {
      const body = await legacyGet(o.bucket_id, o.name);
      if (body.length !== Number(o.size)) throw new Error(`tamanho lido ${body.length} difere do registrado ${o.size}`);
      const sum = md5(body);
      await s3.send(new PutObjectCommand({ Bucket: s3Bucket, Key: key, Body: body, ContentLength: body.length, ContentType: o.mime || "application/octet-stream" }));
      const after = await head(key);
      if (!after || after.size !== body.length) throw new Error("conferência de tamanho falhou");
      if (/^[0-9a-f]{32}$/.test(after.etag) && after.etag !== sum) throw new Error("ETag difere do MD5 da origem");
      if ((after.type || "").split(";")[0] !== (o.mime || "").split(";")[0]) throw new Error(`Content-Type no destino: ${after.type}`);
      copied++;
      const a = (bytes[o.bucket_id] ??= { prefixo: o.bucket_id, arquivos: 0, bytes: 0 });
      a.arquivos++;
      a.bytes += body.length;
    } catch (e) {
      bad++;
      console.error(`  ✗ ${key}: ${e.message}`);
    }
  }
  console.log(`Arquivos idênticos já no destino: ${same} | copiados agora: ${copied} | falhas: ${bad}`);
  if (Object.keys(bytes).length) console.table(Object.values(bytes));
  if (bad || missing.length) failed = true;

  if (opts.apply) {
    // prova final: toda referência do banco novo existe no S3 novo
    let ok = 0;
    for (const w of wanted.values()) if (await head(w.key)) ok++;
    console.log(`Referências do banco novo presentes no S3 novo: ${ok}/${wanted.size}`);
    if (ok !== wanted.size) failed = true;
  }
  if (failed) {
    console.error("\nHouve falhas: veja acima. (O banco já foi gravado; rode de novo após corrigir — é idempotente.)");
    process.exitCode = 1;
  } else console.log(opts.apply ? "\n✓ Importação concluída e conferida." : "\nDRY-RUN concluído. Rode com --apply.");
} finally {
  await src.query("rollback").catch(() => {});
  await src.end().catch(() => {});
  await dstDb.query("rollback").catch(() => {});
  await dstDb.end().catch(() => {});
}
