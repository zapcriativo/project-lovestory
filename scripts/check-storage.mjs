// Smoke test do Storage: admin envia, leitora sem vaga não acessa nem envia. Uso: node --env-file=.env.local scripts/check-storage.mjs
import { createClient } from "@supabase/supabase-js";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const login = async (email, password) => { const c = createClient(url, key, { auth: { persistSession: false } }); const { error } = await c.auth.signInWithPassword({ email, password }); if (error) throw error; return c; };
const admin = await login("admin@entrelinhas.test", "entrelinhas-admin-local");
const { data: chs } = await admin.from("chapters").select("id, number, stories!inner(slug)").eq("stories.slug", "verao-em-ubatuba").in("number", [1, 2]).order("number");
const bytes = new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0, 0, 0]);
for (const c of chs) {
  const path = `${c.id}/check.mp3`;
  const up = await admin.storage.from("chapter-media").upload(path, new Blob([bytes], { type: "audio/mpeg" }), { contentType: "audio/mpeg", upsert: true });
  console.log(`admin upload cap ${c.number}:`, up.error ? up.error.message : "ok");
}
const reader = await login("leitora@entrelinhas.test", "entrelinhas-leitora-local");
for (const c of chs) {
  const { data, error } = await reader.storage.from("chapter-media").createSignedUrl(`${c.id}/check.mp3`, 60);
  console.log(`leitora (sem vaga) cap ${c.number}:`, data?.signedUrl ? "URL assinada OK" : `negado (${error?.message})`);
}
const r = await reader.storage.from("chapter-media").upload(`${chs[0].id}/hack.mp3`, new Blob([bytes], { type: "audio/mpeg" }));
console.log("leitora upload:", r.error ? `negado (${r.error.message})` : "PERMITIDO (bug)");
await admin.storage.from("chapter-media").remove(chs.map((c) => `${c.id}/check.mp3`));
