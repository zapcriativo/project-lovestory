// Prepara o Postgres de PRODUÇÃO (Railway): roles, banco, db/compat.sql, db/auth.sql, migrations e seed. Idempotente.
//
//   export PROD_DATABASE_URL_ADMIN='postgres://postgres:<senha>@<host-publico>:<porta>/railway'   # DATABASE_PUBLIC_URL do Railway
//   node scripts/prod/setup-db.mjs              # dry-run: mostra o que faria, não escreve
//   node scripts/prod/setup-db.mjs --apply      # aplica (pede para digitar o host)
//
// Opções por variável: PROD_APP_DB (nome do banco a criar; padrão entrelinhas), PROD_DATABASE_SSL (require|verify|disable;
// padrão require em host remoto), PROD_SECRETS_DIR (padrão ~/.entrelinhas-prod, FORA do repositório).
// Flags: --rotate-passwords (troca as senhas dos logins que já existem), --simulate (ensaio contra Postgres LOCAL descartável,
// banco precisa começar com entrelinhas_sim).
//
// Senhas: geradas aqui (192 bits) só para logins que ainda NÃO existem e gravadas num arquivo 0600 em PROD_SECRETS_DIR
// (nunca no repositório, nunca no stdout). O terminal mostra só o caminho do arquivo e as URLs com <SENHA>.
import fs from "node:fs";
import path from "node:path";
import { banner, checkTarget, confirmHost, connect, die, need, parseArgs, randomPassword, redact, ROOT, secretsDir, sha256 } from "./_lib.mjs";
import { readSql, runSql } from "./_sql.mjs";

const opts = parseArgs();
banner("setup-db", opts);

const adminUrl = need("PROD_DATABASE_URL_ADMIN");
const target = checkTarget("PROD_DATABASE_URL_ADMIN", adminUrl, { simulate: opts.simulate, anyDb: true });
// checkTarget exige entrelinhas_sim* no banco da URL no modo simulate; para o admin só importa o PROD_APP_DB.
const appDb = process.env.PROD_APP_DB || "entrelinhas";
if (!/^[a-z][a-z0-9_]{0,62}$/.test(appDb)) die("PROD_APP_DB inválido (minúsculas, números e _).");
if (opts.simulate && !appDb.startsWith("entrelinhas_sim")) die(`No modo --simulate PROD_APP_DB precisa começar com "entrelinhas_sim" (recebido "${appDb}").`);
if (!opts.simulate && appDb.startsWith("entrelinhas_sim")) die("Nome de banco de simulação em produção.");

const ROLE_LOGINS = [
  { role: "app_authenticator", var: "authpw", url: "DATABASE_URL_APP" },
  { role: "app_service", var: "svcpw", url: "DATABASE_URL_SERVICE" },
  { role: "app_auth", var: "loginpw", url: "DATABASE_URL" },
];

// arquivos em ordem
const steps = [
  { name: "db/compat.sql", file: path.join(ROOT, "db/compat.sql"), kind: "idempotent" },
  { name: "db/auth.sql", file: path.join(ROOT, "db/auth.sql"), kind: "idempotent" },
  ...fs
    .readdirSync(path.join(ROOT, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ name: `supabase/migrations/${f}`, file: path.join(ROOT, "supabase/migrations", f), kind: "migration" })),
  { name: "supabase/seed.sql", file: path.join(ROOT, "supabase/seed.sql"), kind: "seed" },
].map((s) => ({ ...s, text: readSql(s.file) })).map((s) => ({ ...s, checksum: sha256(s.text) }));

const admin = await connect(adminUrl);
let appClient = null;
try {
  const me = (await admin.query("select rolname, rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user")).rows[0];
  console.log(`Servidor: ${target.host}:${target.port} | administrador: ${me.rolname} (superuser=${me.rolsuper})`);
  console.log(`Versão: ${(await admin.query("show server_version")).rows[0].server_version}`);
  if (!me.rolsuper) {
    die(`O usuário ${me.rolname} não é superusuário. "create role service_role ... bypassrls" exige superusuário. No Railway use o usuário padrão do serviço Postgres (PGUSER, normalmente "postgres").`);
  }

  const existingRoles = new Set((await admin.query("select rolname from pg_roles where rolname = any($1)", [["app_owner", "anon", "authenticated", "service_role", ...ROLE_LOGINS.map((r) => r.role)]])).rows.map((r) => r.rolname));
  const dbExists = (await admin.query("select 1 from pg_database where datname = $1", [appDb])).rowCount > 0;

  const applied = new Map();
  if (dbExists) {
    const c = await connect(adminUrl, { database: appDb });
    try {
      const has = (await c.query("select to_regclass('ops.applied_steps') is not null as ok")).rows[0].ok;
      if (has) for (const r of (await c.query("select name, checksum from ops.applied_steps")).rows) applied.set(r.name, r.checksum);
    } finally {
      await c.end();
    }
  }

  const pending = [];
  for (const s of steps) {
    const prev = applied.get(s.name);
    if (!prev) pending.push({ ...s, why: "novo" });
    else if (prev !== s.checksum) {
      if (s.kind === "migration") die(`A migration ${s.name} já foi aplicada com outro conteúdo. Nunca edite migration aplicada: crie uma nova.`);
      if (s.kind === "idempotent") pending.push({ ...s, why: "alterado (reaplica, é idempotente)" });
      else console.log(`aviso: ${s.name} mudou desde que foi aplicado; seed não é reaplicado.`);
    }
  }

  console.log(`\nRoles: ${ROLE_LOGINS.map((r) => `${r.role}=${existingRoles.has(r.role) ? "existe" : "criar"}`).join(", ")}; app_owner=${existingRoles.has("app_owner") ? "existe" : "criar"}`);
  console.log(`Banco "${appDb}": ${dbExists ? "existe" : "criar"}`);
  console.log(`Passos pendentes (${pending.length}/${steps.length}):`);
  for (const p of pending) console.log(`  - ${p.name} (${p.why})`);
  if (!pending.length) console.log("  (nada: banco já está em dia)");

  if (!opts.apply) {
    console.log("\nDRY-RUN: nada foi escrito. Rode com --apply para aplicar.");
    process.exit(0);
  }
  await confirmHost(target.host, "no Postgres em");

  // 1) roles (cluster) ---------------------------------------------------------------------------
  const pw = Object.fromEntries(ROLE_LOGINS.map((r) => [r.var, randomPassword()]));
  const newPw = {}; // só o que realmente foi definido agora
  for (const r of ROLE_LOGINS) if (!existingRoles.has(r.role) || opts.rotate) newPw[r.role] = pw[r.var];
  const skipPw = (sql) => {
    const m = /^alter role (\w+) password/i.exec(sql.replace(/^select format\('/i, "").trim());
    return m ? !(m[1] in newPw) : false;
  };
  await runSql(admin, readSql(path.join(ROOT, "db/roles.sql")), { vars: pw, skip: skipPw });
  console.log("✓ roles aplicadas" + (Object.keys(newPw).length ? ` (senhas novas: ${Object.keys(newPw).join(", ")})` : " (senhas existentes mantidas)"));

  // 2) banco --------------------------------------------------------------------------------------
  if (!dbExists) {
    await admin.query(`create database ${appDb} owner app_owner`);
    console.log(`✓ banco ${appDb} criado`);
  }
  await admin.query(`alter database ${appDb} set search_path = "$user", public, extensions`);
  // O banco é de app_owner, mas ninguém mais deve conectar além dos logins do app: tira CONNECT de PUBLIC.
  await admin.query(`revoke connect on database ${appDb} from public`);
  await admin.query(`grant connect on database ${appDb} to app_owner, app_authenticator, app_service, app_auth`);

  // 3) esquema como app_owner (mesmo dono dos objetos do ambiente local) ---------------------------
  appClient = await connect(adminUrl, { database: appDb });
  await appClient.query("set role app_owner");
  await appClient.query("create schema if not exists ops");
  await appClient.query("revoke all on schema ops from public");
  await appClient.query("create table if not exists ops.applied_steps (name text primary key, checksum text not null, applied_at timestamptz not null default now())");

  for (const p of pending) {
    try {
      const n = await runSql(appClient, p.text);
      await appClient.query(
        "insert into ops.applied_steps (name, checksum) values ($1, $2) on conflict (name) do update set checksum = excluded.checksum, applied_at = now()",
        [p.name, p.checksum],
      );
      console.log(`✓ ${p.name} (${n} comandos)`);
    } catch (e) {
      console.error(`\n✗ ${p.name} falhou: ${e.message}`);
      console.error("O passo pode ter ficado pela metade. Num banco novo, o caminho mais simples é apagar o banco (drop database) e rodar de novo.");
      process.exit(1);
    }
  }

  // 4) verificação ----------------------------------------------------------------------------------
  const tbl = (await appClient.query("select count(*)::int n, count(*) filter (where rowsecurity)::int rls from pg_tables where schemaname = 'public'")).rows[0];
  console.log(`\nTabelas em public: ${tbl.n}; com RLS ligado: ${tbl.rls}`);
  if (tbl.n !== tbl.rls) console.log("aviso: há tabela(s) em public sem RLS — confira se é esperado.");

  // 5) URLs e senhas ----------------------------------------------------------------------------------
  const base = new URL(adminUrl);
  const mk = (role, password) => {
    const u = new URL(`${base.protocol}//${base.host}/${appDb}`);
    u.username = role;
    u.password = password;
    return u.toString();
  };
  console.log("\nURLs para a Vercel (a senha NÃO é impressa; veja o arquivo de senhas) — lembre de DATABASE_SSL=require:");
  for (const r of ROLE_LOGINS) console.log(`  ${r.url.padEnd(22)} = ${redact(mk(r.role, "x"))}   (login ${r.role})`);

  if (Object.keys(newPw).length) {
    const file = path.join(secretsDir(), `db-passwords-${new Date().toISOString().replace(/[:.]/g, "-")}.env`);
    const lines = ROLE_LOGINS.filter((r) => r.role in newPw).map((r) => `${r.url}=${mk(r.role, newPw[r.role])}`);
    fs.writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
    console.log(`\nSenhas novas gravadas (modo 0600) em: ${file}`);
    console.log("Guarde no gerenciador de senhas e cole na Vercel (marcadas como sensíveis). Elas não aparecem de novo.");
  } else {
    console.log("\nNenhuma senha nova: os logins já existiam (use --rotate-passwords para trocar).");
  }
  // 6) prova de que cada login novo conecta e só faz o que deve ---------------------------------------
  const probes = { app_authenticator: "set local role authenticated", app_service: "set local role service_role", app_auth: "select 1" };
  for (const r of ROLE_LOGINS.filter((x) => x.role in newPw)) {
    const c = await connect(mk(r.role, newPw[r.role]));
    try {
      await c.query("begin");
      await c.query(probes[r.role]);
      if (r.role !== "app_auth") await c.query("select count(*) from public.stories");
      await c.query("rollback");
      console.log(`✓ login ${r.role} conecta e assume o papel esperado`);
    } catch (e) {
      console.error(`✗ login ${r.role}: ${e.message}`);
      process.exitCode = 1;
    } finally {
      await c.end();
    }
  }
  console.log("\nAplicado agora:\n" + (pending.map((p) => `  - ${p.name}`).join("\n") || "  (nada)"));
} finally {
  await appClient?.end().catch(() => {});
  await admin.end().catch(() => {});
}
