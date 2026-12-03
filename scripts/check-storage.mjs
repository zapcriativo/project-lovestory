// Smoke test do Storage (bucket story-media) e do acesso por plano, com as contas de scripts/seed-users.mjs:
//  - admin envia mídia;
//  - leitora no plano grátis: URL assinada só da grátis do mês; da história comum, negada;
//  - leitora não envia arquivo; texto completo só da grátis do mês; amostra das outras.
// Uso: node --env-file=.env.local scripts/check-storage.mjs   (depois de pnpm db:reset && pnpm seed:users)
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const login = async (email, password) => {
  const c = createClient(url, key, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
};

const admin = await login("admin@entrelinhas.test", "entrelinhas-admin-local");
const reader = await login("leitora@entrelinhas.test", "entrelinhas-leitora-local");

const { data: stories } = await admin.from("story_catalog").select("id, slug, is_free_now, publish_at, status").eq("status", "published");
const released = stories.filter((s) => new Date(s.publish_at) <= new Date());
const free = released.find((s) => s.is_free_now);
const regular = released.find((s) => !s.is_free_now);
if (!free || !regular) throw new Error("Seed sem grátis do mês vigente ou sem história comum. Rode pnpm db:reset.");

const bytes = new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0, 0, 0]);
const media = (c) => c.storage.from("story-media");
let failures = 0;
const check = (label, ok) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FALHOU"} ${label}`);
};

for (const s of [free, regular]) {
  const up = await media(admin).upload(`${s.id}/check.mp3`, new Blob([bytes], { type: "audio/mpeg" }), { contentType: "audio/mpeg", upsert: true });
  check(`admin envia mídia (${s.slug})`, !up.error);
}

const signedFree = await media(reader).createSignedUrl(`${free.id}/check.mp3`, 60);
check(`grátis: URL assinada da grátis do mês (${free.slug})`, Boolean(signedFree.data?.signedUrl));
const signedRegular = await media(reader).createSignedUrl(`${regular.id}/check.mp3`, 60);
check(`grátis: sem URL da história comum (${regular.slug})`, !signedRegular.data?.signedUrl);

const hack = await media(reader).upload(`${regular.id}/hack.mp3`, new Blob([bytes], { type: "audio/mpeg" }));
check("grátis: não envia arquivo", Boolean(hack.error));

const { data: fullFree } = await reader.from("story_contents").select("story_id").eq("story_id", free.id);
check("grátis: texto completo da grátis do mês", fullFree?.length === 1);
const { data: fullRegular } = await reader.from("story_contents").select("story_id").eq("story_id", regular.id);
check("grátis: sem texto completo da história comum", fullRegular?.length === 0);
const { data: sample } = await reader.rpc("story_sample", { p_story: regular.id });
check(`grátis: amostra da história comum (${Math.round((sample?.[0]?.sample_ratio ?? 0) * 100)}%)`, Boolean(sample?.[0]?.sample));

await media(admin).remove([free, regular].map((s) => `${s.id}/check.mp3`));
if (failures) {
  console.error(`${failures} verificação(ões) falharam.`);
  process.exit(1);
}
