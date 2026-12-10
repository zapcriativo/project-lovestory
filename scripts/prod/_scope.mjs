// Escopo do conteúdo copiado para produção (compartilhado por copy-content.mjs e copy-files.mjs).
// Regra: histórias PUBLICADAS (ou todas, com --include-drafts), as personagens ligadas a elas (mais as já publicadas e os
// vínculos de casal), tags, categorias e séries (só as publicadas, ou todas com --include-drafts; o dono de uma série entra
// no escopo de personagens), o "grátis do mês" e o catálogo inteiro do Prazer Guiado (narradoras, atos, falas, músicas). Nunca usuárias, perfis, sessões, assinaturas, biblioteca, progresso, jobs de geração.
import { isLocalHost, die } from "./_lib.mjs";

export const DEV_SERVICE_URL = "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";

/** URL do banco de ORIGEM (sempre local). */
export function sourceUrl() {
  const url = process.env.LOCAL_DATABASE_URL_SERVICE || DEV_SERVICE_URL;
  const u = new URL(url);
  if (!isLocalHost(u.hostname)) die("LOCAL_DATABASE_URL_SERVICE precisa ser um Postgres LOCAL (a origem do conteúdo).");
  return url;
}

/** Roda `fn(tx)` numa transação somente leitura como service_role (ignora RLS) e a encerra. */
export async function readAsService(client, fn) {
  await client.query("begin read only");
  try {
    await client.query("set local role service_role");
    return await fn(client);
  } finally {
    await client.query("rollback");
  }
}

export async function readScope(client, { includeDrafts }) {
  const stories = (await client.query(`select id from public.stories ${includeDrafts ? "" : "where status = 'published'"} order by id`)).rows.map((r) => r.id);
  const where = includeDrafts ? "" : "where published";
  const categories = (await client.query(`select id from public.categories ${where} order by id`)).rows.map((r) => r.id);
  const series = (await client.query(`select id from public.series ${where} order by id`)).rows.map((r) => r.id);
  const chars = new Set(
    (
      await client.query(
        `select id from public.characters
          where status = 'published'
             or id in (select character_id from public.story_characters where story_id = any($1::uuid[]))
             or id in (select character_id from public.series where id = any($2::uuid[]) and character_id is not null)`,
        [stories, series],
      )
    ).rows.map((r) => r.id),
  );
  // vínculos de casal: puxa os dois lados para dentro do escopo
  for (let i = 0; i < 2; i++) {
    const more = (
      await client.query(
        "select couple_id, member_id from public.character_members where couple_id = any($1::uuid[]) or member_id = any($1::uuid[])",
        [[...chars]],
      )
    ).rows;
    for (const m of more) {
      chars.add(m.couple_id);
      chars.add(m.member_id);
    }
  }
  const tags = (await client.query("select id from public.tags order by id")).rows.map((r) => r.id);
  return { stories, characters: [...chars].sort(), tags, categories, series };
}

/** Arquivos referenciados pelo escopo: [{ bucket, path, ref }] (bucket lógico = prefixo no S3). */
export async function readFileRefs(client, scope) {
  const refs = [];
  const add = (bucket, path, ref) => path && refs.push({ bucket, path, ref });
  for (const r of (await client.query("select id, cover_path, narration_path from public.stories where id = any($1::uuid[])", [scope.stories])).rows) {
    add("covers", r.cover_path, `stories.cover_path ${r.id}`);
    add("story-media", r.narration_path, `stories.narration_path ${r.id}`);
  }
  for (const r of (await client.query("select id, path from public.story_assets where story_id = any($1::uuid[])", [scope.stories])).rows) {
    add("story-media", r.path, `story_assets.path ${r.id}`);
  }
  // narrações das traduções: story-media/<story_id>/<lang>/narracao-xxxx.mp3
  for (const r of (await client.query("select story_id, language, narration_path from public.story_translations where story_id = any($1::uuid[])", [scope.stories])).rows) {
    add("story-media", r.narration_path, `story_translations.narration_path ${r.story_id}/${r.language}`);
  }
  for (const r of (await client.query("select id, avatar_path from public.characters where id = any($1::uuid[])", [scope.characters])).rows) {
    add("character-avatars", r.avatar_path, `characters.avatar_path ${r.id}`);
  }
  for (const r of (await client.query("select id, cover_path from public.categories where id = any($1::uuid[])", [scope.categories])).rows) {
    add("covers", r.cover_path, `categories.cover_path ${r.id}`);
  }
  for (const r of (await client.query("select id, cover_path from public.series where id = any($1::uuid[])", [scope.series])).rows) {
    add("covers", r.cover_path, `series.cover_path ${r.id}`);
  }
  // Prazer Guiado: o catálogo vai inteiro (as linhas não publicadas ficam invisíveis em produção pelo RLS).
  for (const r of (await client.query("select id, avatar_path from public.guided_narrators")).rows) {
    add("character-avatars", r.avatar_path, `guided_narrators.avatar_path ${r.id}`);
  }
  for (const r of (await client.query("select id, image_path from public.guided_acts")).rows) {
    add("guided-media", r.image_path, `guided_acts.image_path ${r.id}`);
  }
  for (const r of (await client.query("select id, audio_path, audio_parts from public.guided_lines")).rows) {
    add("guided-media", r.audio_path, `guided_lines.audio_path ${r.id}`);
    // Fala dividida por [playmusic]/[pausemusic]: um arquivo por parte (path nulo = parte só com a ação de música).
    if (Array.isArray(r.audio_parts)) {
      r.audio_parts.forEach((p, i) => {
        if (p && typeof p.path === "string" && p.path) add("guided-media", p.path, `guided_lines.audio_parts[${i}] ${r.id}`);
      });
    }
  }
  for (const r of (await client.query("select id, audio_path from public.guided_music")).rows) {
    add("guided-media", r.audio_path, `guided_music.audio_path ${r.id}`);
  }
  return refs;
}
