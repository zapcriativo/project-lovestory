// Smoke test do acesso a mídia (story-media) por perfil de conta, contra o Postgres e o S3 LOCAIS, com as contas de
// `pnpm seed:users`. Cria histórias próprias (slug "check-storage-*") e apaga tudo no fim:
//  - visitante e conta grátis: NENHUMA URL assinada de história comum; recebem só da "sempre grátis" (e da grátis do mês);
//  - a URL assinada baixa o arquivo (com Range);
//  - guided-media/ (Prazer Guiado): visitante nada; conta grátis adulta só a introdução publicada (nunca incentivo do ato);
//    admin tudo; continuar/pular e as partes (audio_parts) só Premium/admin. Cria falas próprias (texto "check-storage-*") e apaga no fim.
// Uso: node --env-file=.env.local scripts/check-storage.mjs   (precisa de `pnpm db:pg:up` e `pnpm seed:users`)
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import pg from "pg";

const endpoint = process.env.S3_ENDPOINT || "http://127.0.0.1:56900";
const dbUrl = process.env.SEED_SERVICE_DATABASE_URL || "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";
for (const u of [endpoint, dbUrl]) if (!["127.0.0.1", "localhost"].includes(new URL(u).hostname)) throw new Error("Só roda contra serviços locais.");
const bucket = process.env.S3_BUCKET || "entrelinhas-media";
const s3 = new S3Client({
  endpoint,
  region: process.env.S3_REGION || "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID || "entrelinhas-dev", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "entrelinhas-dev-local-secret" },
});
const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
// Pool das usuárias (login app_authenticator, igual ao app): a checagem de acesso roda por ele.
const appPool = new pg.Pool({ connectionString: process.env.DATABASE_URL_APP || "postgres://app_authenticator:dev-authenticator-local@127.0.0.1:56432/entrelinhas", max: 1 });

let failures = 0;
const check = (label, ok) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FALHOU"} ${label}`);
};

const PREFIX = "check-storage-";
const keys = [];
const client = await pool.connect();
const q = (text, params) => client.query(text, params);
await q("set role service_role"); // login app_service: vira service_role (fixtures) e volta a ele depois de cada checagem
// Mesma regra do app: pergunta ao banco sob o papel da pessoa (null = visitante).
async function canRead(userId, path, sqlCheck = "select public.can_read_story_media($1) as ok") {
  const c = await appPool.connect();
  try {
    await c.query("begin");
    if (userId) {
      await c.query("select set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)", [userId]);
      await c.query("set local role authenticated");
    } else {
      await c.query("set local role anon");
    }
    try {
      return (await c.query(sqlCheck, [path])).rows[0].ok === true;
    } catch {
      return false; // anon nem tem permissão de executar a função
    }
  } finally {
    await c.query("rollback").catch(() => {});
    c.release();
  }
}
// Prazer Guiado: a mesma pergunta que lib/guided-media.ts faz antes de assinar.
const canReadGuided = (userId, path) => canRead(userId, path, "select exists (select 1 from public.readable_guided_media(array[$1]::text[])) as ok");
const signIfAllowed = async (userId, path) => ((await canRead(userId, path)) ? getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: `story-media/${path}` }), { expiresIn: 60 }) : null);

async function cleanup() {
  if (keys.length) await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } })).catch(() => {});
  await q("delete from public.monthly_free_stories where story_id in (select id from public.stories where slug like $1)", [`${PREFIX}%`]);
  await q("delete from public.stories where slug like $1", [`${PREFIX}%`]);
  await q("delete from public.guided_lines where text like $1", [`${PREFIX}%`]);
}

try {
  const authPool = new pg.Pool({ connectionString: process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas", max: 1 });
  const reader = (await authPool.query("select id from users where email = 'leitora@entrelinhas.test'")).rows[0]?.id;
  await authPool.end();
  if (!reader) throw new Error("Rode `pnpm seed:users` antes.");
  await cleanup();
  const mk = async (slug, alwaysFree) =>
    (await q("insert into public.stories (slug, title, status, publish_at, always_free) values ($1, $2, 'published', now() - interval '1 day', $3) returning id", [PREFIX + slug, `Check ${slug}`, alwaysFree])).rows[0].id;
  const common = await mk("comum", false);
  const always = await mk("sempre", true);
  const bytes = Buffer.from("0123456789".repeat(20));
  for (const id of [common, always]) {
    const key = `story-media/${id}/check.mp3`;
    keys.push(key);
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: "audio/mpeg" }));
  }

  check("visitante: sem URL da história comum", (await signIfAllowed(null, `${common}/check.mp3`)) === null);
  check("visitante: sem URL da sempre grátis", (await signIfAllowed(null, `${always}/check.mp3`)) === null);
  check("grátis: sem URL da história comum", (await signIfAllowed(reader, `${common}/check.mp3`)) === null);
  const url = await signIfAllowed(reader, `${always}/check.mp3`);
  check("grátis: URL da sempre grátis", Boolean(url));
  if (url) {
    const res = await fetch(url, { headers: { Range: "bytes=0-99" } });
    check("URL assinada responde 206 com Range", res.status === 206 && (await res.arrayBuffer()).byteLength === 100);
    check("sem assinatura o S3 nega", (await fetch(url.split("?")[0])).status >= 400);
  }

  // Prazer Guiado (guided-media/): introdução publicada x incentivo de ato publicado.
  const admin = (await q("select id from public.profiles where role = 'admin' limit 1")).rows[0]?.id;
  const act = (await q("select id from public.guided_acts where phase = 'ato' order by position limit 1")).rows[0]?.id;
  if (!act) throw new Error("Seed do Prazer Guiado ausente (rode `pnpm db:reset`).");
  const wasPublished = (await q("select published from public.guided_acts where id = $1", [act])).rows[0].published;
  await q("update public.guided_acts set published = true where id = $1", [act]);
  try {
    const introPath = `linhas/${PREFIX}intro.mp3`;
    const actPath = `linhas/${PREFIX}incentivo.mp3`;
    await q("insert into public.guided_lines (kind, level, text, audio_path, audio_seconds, published) values ('intro', 1, $1, $2, 3, true)", [`${PREFIX}intro`, introPath]);
    await q("insert into public.guided_lines (act_id, kind, level, text, audio_path, audio_seconds, published) values ($1, 'incentivo', 1, $2, $3, 3, true)", [act, `${PREFIX}incentivo`, actPath]);
    for (const path of [introPath, actPath]) {
      keys.push(`guided-media/${path}`);
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `guided-media/${path}`, Body: bytes, ContentType: "audio/mpeg" }));
    }
    check("guiado: visitante sem introdução", !(await canReadGuided(null, introPath)));
    check("guiado: visitante sem incentivo", !(await canReadGuided(null, actPath)));
    check("guiado: grátis (adulta) lê a introdução", await canReadGuided(reader, introPath));
    check("guiado: grátis NÃO lê incentivo do ato", !(await canReadGuided(reader, actPath)));
    check("guiado: caminho fora do catálogo nunca", !(await canReadGuided(reader, `linhas/${PREFIX}inexistente.mp3`)));
    if (admin) check("guiado: admin lê o incentivo", await canReadGuided(admin, actPath));

    // Falas de reserva (continuar/pular, sem ato) e arquivos das PARTES (audio_parts, fala com [playmusic]/[pausemusic]):
    // só Premium (aqui: concessão temporária à conta grátis) e admin; conta grátis nunca; caminho fora do catálogo nunca.
    const contPath = `linhas/${PREFIX}continuar.mp3`;
    const skipPath = `linhas/${PREFIX}pular.mp3`;
    const partMain = `linhas/${PREFIX}parte-1.mp3`;
    const partTwo = `linhas/${PREFIX}parte-2.mp3`;
    await q("insert into public.guided_lines (kind, level, text, audio_path, audio_seconds, published) values ('continuar', 1, $1, $2, 2, true)", [`${PREFIX}continuar`, contPath]);
    await q("insert into public.guided_lines (kind, level, text, audio_path, audio_seconds, published) values ('pular', 1, $1, $2, 2, true)", [`${PREFIX}pular`, skipPath]);
    await q(
      "insert into public.guided_lines (act_id, kind, level, text, audio_path, audio_seconds, audio_parts, published) values ($1, 'incentivo', 1, $2, $3, 4, $4::jsonb, true)",
      [
        act,
        `${PREFIX}partes`,
        partMain,
        JSON.stringify([
          { path: partMain, seconds: 2, music: "play", text: "Vai" },
          { path: partTwo, seconds: 2, music: null, text: "assim" },
          { path: null, seconds: 0, music: "pause", text: "" },
        ]),
      ],
    );
    for (const path of [contPath, skipPath, partMain, partTwo]) {
      keys.push(`guided-media/${path}`);
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `guided-media/${path}`, Body: bytes, ContentType: "audio/mpeg" }));
    }
    const poolFiles = [contPath, skipPath, partMain, partTwo];
    for (const [label, path] of [["continuar", contPath], ["pular", skipPath], ["parte 1 (audio_parts)", partMain], ["parte 2 (audio_parts)", partTwo]]) {
      check(`guiado: visitante sem ${label}`, !(await canReadGuided(null, path)));
      check(`guiado: grátis NÃO lê ${label}`, !(await canReadGuided(reader, path)));
      if (admin) check(`guiado: admin lê ${label}`, await canReadGuided(admin, path));
    }
    check("guiado: caminho fora do catálogo nunca (nem com partes no banco)", !(await canReadGuided(reader, `linhas/${PREFIX}parte-3.mp3`)));
    if (admin) check("guiado: admin também não lê caminho fora do catálogo", !(await canReadGuided(admin, `linhas/${PREFIX}parte-3.mp3`)));
    if (admin) {
      const hadGrant = (await q("select 1 from public.premium_grants where user_id = $1", [reader])).rowCount > 0;
      if (!hadGrant) await q("insert into public.premium_grants (user_id, granted_by) values ($1, $2)", [reader, admin]);
      try {
        for (const path of poolFiles) check(`guiado: Premium lê ${path.replace(`linhas/${PREFIX}`, "")}`, await canReadGuided(reader, path));
        check("guiado: Premium: caminho fora do catálogo nunca", !(await canReadGuided(reader, `linhas/${PREFIX}parte-3.mp3`)));
      } finally {
        if (!hadGrant) await q("delete from public.premium_grants where user_id = $1", [reader]);
      }
    }
  } finally {
    await q("update public.guided_acts set published = $2 where id = $1", [act, wasPublished]);
  }
} finally {
  await cleanup().catch((e) => console.error("limpeza falhou:", e.message));
  client.release();
  await pool.end();
  await appPool.end();
  s3.destroy();
}
if (failures) {
  console.error(`${failures} verificação(ões) falharam.`);
  process.exit(1);
}
