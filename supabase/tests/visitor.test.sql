-- Site aberto (migration 20261228000000): o visitante (anon, sem login) lê como uma conta GRÁTIS.
-- Catálogo publicado e amostra (~25%) de toda história lançada, sem áudio; texto e áudio inteiros só da "sempre grátis"
-- e da "grátis do mês" na janela; imagem comum da amostra sim, íntima nunca fora do acesso completo. Rascunho e agendada
-- não existem para ele. Nada pessoal (perfil, assinatura, biblioteca, progresso, Prazer Guiado) e nenhuma escrita.
begin;
create extension if not exists pgtap with schema extensions;
select plan(65);

-- Fixtures ---------------------------------------------------------------------
insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('e8000000-0000-0000-0000-000000000001', 'v-pub', 'Paga', 'published', now() - interval '3 days', false),
  ('e8000000-0000-0000-0000-000000000002', 'v-free', 'Grátis do mês', 'published', now() - interval '3 days', false),
  ('e8000000-0000-0000-0000-000000000003', 'v-always', 'Sempre grátis', 'published', now() - interval '3 days', true),
  ('e8000000-0000-0000-0000-000000000004', 'v-draft', 'Rascunho', 'draft', now() - interval '3 days', false),
  ('e8000000-0000-0000-0000-000000000005', 'v-future', 'Agendada', 'published', now() + interval '2 days', false),
  ('e8000000-0000-0000-0000-000000000006', 'v-always-draft', 'Sempre grátis em rascunho', 'draft', now() - interval '3 days', true),
  ('e8000000-0000-0000-0000-000000000007', 'v-always-future', 'Sempre grátis agendada', 'published', now() + interval '2 days', true);
delete from public.monthly_free_stories;
insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
  ('e8000000-0000-0000-0000-000000000002', now() - interval '1 day', now() + interval '20 days');

-- Cada história: 8 parágrafos de 100 caracteres (amostra = 2 primeiros), cena depois do 1º e íntima depois do 6º.
insert into public.story_assets (id, story_id, kind, path)
select ('f8' || lpad(n::text, 2, '0') || '0000-0000-0000-0000-00000000000' || k)::uuid,
  ('e8000000-0000-0000-0000-00000000000' || n)::uuid,
  (case k when 1 then 'image' when 2 then 'intimate_image' else 'audio' end)::public.asset_kind,
  'e8000000-0000-0000-0000-00000000000' || n || '/' || case k when 1 then 'cena.webp' when 2 then 'intima.webp' else 'narracao.mp3' end
from generate_series(1, 7) n cross join generate_series(1, 3) k;
insert into public.story_contents (story_id, body)
select ('e8000000-0000-0000-0000-00000000000' || n)::uuid,
  (select string_agg(
     rpad('Parágrafo ' || p || '.', 99, ' x') || '.'
       || case p when 1 then E'\n\n{{asset:f8' || lpad(n::text, 2, '0') || '0000-0000-0000-0000-000000000001}}'
                 when 6 then E'\n\n---\n\n{{asset:f8' || lpad(n::text, 2, '0') || '0000-0000-0000-0000-000000000002}}'
                 else '' end,
     E'\n\n' order by p) from generate_series(1, 8) p)
from generate_series(1, 7) n;

insert into public.characters (id, slug, name, kind, age, status) values
  ('a8000000-0000-0000-0000-000000000001', 'v-char', 'Personagem publicada', 'individual', 30, 'published'),
  ('a8000000-0000-0000-0000-000000000002', 'v-char-draft', 'Personagem rascunho', 'individual', 31, 'draft');
insert into public.story_characters (story_id, character_id, role) values
  ('e8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'protagonist'),
  ('e8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000002', 'supporting');
-- Vincular a uma história lançada publica a personagem (gatilho); volta a rascunho para testar a visibilidade.
update public.characters set status = 'draft' where id = 'a8000000-0000-0000-0000-000000000002';
insert into public.categories (id, slug, name, published) values
  ('c8000000-0000-0000-0000-000000000001', 'v-cat', 'Categoria', true),
  ('c8000000-0000-0000-0000-000000000002', 'v-cat-draft', 'Categoria rascunho', false);
insert into public.story_categories (story_id, category_id) values
  ('e8000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000001'),
  ('e8000000-0000-0000-0000-000000000004', 'c8000000-0000-0000-0000-000000000001'),
  ('e8000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000002');
insert into public.series (id, slug, title, published) values
  ('b8000000-0000-0000-0000-000000000001', 'v-serie', 'Série', true),
  ('b8000000-0000-0000-0000-000000000002', 'v-serie-draft', 'Série rascunho', false);
insert into public.series_stories (story_id, series_id, position) values
  ('e8000000-0000-0000-0000-000000000001', 'b8000000-0000-0000-0000-000000000001', 1),
  ('e8000000-0000-0000-0000-000000000004', 'b8000000-0000-0000-0000-000000000001', 2),
  ('e8000000-0000-0000-0000-000000000003', 'b8000000-0000-0000-0000-000000000002', 1);
insert into public.tags (id, slug, name, kind, sort_order) values ('98000000-0000-0000-0000-000000000001', 'v-tag', 'Tag', 'style', 999);
insert into public.story_tags (story_id, tag_id) values
  ('e8000000-0000-0000-0000-000000000001', '98000000-0000-0000-0000-000000000001'),
  ('e8000000-0000-0000-0000-000000000004', '98000000-0000-0000-0000-000000000001');
insert into public.story_translations (story_id, language, title, source_hash) values
  ('e8000000-0000-0000-0000-000000000001', 'en', 'Paid EN', 'x'),
  ('e8000000-0000-0000-0000-000000000003', 'en', 'Always EN', 'x'),
  ('e8000000-0000-0000-0000-000000000004', 'en', 'Draft EN', 'x');
insert into public.story_translation_contents (story_id, language, body) values
  ('e8000000-0000-0000-0000-000000000001', 'en', 'Paid body EN.'),
  ('e8000000-0000-0000-0000-000000000003', 'en', 'Always body EN.');

-- Visitante: regra de acesso ----------------------------------------------------
set local role anon;
select is(public.story_access('e8000000-0000-0000-0000-000000000001'), 'sample', 'visitante: história paga = amostra');
select is(public.story_access('e8000000-0000-0000-0000-000000000002'), 'full', 'visitante: grátis do mês na janela = completo');
select is(public.story_access('e8000000-0000-0000-0000-000000000003'), 'full', 'visitante: sempre grátis = completo');
select is(public.story_access('e8000000-0000-0000-0000-000000000004'), 'none', 'visitante: rascunho = nada');
select is(public.story_access('e8000000-0000-0000-0000-000000000005'), 'none', 'visitante: agendada = nada');
select is(public.story_access('e8000000-0000-0000-0000-000000000006'), 'none', 'visitante: sempre grátis em rascunho = nada');
select is(public.story_access('e8000000-0000-0000-0000-000000000007'), 'none', 'visitante: sempre grátis agendada = nada');
select is(public.story_access(gen_random_uuid()), 'none', 'visitante: história inexistente = nada');
select is(public.has_premium(), false, 'visitante: sem Premium');
select is(public.premium_source(), null, 'visitante: sem origem de Premium');

-- Catálogo -----------------------------------------------------------------------
select set_eq($$ select slug from public.stories where slug like 'v-%' $$, $$ values ('v-pub'), ('v-free'), ('v-always') $$,
  'visitante: só histórias lançadas (sem rascunho nem agendada)');
select set_eq($$ select slug from public.story_catalog where slug like 'v-%' $$, $$ values ('v-pub'), ('v-free'), ('v-always') $$,
  'visitante: story_catalog só lançadas');
select is((select is_free_now from public.story_catalog where slug = 'v-free'), true, 'visitante: catálogo mostra a grátis do mês');
select is((select count(*)::int from public.monthly_free_stories), 1, 'visitante: vê só a janela vigente da grátis do mês');
select is((select count(*)::int from public.story_tags where tag_id = '98000000-0000-0000-0000-000000000001'), 1, 'visitante: vínculo de tag só de história lançada');
select is((select count(*)::int from public.tags where slug = 'v-tag'), 1, 'visitante: lê as tags');
select set_eq($$ select slug from public.characters where slug like 'v-char%' $$, $$ values ('v-char') $$, 'visitante: só personagem publicada');
select is((select count(*)::int from public.story_characters where story_id = 'e8000000-0000-0000-0000-000000000001'), 1,
  'visitante: elenco sem personagem em rascunho');
select is((select protagonist_stories from public.character_catalog where slug = 'v-char'), 1, 'visitante: character_catalog conta história lançada');
select set_eq($$ select slug from public.categories where slug like 'v-cat%' $$, $$ values ('v-cat') $$, 'visitante: só categoria publicada');
select is((select count(*)::int from public.story_categories where category_id = 'c8000000-0000-0000-0000-000000000001'), 1,
  'visitante: vínculo de categoria só de história lançada');
select is((select published_stories from public.category_catalog where slug = 'v-cat'), 1, 'visitante: category_catalog conta só lançadas');
select set_eq($$ select slug from public.series where slug like 'v-serie%' $$, $$ values ('v-serie') $$, 'visitante: só série publicada');
select is((select count(*)::int from public.series_stories where series_id = 'b8000000-0000-0000-0000-000000000001'), 1,
  'visitante: vínculo de série só de história lançada');
select is((select published_stories from public.series_catalog where slug = 'v-serie'), 1, 'visitante: series_catalog conta só lançadas');
select is((select count(*)::int from public.story_translations where story_id = 'e8000000-0000-0000-0000-000000000004'), 0,
  'visitante: sem tradução de rascunho');
select is((select count(*)::int from public.story_translations where story_id = 'e8000000-0000-0000-0000-000000000001'), 1,
  'visitante: tradução de história lançada');
select is(public.story_in_language('e8000000-0000-0000-0000-000000000001', 'en'), true, 'visitante: filtro por idioma funciona');
select is((select published_stories from public.series_story_counts() where series_id = 'b8000000-0000-0000-0000-000000000001'), 1,
  'visitante: contagem de série por idioma');

-- Texto: só a amostra (ou o completo das abertas a todos) ------------------------------
select is((select count(*)::int from public.story_contents where story_id = 'e8000000-0000-0000-0000-000000000001'), 0,
  'visitante: texto completo de história paga negado');
select set_eq($$ select story_id::text from public.story_contents $$,
  $$ values ('e8000000-0000-0000-0000-000000000002'), ('e8000000-0000-0000-0000-000000000003') $$,
  'visitante: texto completo só da grátis do mês e da sempre grátis (nunca rascunho/agendada)');
select is((select count(*)::int from public.story_translation_contents where story_id = 'e8000000-0000-0000-0000-000000000001'), 0,
  'visitante: tradução completa de história paga negada');
select is((select count(*)::int from public.story_translation_contents where story_id = 'e8000000-0000-0000-0000-000000000003'), 1,
  'visitante: tradução completa da sempre grátis liberada');
select is((select count(*)::int from public.story_sample('e8000000-0000-0000-0000-000000000001')), 1, 'visitante: recebe a amostra da história paga');
select ok((select sample like '%Parágrafo 2.%' and sample not like '%Parágrafo 3.%' from public.story_sample('e8000000-0000-0000-0000-000000000001')),
  'visitante: a amostra vai só até o 2º parágrafo');
select ok((select sample_ratio > 0 and sample_ratio < 0.5 from public.story_sample('e8000000-0000-0000-0000-000000000001')),
  'visitante: fração da amostra entre 0 e 50%');
select is((select count(*)::int from public.story_sample('e8000000-0000-0000-0000-000000000004')), 0, 'visitante: sem amostra de rascunho');
select is((select count(*)::int from public.story_sample('e8000000-0000-0000-0000-000000000005')), 0, 'visitante: sem amostra de agendada');
select is((select count(*)::int from public.story_sample_ratios(array[
  'e8000000-0000-0000-0000-000000000001'::uuid, 'e8000000-0000-0000-0000-000000000004', 'e8000000-0000-0000-0000-000000000005'])), 1,
  'visitante: frações da amostra só de história lançada');

-- Mídia: URL assinada só depois destas funções -----------------------------------------
select is((select count(*)::int from public.story_assets where story_id = 'e8000000-0000-0000-0000-000000000001'), 0,
  'visitante: assets (áudio, íntimas) de história paga negados');
select is((select count(*)::int from public.story_assets where story_id = 'e8000000-0000-0000-0000-000000000004'), 0, 'visitante: assets de rascunho negados');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000001/cena.webp'), true, 'visitante: imagem comum da amostra liberada');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000001/intima.webp'), false, 'visitante: íntima de história paga negada');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000001/narracao.mp3'), false, 'visitante: áudio de história paga negado');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000003/narracao.mp3'), true, 'visitante: áudio da sempre grátis liberado');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000003/intima.webp'), true, 'visitante: íntima da sempre grátis (acesso completo) liberada');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000002/narracao.mp3'), true, 'visitante: áudio da grátis do mês na janela liberado');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000004/cena.webp'), false, 'visitante: mídia de rascunho negada');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000005/cena.webp'), false, 'visitante: mídia de agendada negada');
select is(public.can_read_story_media('e8000000-0000-0000-0000-000000000006/narracao.mp3'), false, 'visitante: áudio de sempre grátis em rascunho negado');
select set_eq(
  $$ select * from public.readable_story_media(array['e8000000-0000-0000-0000-000000000001/cena.webp',
       'e8000000-0000-0000-0000-000000000001/intima.webp', 'e8000000-0000-0000-0000-000000000001/narracao.mp3',
       'e8000000-0000-0000-0000-000000000004/cena.webp', 'e8000000-0000-0000-0000-000000000003/narracao.mp3']) $$,
  $$ values ('e8000000-0000-0000-0000-000000000001/cena.webp'), ('e8000000-0000-0000-0000-000000000003/narracao.mp3') $$,
  'visitante: readable_story_media devolve só o que pode ler');
select results_eq(
  $$ select asset_id::text, locked, path is null from public.story_inline_images('e8000000-0000-0000-0000-000000000001') order by paragraph $$,
  $$ values ('f8010000-0000-0000-0000-000000000001', false, false) $$,
  'visitante: imagens da amostra (a íntima do parágrafo 6 fica fora dela)');

-- Nada pessoal, nenhuma escrita ---------------------------------------------------
select throws_ok($$ select * from public.profiles $$, '42501', null, 'visitante: sem acesso a profiles');
select throws_ok($$ select * from public.subscriptions $$, '42501', null, 'visitante: sem acesso a subscriptions');
select throws_ok($$ select * from public.library_entries $$, '42501', null, 'visitante: sem biblioteca');
select throws_ok($$ select * from public.reading_progress $$, '42501', null, 'visitante: sem progresso');
select throws_ok($$ select * from public.guided_acts $$, '42501', null, 'visitante: sem catálogo do Prazer Guiado');
select throws_ok($$ select public.can_use_guided() $$, '42501', null, 'visitante: não chama can_use_guided');
select throws_ok($$ update public.stories set title = 'x' $$, '42501', null, 'visitante: não altera história');
select throws_ok($$ insert into public.reading_progress (user_id, story_id, position) values (gen_random_uuid(), 'e8000000-0000-0000-0000-000000000001', 0.1) $$,
  '42501', null, 'visitante: não grava progresso');

-- Fora da janela / desligando "sempre grátis": volta à amostra ----------------------
reset role;
update public.monthly_free_stories set ends_at = now() - interval '1 minute' where story_id = 'e8000000-0000-0000-0000-000000000002';
update public.stories set always_free = false where id = 'e8000000-0000-0000-0000-000000000003';
set local role anon;
select is(public.story_access('e8000000-0000-0000-0000-000000000002'), 'sample', 'visitante: fim da janela do mês volta à amostra');
select is(public.story_access('e8000000-0000-0000-0000-000000000003'), 'sample', 'visitante: sem "sempre grátis" volta à amostra');
select is((select count(*)::int from public.story_contents), 0, 'visitante: sem nenhuma história aberta, nenhum texto completo');

-- Só o papel anon é visitante: sem papel/sem conta, a regra antiga (nada) continua --------------------------------
reset role;
select is(public.story_access('e8000000-0000-0000-0000-000000000001'), 'none', 'sem papel anon e sem conta (ex.: scripts): nada');
select set_config('role', 'authenticated', true);
select is(public.story_access('e8000000-0000-0000-0000-000000000001'), 'none', 'authenticated sem `sub`: nada (não vira visitante)');
reset role;

select * from finish();
rollback;
