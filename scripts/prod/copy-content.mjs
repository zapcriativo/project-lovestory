// Copia o CONTEÚDO publicável do banco LOCAL para o de PRODUÇÃO, com conferência (contagem + hash por tabela).
//
//   export LOCAL_DATABASE_URL_SERVICE=...  # opcional; padrão = login app_service do banco de desenvolvimento (127.0.0.1:56432)
//   export PROD_DATABASE_URL_SERVICE='postgres://app_service:<senha>@<host>:<porta>/entrelinhas'
//   node scripts/prod/copy-content.mjs              # dry-run: roda tudo numa transação que é DESFEITA
//   node scripts/prod/copy-content.mjs --apply      # grava (pede o host) — só confirma se a conferência bater
//   --include-drafts: copia também os rascunhos (padrão: só histórias publicadas)
//
// Copia: languages, tags, characters, character_members, stories, categories, series, story_contents, story_assets, story_tags,
// story_characters, story_categories, series_stories e monthly_free_stories (created_by vira NULL: não copiamos perfis), mais as
// traduções: story_translations, story_translation_contents, category_translations, series_translations, character_translations
// e tag_translations (só das histórias/categorias/séries/personagens/tags do escopo), e o catálogo do Prazer Guiado
// (guided_narrators, guided_acts, guided_lines, guided_music; nunca guided_sessions). `languages` é copiada inteira: a origem
// manda (um idioma ativado/desativado ou com outro código de TTS lá também muda no destino).
// Categorias e séries: só as publicadas (todas com --include-drafts); os vínculos só entram quando os dois lados estão no escopo. Mantém UUIDs, status, publish_at e always_free.
// NÃO copia: usuárias, perfis, sessões, assinaturas, biblioteca, progresso, generation_jobs/steps/custos.
// Idempotente (upsert por chave primária; vínculos que sumiram na origem são removidos no destino, só dentro do escopo).
import { banner, checkTarget, confirmHost, connect, die, need, parseArgs } from "./_lib.mjs";
import { readAsService, readScope, sourceUrl } from "./_scope.mjs";

const opts = parseArgs();
banner("copy-content", opts);

const srcUrl = sourceUrl();
const dst = checkTarget("PROD_DATABASE_URL_SERVICE", need("PROD_DATABASE_URL_SERVICE"), { simulate: opts.simulate });
const srcU = new URL(srcUrl);
if (srcU.hostname === dst.host && (srcU.port || "5432") === dst.port && srcU.pathname.replace(/^\//, "") === dst.db) die("Origem e destino são o MESMO banco.");

// ordem respeita as FKs e os gatilhos (casal valida os dois lados). `ids` pode ser uma lista de escopos: os UUIDs de tabelas
// diferentes nunca colidem, então vínculos de duas pontas (story_categories, series_stories) usam a união dos dois.
const TABLES = [
  // sem escopo de ids (todas as linhas); vem primeiro porque stories.original_language e as traduções referenciam languages
  { t: "languages", pk: ["code"], scope: "true", ids: [] },
  { t: "tags", pk: ["id"], scope: "id = any($1::uuid[])", ids: "tags" },
  { t: "characters", pk: ["id"], scope: "id = any($1::uuid[])", ids: "characters" },
  { t: "stories", pk: ["id"], scope: "id = any($1::uuid[])", ids: "stories" },
  { t: "categories", pk: ["id"], scope: "id = any($1::uuid[])", ids: "categories" },
  { t: "series", pk: ["id"], scope: "id = any($1::uuid[])", ids: "series" },
  { t: "character_members", pk: ["couple_id", "member_id"], scope: "couple_id = any($1::uuid[]) and member_id = any($1::uuid[])", ids: "characters", prune: true },
  { t: "story_contents", pk: ["story_id"], scope: "story_id = any($1::uuid[])", ids: "stories" },
  // tradução: metadados antes do corpo (FK composta); `sample` do corpo é coluna gerada e fica fora do INSERT
  { t: "story_translations", pk: ["story_id", "language"], scope: "story_id = any($1::uuid[])", ids: "stories", prune: true },
  { t: "story_translation_contents", pk: ["story_id", "language"], scope: "story_id = any($1::uuid[])", ids: "stories", prune: true },
  { t: "category_translations", pk: ["category_id", "language"], scope: "category_id = any($1::uuid[])", ids: "categories", prune: true },
  { t: "series_translations", pk: ["series_id", "language"], scope: "series_id = any($1::uuid[])", ids: "series", prune: true },
  { t: "character_translations", pk: ["character_id", "language"], scope: "character_id = any($1::uuid[])", ids: "characters", prune: true },
  { t: "tag_translations", pk: ["tag_id", "language"], scope: "tag_id = any($1::uuid[])", ids: "tags", prune: true },
  { t: "story_assets", pk: ["id"], scope: "story_id = any($1::uuid[])", ids: "stories", prune: true },
  { t: "story_tags", pk: ["story_id", "tag_id"], scope: "story_id = any($1::uuid[])", ids: "stories", prune: true },
  { t: "story_characters", pk: ["story_id", "character_id"], scope: "story_id = any($1::uuid[])", ids: "stories", prune: true },
  { t: "story_categories", pk: ["story_id", "category_id"], scope: "story_id = any($1::uuid[]) and category_id = any($1::uuid[])", ids: ["stories", "categories"], prune: true },
  { t: "series_stories", pk: ["story_id"], scope: "story_id = any($1::uuid[]) and series_id = any($1::uuid[])", ids: ["stories", "series"], prune: true },
  { t: "monthly_free_stories", pk: ["id"], scope: "story_id = any($1::uuid[])", ids: "stories", prune: true, nullify: ["created_by"] },
  // Prazer Guiado: catálogo inteiro, espelhado (UUIDs fixos no seed da migration; rascunhos ficam invisíveis pelo RLS).
  // O escopo cita $1 (lista vazia) só porque o prune usa $1/$2. guided_sessions (métrica de usuárias) NUNCA é copiada.
  { t: "guided_narrators", pk: ["id"], scope: "$1::uuid[] is not null", ids: [], prune: true },
  { t: "guided_acts", pk: ["id"], scope: "$1::uuid[] is not null", ids: [], prune: true },
  { t: "guided_lines", pk: ["id"], scope: "$1::uuid[] is not null", ids: [], prune: true },
  { t: "guided_music", pk: ["id"], scope: "$1::uuid[] is not null", ids: [], prune: true, nullify: ["queue_id"] },
];
const IGNORED_IN_HASH = ["updated_at"]; // gatilhos *_updated_at renovam a data ao gravar
const BATCH = 100;
const colInfo = async (c, t) => (await c.query("select column_name, is_generated = 'ALWAYS' as gen from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position", [t])).rows;
const cols = async (c, t) => (await colInfo(c, t)).map((r) => r.column_name);

// `languages` não tem escopo de ids: a consulta não usa $1 (e o pg recusa parâmetro não referenciado)
const scopeParams = (scope, ids) => (scope.includes("$1") ? [ids] : []);

const hashSql = (t, pk, scope, nullify = []) => {
  const drop = [...IGNORED_IN_HASH, ...nullify].map((c) => `- '${c}'`).join(" ");
  return `select count(*)::int n, coalesce(md5(string_agg((to_jsonb(x) ${drop})::text, '|' order by ${pk.map((c) => `x.${c}::text`).join(", ")})), '') h from public.${t} x where ${scope}`;
};

const src = await connect(srcUrl);
const dstDb = await connect(dst.url);
let failed = false;
try {
  const scope = await readAsService(src, (c) => readScope(c, opts));
  console.log(`Escopo: ${scope.stories.length} histórias${opts.includeDrafts ? " (com rascunhos)" : " publicadas"}, ${scope.characters.length} personagens, ${scope.tags.length} tags, ${scope.categories.length} categorias, ${scope.series.length} séries`);
  if (!scope.stories.length) console.log("aviso: nenhuma história no escopo.");
  if (opts.apply) await confirmHost(dst.host, "no banco em");

  await dstDb.query("begin");
  await dstDb.query("set local role service_role");
  await src.query("begin read only");
  await src.query("set local role service_role");

  const report = [];
  for (const spec of TABLES) {
    const ids = [].concat(spec.ids).flatMap((k) => scope[k]);
    const sc = await cols(src, spec.t);
    const dc = await cols(dstDb, spec.t);
    if (sc.join() !== dc.join()) die(`Colunas de ${spec.t} diferem entre origem e destino. Origem: ${sc.join(",")} | Destino: ${dc.join(",")}. Aplique as migrations (setup-db).`);

    const rows = (await src.query(`select coalesce(jsonb_agg(to_jsonb(x) order by ${spec.pk.map((c) => `x.${c}::text`).join(", ")}), '[]'::jsonb) r from public.${spec.t} x where ${spec.scope}`, scopeParams(spec.scope, ids))).rows[0].r;
    if (spec.nullify) for (const r of rows) for (const c of spec.nullify) r[c] = null;

    if (spec.t === "tags") {
      // O seed cria tags com UUIDs próprios: reaproveita a linha do mesmo slug trocando o id pelo da origem (se ninguém a usa ainda).
      for (const r of rows) {
        const clash = (await dstDb.query("select id from public.tags where slug = $1 and id <> $2", [r.slug, r.id])).rows[0];
        if (!clash) continue;
        const used = (await dstDb.query("select 1 from public.story_tags where tag_id = $1 limit 1", [clash.id])).rowCount;
        if (used) die(`A tag "${r.slug}" já existe no destino com outro id e já está em uso: resolva manualmente.`);
        await dstDb.query("update public.tags set id = $1 where id = $2", [r.id, clash.id]);
      }
    }

    // Remove ANTES de gravar: o vínculo que saiu da origem não pode colidir com um que entrou (ex.: posição de série).
    let pruned = 0;
    if (spec.prune) {
      const res = await dstDb.query(
        `delete from public.${spec.t} x where ${spec.scope}
           and (${spec.pk.map((c) => `x.${c}`).join(", ")}) not in (select ${spec.pk.join(", ")} from jsonb_populate_recordset(null::public.${spec.t}, $2::jsonb))`,
        [ids, JSON.stringify(rows.map((r) => Object.fromEntries(spec.pk.map((c) => [c, r[c]]))))],
      );
      pruned = res.rowCount;
    }

    // colunas geradas (ex.: story_contents.sample) são recalculadas pelo banco: ficam fora do INSERT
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

    // as colunas anuladas (created_by) ficam fora do hash dos dois lados
    const a = (await src.query(hashSql(spec.t, spec.pk, spec.scope, spec.nullify), scopeParams(spec.scope, ids))).rows[0];
    const b = (await dstDb.query(hashSql(spec.t, spec.pk, spec.scope, spec.nullify), scopeParams(spec.scope, ids))).rows[0];
    const same = a.n === b.n && a.h === b.h;
    if (!same) failed = true;
    report.push({ tabela: spec.t, origem: a.n, destino: b.n, novas: inserted, atualizadas: updated, removidas: pruned, hash: same ? "ok" : "DIVERGE" });
  }
  console.table(report);

  if (failed) {
    await dstDb.query("rollback");
    die("Conferência divergiu: NADA foi gravado (transação desfeita).", 1);
  }
  if (opts.apply) {
    await dstDb.query("commit");
    console.log("\n✓ Conteúdo gravado e conferido (contagem e hash por tabela iguais).");
  } else {
    await dstDb.query("rollback");
    console.log("\nDRY-RUN: tudo foi executado numa transação DESFEITA (nada gravado); a conferência passou. Rode com --apply.");
  }
} finally {
  await src.query("rollback").catch(() => {});
  await src.end().catch(() => {});
  await dstDb.end().catch(() => {});
}
