// Cria (ou promove) a conta ADMIN de produção. NÃO cria contas @entrelinhas.test (isso é só do seed local).
//
//   export PROD_DATABASE_URL='postgres://app_auth:<senha>@<host>:<porta>/entrelinhas'          # login app_auth (DATABASE_URL)
//   export PROD_DATABASE_URL_SERVICE='postgres://app_service:<senha>@<host>:<porta>/entrelinhas' # login app_service
//   export ADMIN_EMAIL='voce@exemplo.com'            # opcional: sem a variável o script pergunta
//   export ADMIN_PASSWORD='...'                       # opcional: sem a variável o script pergunta SEM eco (mín. 12 caracteres)
//   export ADMIN_BIRTH_DATE='1990-01-31'              # opcional (pergunta); precisa ser maior de 18 anos
//   node scripts/prod/seed-admin.mjs            # dry-run
//   node scripts/prod/seed-admin.mjs --apply
//
// O hash da senha vem de `better-auth/crypto` (o mesmo algoritmo do login do app). Se a conta já existir, a senha NÃO é alterada:
// o script só garante profiles.role = 'admin'.
import { hashPassword } from "better-auth/crypto";
import { banner, checkTarget, confirmHost, connect, die, need, parseArgs, prompt } from "./_lib.mjs";

const opts = parseArgs();
banner("seed-admin", opts);

const authT = checkTarget("PROD_DATABASE_URL", need("PROD_DATABASE_URL"), { simulate: opts.simulate });
const svcT = checkTarget("PROD_DATABASE_URL_SERVICE", need("PROD_DATABASE_URL_SERVICE"), { simulate: opts.simulate });
if (authT.host !== svcT.host || authT.port !== svcT.port || authT.db !== svcT.db) die("As duas URLs precisam apontar para o mesmo banco.");

const email = (process.env.ADMIN_EMAIL || (await prompt("E-mail do admin: "))).trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) die("E-mail inválido.");
if (email.endsWith("@entrelinhas.test")) die("Contas @entrelinhas.test são só do ambiente local.");

const birth = (process.env.ADMIN_BIRTH_DATE || (await prompt("Data de nascimento (AAAA-MM-DD): "))).trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) die("Data de nascimento inválida (AAAA-MM-DD).");
const limit = new Date();
limit.setFullYear(limit.getFullYear() - 18);
if (new Date(`${birth}T00:00:00Z`) > limit) die("O admin precisa ser maior de 18 anos.");

const displayName = (process.env.ADMIN_NAME || "Admin").trim().slice(0, 40);

const authDb = await connect(authT.url);
const svcDb = await connect(svcT.url);
try {
  const existing = (await authDb.query("select id from users where email = $1", [email])).rows[0];
  console.log(`Conta ${email}: ${existing ? "já existe (a senha não será alterada)" : "será criada"}`);
  if (!opts.apply) {
    console.log("\nDRY-RUN: nada foi escrito. Rode com --apply.");
    process.exit(0);
  }
  let password = "";
  if (!existing) {
    password = process.env.ADMIN_PASSWORD || (await prompt("Senha do admin (não aparece na tela): ", { silent: true }));
    if (password.length < 12) die("Use uma senha de pelo menos 12 caracteres.");
  }
  await confirmHost(authT.host, "no banco em");

  let id = existing?.id;
  if (!id) {
    const meta = { display_name: displayName, birth_date: birth, terms_accepted: true };
    await authDb.query("begin");
    try {
      id = (
        await authDb.query(
          "insert into users (email, name, email_verified, raw_user_meta_data) values ($1, $2, true, $3::jsonb) returning id",
          [email, displayName, JSON.stringify(meta)],
        )
      ).rows[0].id;
      await authDb.query("insert into account (user_id, account_id, provider_id, password) values ($1::uuid, $1::text, 'credential', $2)", [
        id,
        await hashPassword(password),
      ]);
      await authDb.query("commit");
    } catch (e) {
      await authDb.query("rollback");
      throw e;
    }
  }
  await svcDb.query("begin");
  await svcDb.query("set local role service_role");
  const res = await svcDb.query("update public.profiles set role = 'admin' where id = $1", [id]);
  if (!res.rowCount) {
    await svcDb.query("rollback");
    die("Perfil do admin não encontrado (o gatilho de cadastro não criou?).", 1);
  }
  const check = (await svcDb.query("select role, age_verification_status from public.profiles where id = $1", [id])).rows[0];
  await svcDb.query("commit");
  console.log(`✓ ${email}: role=${check.role}, verificação de idade=${check.age_verification_status}`);
} finally {
  await authDb.end().catch(() => {});
  await svcDb.end().catch(() => {});
}
