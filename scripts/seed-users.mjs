// Cria as contas de teste locais (idempotente). Só para o Supabase local.
// Uso: pnpm seed:users
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) throw new Error("Defina NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SECRET_KEY (.env.local).");
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error("Este script só roda contra o Supabase local.");

// Credenciais de teste, válidas apenas no banco local.
export const TEST_USERS = [
  { email: "admin@entrelinhas.test", password: "entrelinhas-admin-local", display_name: "Admin", role: "admin" },
  { email: "leitora@entrelinhas.test", password: "entrelinhas-leitora-local", display_name: "Leitora", role: "reader" },
];

const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

for (const u of TEST_USERS) {
  const { data, error } = await admin.auth.admin.createUser({
    email: u.email,
    password: u.password,
    email_confirm: true,
    user_metadata: { display_name: u.display_name, birth_date: "1990-01-01", terms_accepted: true },
  });
  let id = data?.user?.id;
  if (error) {
    if (!/already been registered|already exists/i.test(error.message)) throw error;
    const { data: list } = await admin.auth.admin.listUsers();
    id = list.users.find((x) => x.email === u.email)?.id;
  }
  if (id && u.role === "admin") {
    const { error: roleError } = await admin.from("profiles").update({ role: "admin" }).eq("id", id);
    if (roleError) throw roleError;
  }
  console.log(`✓ ${u.email} (${u.role})`);
}
