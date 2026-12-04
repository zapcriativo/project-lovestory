// Smoke test do Storage (bucket story-media) e do acesso por plano, com as contas de scripts/seed-users.mjs.
// Cria as próprias histórias (prefixo "check-storage-") e apaga tudo no fim — não depende do seed:
//  - admin envia mídia;
//  - leitora no plano grátis: URL assinada e texto completo só da "sempre grátis" e da grátis do mês;
//    da história comum, negados (só a amostra);
//  - leitora não envia arquivo.
// Uso: node --env-file=.env.local scripts/check-storage.mjs   (depois de pnpm seed:users)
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

let failures = 0;
const check = (label, ok) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FALHOU"} ${label}`);
};

// Fixtures ----------------------------------------------------------------------------
const PREFIX = "check-storage-";
const body = Array.from({ length: 8 }, (_, i) => `Parágrafo ${i + 1}. ${"Texto de teste do armazenamento. ".repeat(3)}`).join("\n\n");
const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString();

async function cleanup() {
  const { data: olds } = await admin.from("stories").select("id").like("slug", `${PREFIX}%`);
  for (const s of olds ?? []) {
    const { data: files } = await admin.storage.from("story-media").list(s.id);
    if (files?.length) await admin.storage.from("story-media").remove(files.map((f) => `${s.id}/${f.name}`));
  }
  if (olds?.length) await admin.from("stories").delete().in("id", olds.map((s) => s.id));
}

await cleanup(); // sobra de uma execução interrompida
const fixtures = [
  { slug: `${PREFIX}comum`, title: "Check: comum", always_free: false },
  { slug: `${PREFIX}sempre`, title: "Check: sempre grátis", always_free: true },
  { slug: `${PREFIX}mes`, title: "Check: grátis do mês", always_free: false },
];
const { data: created, error: createError } = await admin
  .from("stories")
  .insert(fixtures.map((f) => ({ ...f, status: "draft", publish_at: yesterday })))
  .select("id, slug");
if (createError) throw createError;
const bySlug = Object.fromEntries(created.map((s) => [s.slug.slice(PREFIX.length), s]));
const { error: textError } = await admin.from("story_contents").insert(created.map((s) => ({ story_id: s.id, body })));
if (textError) throw textError;
await admin.from("stories").update({ status: "published" }).in("id", created.map((s) => s.id));

// Grátis do mês: só dá para criar se não houver outra janela vigente (uma por vez).
const { error: windowError } = await admin
  .from("monthly_free_stories")
  .insert({ story_id: bySlug.mes.id, starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 3600_000).toISOString() });
const openStories = [{ label: "sempre grátis", story: bySlug.sempre }];
if (windowError?.code === "23P01") console.log("--   grátis do mês pulada: já existe uma janela vigente no banco.");
else if (windowError) throw windowError;
else openStories.push({ label: "grátis do mês", story: bySlug.mes });

// Verificações ------------------------------------------------------------------------
try {
  const bytes = new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0, 0, 0]);
  const media = (c) => c.storage.from("story-media");
  const regular = bySlug.comum;

  for (const s of [regular, ...openStories.map((o) => o.story)]) {
    const up = await media(admin).upload(`${s.id}/check.mp3`, new Blob([bytes], { type: "audio/mpeg" }), { contentType: "audio/mpeg", upsert: true });
    check(`admin envia mídia (${s.slug})`, !up.error);
  }

  for (const { label, story } of openStories) {
    const signed = await media(reader).createSignedUrl(`${story.id}/check.mp3`, 60);
    check(`grátis: URL assinada da ${label}`, Boolean(signed.data?.signedUrl));
    const { data: full } = await reader.from("story_contents").select("story_id").eq("story_id", story.id);
    check(`grátis: texto completo da ${label}`, full?.length === 1);
  }

  const signedRegular = await media(reader).createSignedUrl(`${regular.id}/check.mp3`, 60);
  check("grátis: sem URL da história comum", !signedRegular.data?.signedUrl);
  const hack = await media(reader).upload(`${regular.id}/hack.mp3`, new Blob([bytes], { type: "audio/mpeg" }));
  check("grátis: não envia arquivo", Boolean(hack.error));
  const { data: fullRegular } = await reader.from("story_contents").select("story_id").eq("story_id", regular.id);
  check("grátis: sem texto completo da história comum", fullRegular?.length === 0);
  const { data: sample } = await reader.rpc("story_sample", { p_story: regular.id });
  check(`grátis: amostra da história comum (${Math.round((sample?.[0]?.sample_ratio ?? 0) * 100)}%)`, Boolean(sample?.[0]?.sample));
} finally {
  await cleanup();
}

if (failures) {
  console.error(`${failures} verificação(ões) falharam.`);
  process.exit(1);
}
