-- Imagens no meio do texto (migration 20261216000000): conta grátis vê as imagens COMUNS que caem dentro da
-- amostra (arquivo e URL assinada); fora da amostra, nada; íntima dentro da amostra só como cadeado (sem arquivo);
-- áudio nunca. Acesso completo vê tudo. Visitante (anon) não chama as funções.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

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

insert into auth.users (id, email, raw_user_meta_data) values
  ('d3111111-1111-1111-1111-111111111111', 'gratis-inline@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('d3222222-2222-2222-2222-222222222222', 'premium-inline@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}');
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('d3222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false);

insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('e3000000-0000-0000-0000-000000000001', 'inline-pub', 'Imagens no texto', 'published', now() - interval '3 days', false);
delete from public.monthly_free_stories where story_id = 'e3000000-0000-0000-0000-000000000001';

-- a1: cena (comum) depois do parágrafo 0 -> dentro da amostra
-- a2: íntima no texto depois do parágrafo 5 -> fora da amostra
-- a3: modo ouvir comum no parágrafo 1 -> dentro da amostra
-- a4: modo ouvir íntima no parágrafo 1 -> dentro da amostra, mas íntima (cadeado)
-- a5: modo ouvir comum no parágrafo 6 -> fora da amostra
-- a6: áudio
insert into public.story_assets (id, story_id, kind, path) values
  ('f3000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', 'image', 'e3000000-0000-0000-0000-000000000001/cena.webp'),
  ('f3000000-0000-0000-0000-000000000002', 'e3000000-0000-0000-0000-000000000001', 'intimate_image', 'e3000000-0000-0000-0000-000000000001/intima.webp'),
  ('f3000000-0000-0000-0000-000000000003', 'e3000000-0000-0000-0000-000000000001', 'listen_image', 'e3000000-0000-0000-0000-000000000001/ouvir-1.webp'),
  ('f3000000-0000-0000-0000-000000000004', 'e3000000-0000-0000-0000-000000000001', 'listen_image', 'e3000000-0000-0000-0000-000000000001/ouvir-intima.webp'),
  ('f3000000-0000-0000-0000-000000000005', 'e3000000-0000-0000-0000-000000000001', 'listen_image', 'e3000000-0000-0000-0000-000000000001/ouvir-6.webp'),
  ('f3000000-0000-0000-0000-000000000006', 'e3000000-0000-0000-0000-000000000001', 'audio', 'e3000000-0000-0000-0000-000000000001/narracao.mp3');

insert into public.story_contents (story_id, body, listen_plan)
select 'e3000000-0000-0000-0000-000000000001',
  (select string_agg(
     rpad('Parágrafo ' || n || '.', 99, ' x') || '.'
       || case n when 1 then E'\n\n{{asset:f3000000-0000-0000-0000-000000000001}}'
                 when 6 then E'\n\n---\n\n{{asset:f3000000-0000-0000-0000-000000000002}}'
                 else '' end,
     E'\n\n' order by n) from generate_series(1, 8) n),
  '{"paragraphSeconds": [0, 10, 20, 30, 40, 50, 60, 70], "estimated": false, "images": [
     {"assetId": "f3000000-0000-0000-0000-000000000003", "paragraph": 1, "intimate": false},
     {"assetId": "f3000000-0000-0000-0000-000000000004", "paragraph": 1, "intimate": true},
     {"assetId": "f3000000-0000-0000-0000-000000000005", "paragraph": 6, "intimate": false}]}'::jsonb;

-- Numeração (espelho de storyParagraphs/assetPositions) ------------------------------
select is((select public.story_text_paragraph_count(body) from public.story_contents where story_id = 'e3000000-0000-0000-0000-000000000001'), 8,
  'parágrafos do texto: marcadores e separador de cena não contam');
select is((select public.story_text_paragraph_count(sample) from public.story_contents where story_id = 'e3000000-0000-0000-0000-000000000001'), 2,
  'a amostra tem os 2 primeiros parágrafos');
select results_eq(
  $$ select asset_id::text, after_paragraph from public.story_asset_paragraphs(
       (select body from public.story_contents where story_id = 'e3000000-0000-0000-0000-000000000001')) $$,
  $$ values ('f3000000-0000-0000-0000-000000000001', 0), ('f3000000-0000-0000-0000-000000000002', 5) $$,
  'marcadores: parágrafo antes de cada um');

-- Conta grátis (amostra) ------------------------------------------------------------
select pg_temp.login('d3111111-1111-1111-1111-111111111111');
select is(public.story_access('e3000000-0000-0000-0000-000000000001'), 'sample', 'grátis: acesso de amostra');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/cena.webp'), true,
  'grátis: lê a imagem de cena dentro da amostra');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/ouvir-1.webp'), true,
  'grátis: lê a imagem comum do modo ouvir dentro da amostra');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/ouvir-6.webp'), false,
  'grátis: não lê imagem comum fora da amostra');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/ouvir-intima.webp'), false,
  'grátis: não lê imagem íntima, nem dentro da amostra');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/intima.webp'), false,
  'grátis: não lê a imagem íntima do texto');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/narracao.mp3'), false,
  'grátis: não lê o áudio');
select set_eq(
  $$ select * from public.readable_story_media(array[
       'e3000000-0000-0000-0000-000000000001/cena.webp',
       'e3000000-0000-0000-0000-000000000001/intima.webp',
       'e3000000-0000-0000-0000-000000000001/ouvir-1.webp',
       'e3000000-0000-0000-0000-000000000001/ouvir-intima.webp',
       'e3000000-0000-0000-0000-000000000001/ouvir-6.webp',
       'e3000000-0000-0000-0000-000000000001/narracao.mp3']) $$,
  $$ values ('e3000000-0000-0000-0000-000000000001/cena.webp'), ('e3000000-0000-0000-0000-000000000001/ouvir-1.webp') $$,
  'grátis: readable_story_media devolve só as comuns dentro da amostra');
select results_eq(
  $$ select asset_id::text, source, paragraph, intimate, path, locked
     from public.story_inline_images('e3000000-0000-0000-0000-000000000001') $$,
  $$ values
     ('f3000000-0000-0000-0000-000000000001', 'text', 0, false, 'e3000000-0000-0000-0000-000000000001/cena.webp', false),
     ('f3000000-0000-0000-0000-000000000003', 'listen', 1, false, 'e3000000-0000-0000-0000-000000000001/ouvir-1.webp', false),
     ('f3000000-0000-0000-0000-000000000004', 'listen', 1, true, null::text, true) $$,
  'grátis: story_inline_images traz só a amostra; íntima sem arquivo e com cadeado');
select is((select count(*)::int from public.story_assets where story_id = 'e3000000-0000-0000-0000-000000000001'), 0,
  'grátis: a tabela story_assets continua fechada (RLS)');
select throws_ok($$ select * from public.story_images_layout('e3000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'story_images_layout é interna (sem grant)');
select pg_temp.logout();

-- Premium (acesso completo) -----------------------------------------------------------
select pg_temp.login('d3222222-2222-2222-2222-222222222222');
select is(public.story_access('e3000000-0000-0000-0000-000000000001'), 'full', 'Premium: acesso completo');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/intima.webp'), true, 'Premium: lê a íntima');
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/narracao.mp3'), true, 'Premium: lê o áudio');
select is((select count(*)::int from public.readable_story_media(array[
       'e3000000-0000-0000-0000-000000000001/cena.webp',
       'e3000000-0000-0000-0000-000000000001/intima.webp',
       'e3000000-0000-0000-0000-000000000001/ouvir-6.webp',
       'e3000000-0000-0000-0000-000000000001/narracao.mp3'])), 4,
  'Premium: readable_story_media devolve tudo');
select results_eq(
  $$ select asset_id::text, source, paragraph, intimate, locked
     from public.story_inline_images('e3000000-0000-0000-0000-000000000001') $$,
  $$ values
     ('f3000000-0000-0000-0000-000000000001', 'text', 0, false, false),
     ('f3000000-0000-0000-0000-000000000003', 'listen', 1, false, false),
     ('f3000000-0000-0000-0000-000000000004', 'listen', 1, true, false),
     ('f3000000-0000-0000-0000-000000000002', 'text', 5, true, false),
     ('f3000000-0000-0000-0000-000000000005', 'listen', 6, false, false) $$,
  'Premium: todas as imagens, em ordem de parágrafo');
select is((select count(*)::int from public.story_inline_images('e3000000-0000-0000-0000-000000000001') where path is null), 0,
  'Premium: todas com arquivo');
select pg_temp.logout();

-- Visitante ---------------------------------------------------------------------------
set local role anon;
select is(public.can_read_story_media('e3000000-0000-0000-0000-000000000001/cena.webp'), true,
  'visitante: lê a imagem de cena dentro da amostra (como a conta grátis)');
select set_eq(
  $$ select * from public.readable_story_media(array['e3000000-0000-0000-0000-000000000001/cena.webp',
       'e3000000-0000-0000-0000-000000000001/intima.webp', 'e3000000-0000-0000-0000-000000000001/ouvir-intima.webp',
       'e3000000-0000-0000-0000-000000000001/ouvir-6.webp', 'e3000000-0000-0000-0000-000000000001/narracao.mp3']) $$,
  $$ values ('e3000000-0000-0000-0000-000000000001/cena.webp') $$,
  'visitante: só a imagem comum da amostra; íntimas, fora da amostra e áudio, nunca');
select results_eq(
  $$ select asset_id::text, locked, path is null from public.story_inline_images('e3000000-0000-0000-0000-000000000001')
     where intimate $$,
  $$ values ('f3000000-0000-0000-0000-000000000004', true, true) $$,
  'visitante: imagem íntima da amostra só como cadeado (sem arquivo)');
reset role;

-- Sem história: nada
select pg_temp.login('d3111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_inline_images('e3000000-0000-0000-0000-0000000000ff')), 0,
  'história inexistente: nada');
select pg_temp.logout();

select * from finish();
rollback;
