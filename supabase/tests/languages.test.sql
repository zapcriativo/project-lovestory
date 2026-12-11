-- Idiomas (migration 20261223000000): languages (RLS, pt-BR travado), traduções de história em duas tabelas
-- (metadados legíveis por quem enxerga a história; corpo só com acesso completo), amostra POR IDIOMA sobre o texto
-- traduzido, imagens e mídia por idioma (íntima trancada na amostra; áudio só com acesso completo; narração de
-- tradução em <story_id>/<lang>/...), visibilidade (texto pronto, idioma ativo, lançada), taxonomia traduzida e contagens
-- por idioma. As chamadas antigas (sem idioma) continuam valendo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(91);

create function pg_temp.login(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Texto com N parágrafos de tamanhos dados (caracteres), com as imagens do original nas mesmas posições:
-- cena depois do parágrafo 0; separador de cena + íntima depois do parágrafo 5.
create function pg_temp.mk(p_sizes int[]) returns text language sql as $$
  select string_agg(
    rpad('Paragrafo ' || n || '.', p_sizes[n] - 1, ' x') || '.'
      || case when n = 1 then E'\n\n{{asset:f9000000-0000-0000-0000-000000000001}}'
              when n = 6 then E'\n\n---\n\n{{asset:f9000000-0000-0000-0000-000000000002}}'
              else '' end,
    E'\n\n' order by n)
  from generate_series(1, array_length(p_sizes, 1)) n
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('d9111111-1111-1111-1111-111111111111', 'gratis-lang@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('d9222222-2222-2222-2222-222222222222', 'premium-lang@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('d9999999-9999-9999-9999-999999999999', 'admin-lang@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'd9999999-9999-9999-9999-999999999999';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('d9222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false);

-- História lançada (original pt-BR, com narração) e um rascunho -------------------------------------------------
insert into public.stories (id, slug, title, tagline, synopsis, status, publish_at, always_free, narration_path, narration_seconds) values
  ('e9000000-0000-0000-0000-000000000001', 'lg-pub', 'Titulo PT', 'Chamada PT', 'Sinopse PT', 'published', now() - interval '3 days', false,
   'e9000000-0000-0000-0000-000000000001/narracao.mp3', 800),
  ('e9000000-0000-0000-0000-000000000002', 'lg-draft', 'Rascunho PT', null, 'x', 'draft', now() - interval '3 days', false, null, null);
delete from public.monthly_free_stories;

insert into public.story_assets (id, story_id, kind, path) values
  ('f9000000-0000-0000-0000-000000000001', 'e9000000-0000-0000-0000-000000000001', 'image', 'e9000000-0000-0000-0000-000000000001/cena.webp'),
  ('f9000000-0000-0000-0000-000000000002', 'e9000000-0000-0000-0000-000000000001', 'intimate_image', 'e9000000-0000-0000-0000-000000000001/intima.webp'),
  ('f9000000-0000-0000-0000-000000000003', 'e9000000-0000-0000-0000-000000000001', 'listen_image', 'e9000000-0000-0000-0000-000000000001/ouvir-1.webp'),
  ('f9000000-0000-0000-0000-000000000004', 'e9000000-0000-0000-0000-000000000001', 'listen_image', 'e9000000-0000-0000-0000-000000000001/ouvir-intima.webp'),
  ('f9000000-0000-0000-0000-000000000005', 'e9000000-0000-0000-0000-000000000001', 'listen_image', 'e9000000-0000-0000-0000-000000000001/ouvir-3.webp'),
  ('f9000000-0000-0000-0000-000000000006', 'e9000000-0000-0000-0000-000000000001', 'audio', 'e9000000-0000-0000-0000-000000000001/narracao.mp3');

-- Original: 8 parágrafos de 100 caracteres -> amostra de 2 parágrafos.
insert into public.story_contents (story_id, body, listen_plan) values
  ('e9000000-0000-0000-0000-000000000001', pg_temp.mk(array[100, 100, 100, 100, 100, 100, 100, 100]),
   '{"paragraphSeconds": [0, 10, 20, 30, 40, 50, 60, 70], "estimated": false, "images": [
      {"assetId": "f9000000-0000-0000-0000-000000000003", "paragraph": 1, "intimate": false},
      {"assetId": "f9000000-0000-0000-0000-000000000004", "paragraph": 0, "intimate": true},
      {"assetId": "f9000000-0000-0000-0000-000000000005", "paragraph": 3, "intimate": false}]}'::jsonb),
  ('e9000000-0000-0000-0000-000000000002', 'Rascunho.', null);

-- Traduções: en (parágrafo 0 enorme -> amostra de 1 parágrafo; com narração), fr (amostra de 3 parágrafos; sem
-- narração), es (só metadados, sem texto), e uma do rascunho.
insert into public.story_translations (story_id, language, title, tagline, synopsis, cover_alt, narration_path, narration_seconds, source_hash) values
  ('e9000000-0000-0000-0000-000000000001', 'en', 'Title EN', 'Tagline EN', 'Synopsis EN', 'Cover EN',
   'e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3', 700, 'abc'),
  ('e9000000-0000-0000-0000-000000000001', 'fr', 'Titre FR', null, 'Synopsis FR', null, null, null, 'abc'),
  ('e9000000-0000-0000-0000-000000000001', 'es', 'Titulo ES', null, 'Sinopsis ES', null, null, null, null),
  ('e9000000-0000-0000-0000-000000000002', 'en', 'Draft EN', null, 'x', null, null, null, null);
insert into public.story_translation_contents (story_id, language, body, paragraph_seconds) values
  ('e9000000-0000-0000-0000-000000000001', 'en', pg_temp.mk(array[300, 50, 50, 50, 50, 50, 50, 50]), '[0, 20, 25, 30, 35, 40, 45, 50]'::jsonb),
  ('e9000000-0000-0000-0000-000000000001', 'fr', pg_temp.mk(array[50, 50, 50, 50, 50, 200, 50, 50]), null),
  ('e9000000-0000-0000-0000-000000000002', 'en', 'Draft body.', null);

-- Taxonomia ------------------------------------------------------------------------------------------------
insert into public.categories (id, slug, name, published) values
  ('c9000000-0000-0000-0000-000000000001', 'lg-cat', 'Categoria PT', true),
  ('c9000000-0000-0000-0000-000000000002', 'lg-cat-draft', 'Categoria rascunho', false);
insert into public.story_categories (story_id, category_id) values
  ('e9000000-0000-0000-0000-000000000001', 'c9000000-0000-0000-0000-000000000001');
insert into public.category_translations (category_id, language, name, description) values
  ('c9000000-0000-0000-0000-000000000001', 'en', 'Category EN', 'Desc EN'),
  ('c9000000-0000-0000-0000-000000000002', 'en', 'Draft category EN', '');
insert into public.series (id, slug, title, published) values
  ('b9000000-0000-0000-0000-000000000001', 'lg-serie', 'Serie PT', true);
insert into public.series_stories (story_id, series_id, position) values
  ('e9000000-0000-0000-0000-000000000001', 'b9000000-0000-0000-0000-000000000001', 1);
insert into public.series_translations (series_id, language, title, synopsis) values
  ('b9000000-0000-0000-0000-000000000001', 'en', 'Series EN', 'Series synopsis EN');
insert into public.characters (id, slug, name, kind, age, status) values
  ('a9000000-0000-0000-0000-000000000001', 'lg-char', 'Personagem PT', 'individual', 30, 'published'),
  ('a9000000-0000-0000-0000-000000000002', 'lg-char-draft', 'Rascunho', 'individual', 31, 'draft');
insert into public.story_characters (story_id, character_id, role) values
  ('e9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 'protagonist');
insert into public.character_translations (character_id, language, name, bio, avatar_alt) values
  ('a9000000-0000-0000-0000-000000000001', 'en', null, 'Bio EN', 'Avatar EN'),
  ('a9000000-0000-0000-0000-000000000002', 'en', null, 'Draft bio EN', null);
insert into public.tags (id, slug, name, kind, sort_order) values
  ('99000000-0000-0000-0000-000000000001', 'lg-tag', 'Tag PT', 'style', 999);
insert into public.tag_translations (tag_id, language, name) values
  ('99000000-0000-0000-0000-000000000001', 'en', 'Tag EN');

-- 1. Idiomas: seed, pt-BR travado, RLS --------------------------------------------------------------------------
select set_eq($$ select code from public.languages $$, $$ values ('pt-BR'), ('en'), ('es'), ('fr') $$, 'seed: pt-BR, en, es, fr');
select is((select code from public.languages where is_default), 'pt-BR', 'pt-BR é o padrão');
select is((select tts_language from public.languages where code = 'pt-BR'), 'pt-BR', 'pt-BR: tts_language');
select throws_ok($$ insert into public.languages (code, name, native_name, tts_language, is_default) values ('it', 'Italiano', 'Italiano', 'it', true) $$,
  '23505', null, 'só um idioma padrão');
select throws_ok($$ insert into public.languages (code, name, native_name, tts_language) values ('PT_br', 'x', 'x', 'x') $$,
  '23514', null, 'código de idioma inválido é recusado');
select throws_ok($$ insert into public.languages (code, name, native_name, tts_language) values ('it/x', 'x', 'x', 'x') $$,
  '23514', null, 'código com barra é recusado (vai em caminho de arquivo)');
select throws_ok($$ update public.languages set enabled = false where code = 'pt-BR' $$, '23514', 'default_language_locked', 'pt-BR não desativa');
select throws_ok($$ delete from public.languages where code = 'pt-BR' $$, '23514', 'default_language_locked', 'pt-BR não é removido');
select throws_ok($$ update public.languages set code = 'xx' where code = 'fr' $$, '23514', 'language_code_immutable', 'o código não muda');
select is((select original_language from public.stories where slug = 'lg-pub'), 'pt-BR', 'história: idioma original padrão pt-BR');
select throws_ok($$ insert into public.story_translations (story_id, language, title) values ('e9000000-0000-0000-0000-000000000001', 'pt-BR', 'x') $$,
  '23514', 'translation_into_original_language', 'não se traduz para o idioma original');

-- Visitante ---------------------------------------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.languages), 4, 'visitante: lê os idiomas (seletor da landing)');
select throws_ok($$ insert into public.languages (code, name, native_name, tts_language) values ('it', 'Italiano', 'Italiano', 'it') $$,
  '42501', null, 'visitante: não cria idioma');
select is((select count(*)::int from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000002'), 0, 'visitante: sem tradução de rascunho');
select is((select count(*)::int from public.story_translation_contents), 0, 'visitante: sem corpo de tradução de história paga');
select is((select count(*)::int from public.category_translations where category_id = 'c9000000-0000-0000-0000-000000000002'), 0, 'visitante: sem tradução de categoria não publicada');
select is(public.story_in_language('e9000000-0000-0000-0000-000000000001', 'en'), true, 'visitante: história lançada existe em en');
select is((select count(*)::int from public.story_sample('e9000000-0000-0000-0000-000000000001', 'en')), 1, 'visitante: story_sample devolve a amostra em en');
reset role;

-- Conta grátis (amostra) ----------------------------------------------------------------------------------------
select pg_temp.login('d9111111-1111-1111-1111-111111111111');
select is(public.story_access('e9000000-0000-0000-0000-000000000001'), 'sample', 'grátis: acesso de amostra');
select throws_ok($$ insert into public.languages (code, name, native_name, tts_language) values ('it', 'Italiano', 'Italiano', 'it') $$,
  '42501', null, 'grátis: não cria idioma');
select is((select count(*)::int from public.languages), 4, 'grátis: lê os idiomas');

-- Metadados da tradução: legíveis (só texto pronto e idioma ativo contam); corpo, não.
select is((select title from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'en'),
  'Title EN', 'grátis: lê o título da tradução');
select is((select count(*)::int from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000002'), 0,
  'grátis: tradução de rascunho não aparece');
select is((select count(*)::int from public.story_translation_contents), 0, 'grátis: o corpo traduzido fica fechado (RLS)');
select throws_ok($$ insert into public.story_translations (story_id, language, title) values ('e9000000-0000-0000-0000-000000000001', 'es', 'x') $$,
  '42501', null, 'grátis: não escreve traduções');
select set_eq($$ select translated_languages::text from public.story_catalog where slug = 'lg-pub' $$, $$ values ('{en,fr}') $$,
  'catálogo: idiomas com texto pronto (es sem texto não conta)');
select is((select original_language from public.story_catalog where slug = 'lg-pub'), 'pt-BR', 'catálogo: idioma original');
select is(public.story_in_language('e9000000-0000-0000-0000-000000000001', 'en'), true, 'visível em en (tradução pronta)');
select is(public.story_in_language('e9000000-0000-0000-0000-000000000001', 'pt-BR'), true, 'visível no original');
select is(public.story_in_language('e9000000-0000-0000-0000-000000000001', 'es'), false, 'não visível em es (sem texto)');
select is(public.story_in_language('e9000000-0000-0000-0000-000000000001', null), true, 'sem idioma: sem filtro');

-- Amostra por idioma
select is((select public.story_text_paragraph_count(sample) from public.story_sample('e9000000-0000-0000-0000-000000000001')), 2,
  'amostra sem idioma (chamada antiga): original, 2 parágrafos');
select is((select public.story_text_paragraph_count(sample) from public.story_sample('e9000000-0000-0000-0000-000000000001', 'pt-BR')), 2,
  'amostra pt-BR: 2 parágrafos');
select is((select public.story_text_paragraph_count(sample) from public.story_sample('e9000000-0000-0000-0000-000000000001', 'en')), 1,
  'amostra en: recalculada sobre o texto traduzido (1 parágrafo)');
select is((select public.story_text_paragraph_count(sample) from public.story_sample('e9000000-0000-0000-0000-000000000001', 'fr')), 3,
  'amostra fr: 3 parágrafos');
select is((select public.story_text_paragraph_count(sample) from public.story_sample('e9000000-0000-0000-0000-000000000001', 'es')), 2,
  'idioma sem texto pronto: cai no original');
select is((select round(sample_ratio::numeric, 2) from public.story_sample('e9000000-0000-0000-0000-000000000001', 'en')), 0.46,
  'fração da amostra en (300 de 650 caracteres)');
select is((select round(sample_ratio::numeric, 2) from public.story_sample('e9000000-0000-0000-0000-000000000001')), 0.25,
  'fração da amostra do original');
select ok((select sample from public.story_sample('e9000000-0000-0000-0000-000000000001', 'en')) !~ 'Paragrafo 2',
  'a amostra en não vaza o resto do texto');
select is((select round(sample_ratio::numeric, 2) from public.story_sample_ratios(array['e9000000-0000-0000-0000-000000000001']::uuid[], 'fr')), 0.27,
  'story_sample_ratios por idioma (fr: 150 de 550)');
select is((select round(sample_ratio::numeric, 2) from public.story_sample_ratios(array['e9000000-0000-0000-0000-000000000001']::uuid[])), 0.25,
  'story_sample_ratios sem idioma: original');

-- Imagens e mídia por idioma (a amostra de en é menor: a imagem do parágrafo 1 não cabe nela)
select results_eq(
  $$ select asset_id::text, source, paragraph, intimate, path, locked
     from public.story_inline_images('e9000000-0000-0000-0000-000000000001') $$,
  $$ values
     ('f9000000-0000-0000-0000-000000000001', 'text', 0, false, 'e9000000-0000-0000-0000-000000000001/cena.webp', false),
     ('f9000000-0000-0000-0000-000000000004', 'listen', 0, true, null::text, true),
     ('f9000000-0000-0000-0000-000000000003', 'listen', 1, false, 'e9000000-0000-0000-0000-000000000001/ouvir-1.webp', false) $$,
  'imagens da amostra sem idioma (chamada antiga): íntima só como cadeado');
select results_eq(
  $$ select asset_id::text, paragraph, locked from public.story_inline_images('e9000000-0000-0000-0000-000000000001', 'en') $$,
  $$ values ('f9000000-0000-0000-0000-000000000001', 0, false), ('f9000000-0000-0000-0000-000000000004', 0, true) $$,
  'imagens da amostra en: só as do 1º parágrafo; íntima trancada');
select results_eq(
  $$ select asset_id::text, paragraph, locked from public.story_inline_images('e9000000-0000-0000-0000-000000000001', 'fr') $$,
  $$ values ('f9000000-0000-0000-0000-000000000001', 0, false), ('f9000000-0000-0000-0000-000000000004', 0, true),
            ('f9000000-0000-0000-0000-000000000003', 1, false) $$,
  'imagens da amostra fr: 3 parágrafos de amostra');
select is((select count(*)::int from public.story_inline_images('e9000000-0000-0000-0000-000000000001', 'en') where path is not null and intimate), 0,
  'imagem íntima nunca sai com arquivo na amostra, em nenhum idioma');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/ouvir-1.webp'), true, 'mídia: ouvir-1 dentro da amostra original');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/ouvir-1.webp', 'en'), false, 'mídia: ouvir-1 fora da amostra en');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/ouvir-1.webp', 'fr'), true, 'mídia: ouvir-1 dentro da amostra fr');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/cena.webp', 'en'), true, 'mídia: cena dentro da amostra en');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/ouvir-intima.webp', 'fr'), false, 'mídia: íntima nunca na amostra');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/narracao.mp3', 'en'), false, 'áudio original: não na amostra');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3', 'en'), false, 'narração traduzida: não na amostra');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3'), false, 'narração traduzida: não na amostra (sem idioma)');
select set_eq(
  $$ select * from public.readable_story_media(array[
       'e9000000-0000-0000-0000-000000000001/cena.webp', 'e9000000-0000-0000-0000-000000000001/ouvir-1.webp',
       'e9000000-0000-0000-0000-000000000001/intima.webp', 'e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3'], 'en') $$,
  $$ values ('e9000000-0000-0000-0000-000000000001/cena.webp') $$,
  'readable_story_media em en: só a cena (amostra menor)');
select set_eq(
  $$ select * from public.readable_story_media(array[
       'e9000000-0000-0000-0000-000000000001/cena.webp', 'e9000000-0000-0000-0000-000000000001/ouvir-1.webp']) $$,
  $$ values ('e9000000-0000-0000-0000-000000000001/cena.webp'), ('e9000000-0000-0000-0000-000000000001/ouvir-1.webp') $$,
  'readable_story_media sem idioma: como antes');

-- Contagens por idioma e taxonomia
select is((select published_stories from public.category_story_counts('en') where category_id = 'c9000000-0000-0000-0000-000000000001'), 1,
  'categoria: 1 história em en');
select is((select published_stories from public.category_story_counts('es') where category_id = 'c9000000-0000-0000-0000-000000000001'), 0,
  'categoria: 0 histórias em es (sem texto)');
select is((select published_stories from public.category_story_counts() where category_id = 'c9000000-0000-0000-0000-000000000001'), 1,
  'categoria: sem idioma, conta tudo');
select is((select published_stories from public.series_story_counts('fr') where series_id = 'b9000000-0000-0000-0000-000000000001'), 1, 'série: 1 em fr');
select is((select published_stories from public.series_story_counts('es') where series_id = 'b9000000-0000-0000-0000-000000000001'), 0, 'série: 0 em es');
select is((select published_stories from public.character_story_counts('en') where character_id = 'a9000000-0000-0000-0000-000000000001'), 1, 'personagem: 1 em en');
select is((select protagonist_stories from public.character_story_counts('es') where character_id = 'a9000000-0000-0000-0000-000000000001'), 0, 'personagem: 0 protagonista em es');
select is((select name from public.category_translations where category_id = 'c9000000-0000-0000-0000-000000000001' and language = 'en'), 'Category EN',
  'taxonomia: lê tradução de categoria publicada');
select is((select count(*)::int from public.category_translations where category_id = 'c9000000-0000-0000-0000-000000000002'), 0,
  'taxonomia: tradução de categoria não publicada fica escondida');
select is((select title from public.series_translations where series_id = 'b9000000-0000-0000-0000-000000000001' and language = 'en'), 'Series EN', 'taxonomia: série');
select is((select bio from public.character_translations where character_id = 'a9000000-0000-0000-0000-000000000001' and language = 'en'), 'Bio EN', 'taxonomia: personagem');
select is((select count(*)::int from public.character_translations where character_id = 'a9000000-0000-0000-0000-000000000002'), 0, 'taxonomia: personagem em rascunho escondida');
select is((select name from public.tag_translations where tag_id = '99000000-0000-0000-0000-000000000001' and language = 'en'), 'Tag EN', 'taxonomia: tag');
select throws_ok($$ insert into public.tag_translations (tag_id, language, name) values ('99000000-0000-0000-0000-000000000001', 'fr', 'x') $$,
  '42501', null, 'taxonomia: leitora não escreve');

-- Preferências da pessoa
select lives_ok($$ update public.profiles set locale = 'en' where id = 'd9111111-1111-1111-1111-111111111111' $$, 'grátis: escolhe o próprio idioma');
select is((select locale from public.profiles where id = 'd9111111-1111-1111-1111-111111111111'), 'en', 'grátis: idioma gravado no perfil');
select throws_ok($$ update public.profiles set locale = 'xx' where id = 'd9111111-1111-1111-1111-111111111111' $$, '23503', null, 'idioma inexistente é recusado');
select throws_ok($$ update public.profiles set role = 'admin' where id = 'd9111111-1111-1111-1111-111111111111' $$, '42501', null, 'grátis: continua sem poder editar outras colunas');
select lives_ok($$ insert into public.reading_progress (user_id, story_id, position, audio_seconds, audio_language)
  values ('d9111111-1111-1111-1111-111111111111', 'e9000000-0000-0000-0000-000000000001', 0.2, 30, 'en') $$, 'progresso: guarda o idioma do áudio');
select pg_temp.logout();

-- Premium (acesso completo) ---------------------------------------------------------------------------------
select pg_temp.login('d9222222-2222-2222-2222-222222222222');
select is(public.story_access('e9000000-0000-0000-0000-000000000001'), 'full', 'Premium: acesso completo');
select is((select count(*)::int from public.story_translation_contents where story_id = 'e9000000-0000-0000-0000-000000000001'), 2,
  'Premium: lê o corpo das traduções');
select is((select paragraph_seconds->>1 from public.story_translation_contents where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'en'), '20',
  'Premium: lê os tempos da narração en');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3', 'en'), true, 'Premium: lê a narração traduzida');
select is(public.can_read_story_media('e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3'), true, 'Premium: lê a narração traduzida (sem idioma)');
select is((select count(*)::int from public.readable_story_media(array[
  'e9000000-0000-0000-0000-000000000001/intima.webp', 'e9000000-0000-0000-0000-000000000001/en/narracao-1.mp3',
  'e9000000-0000-0000-0000-000000000001/ouvir-3.webp'], 'en')), 3, 'Premium: readable_story_media devolve tudo em qualquer idioma');
select is((select count(*)::int from public.story_inline_images('e9000000-0000-0000-0000-000000000001', 'en') where path is not null), 5,
  'Premium: todas as imagens, íntimas com arquivo, em en');
select is(public.can_read_story_media('f9000000/en/narracao-1.mp3', 'en'), false, 'pasta que não é uuid: nega');
select is(public.can_read_story_media('e9000000-0000-0000-0000-0000000000ff/en/narracao-1.mp3', 'en'), false, 'história inexistente: nega');
select pg_temp.logout();

-- Admin: idiomas ativos e visibilidade -----------------------------------------------------------------------------
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select lives_ok($$ insert into public.languages (code, name, native_name, tts_language, sort_order) values ('it', 'Italiano', 'Italiano', 'it', 40) $$,
  'admin: cadastra um idioma novo');
select lives_ok($$ update public.languages set enabled = false where code = 'fr' $$, 'admin: desativa o francês');
select is((select count(*)::int from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000002'), 1, 'admin: vê tradução de rascunho');
select pg_temp.logout();
select pg_temp.login('d9111111-1111-1111-1111-111111111111');
select set_eq($$ select translated_languages::text from public.story_catalog where slug = 'lg-pub' $$, $$ values ('{en}') $$,
  'idioma desativado some do catálogo da leitora');
select pg_temp.logout();

-- Triggers de texto pronto ----------------------------------------------------------------------------------------
select is((select text_ready from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'es'), false,
  'sem corpo: text_ready falso');
select is((select text_ready from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'en'), true,
  'com corpo: text_ready verdadeiro');
select ok((select word_count from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'en') > 0,
  'word_count da tradução mantido por trigger');
delete from public.story_translation_contents where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'fr';
select is((select text_ready from public.story_translations where story_id = 'e9000000-0000-0000-0000-000000000001' and language = 'fr'), false,
  'apagar o corpo zera text_ready');

select * from finish();
rollback;
