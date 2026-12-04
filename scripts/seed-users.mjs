// Cria as contas de teste locais (idempotente) no Postgres local (Better Auth). Só roda contra banco local.
// Uso: pnpm seed:users
//   - DATABASE_URL (login app_auth): cria auth.users + auth.account (o gatilho cria o perfil).
//   - SEED_SERVICE_DATABASE_URL (login app_service): promove o admin com UPDATE em public.profiles.
// Sem as variáveis, usa os logins de desenvolvimento do docker-compose.db.yml (127.0.0.1:56432).
import pg from "pg";
import { hashPassword } from "better-auth/crypto";

const authUrl = process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas";
const svcUrl = process.env.SEED_SERVICE_DATABASE_URL || "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";

for (const url of [authUrl, svcUrl]) {
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) throw new Error("Este script só roda contra o Postgres local.");
}

// Credenciais de teste, válidas apenas no banco local.
export const TEST_USERS = [
  { email: "admin@entrelinhas.test", password: "entrelinhas-admin-local", display_name: "Admin", role: "admin" },
  { email: "leitora@entrelinhas.test", password: "entrelinhas-leitora-local", display_name: "Leitora", role: "reader" },
];

const authDb = new pg.Client({ connectionString: authUrl });
const svcDb = new pg.Client({ connectionString: svcUrl });
await authDb.connect();
await svcDb.connect();

try {
  for (const u of TEST_USERS) {
    const meta = { display_name: u.display_name, birth_date: "1990-01-01", terms_accepted: true };
    let { rows } = await authDb.query("select id from users where email = $1", [u.email]);
    let id = rows[0]?.id;
    if (!id) {
      ({ rows } = await authDb.query(
        "insert into users (email, name, email_verified, raw_user_meta_data) values ($1, $2, true, $3::jsonb) returning id",
        [u.email, u.display_name, JSON.stringify(meta)],
      ));
      id = rows[0].id;
      await authDb.query(
        "insert into account (user_id, account_id, provider_id, password) values ($1::uuid, $1::text, 'credential', $2)",
        [id, await hashPassword(u.password)],
      );
    }
    if (u.role === "admin") {
      await svcDb.query("begin");
      await svcDb.query("set local role service_role");
      const res = await svcDb.query("update public.profiles set role = 'admin' where id = $1", [id]);
      await svcDb.query("commit");
      if (!res.rowCount) throw new Error(`Perfil de ${u.email} não encontrado.`);
    }
    console.log(`✓ ${u.email} (${u.role})`);
  }
} finally {
  await authDb.end();
  await svcDb.end();
}
