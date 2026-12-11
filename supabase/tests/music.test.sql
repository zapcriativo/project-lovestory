-- Música da cena íntima (story_assets.kind = 'music') e marcação da cena (story_contents.main_scene),
-- migration 20261214000000: mesmo acesso das outras mídias e do texto completo. Conta grátis sem acesso
-- completo não lê a música, o arquivo nem a marcação (a amostra nunca tem música); Premium, grátis do mês e
-- sempre grátis leem; só admin escreve.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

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
  ('d1111111-1111-1111-1111-111111111111', 'gratis-musica@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('d2222222-2222-2222-2222-222222222222', 'premium-musica@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('d9999999-9999-9999-9999-999999999999', 'admin-musica@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'd9999999-9999-9999-9999-999999999999';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('d2222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false);

insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('e0000000-0000-0000-0000-000000000001', 'm-pub', 'Com música, publicada', 'published', now() - interval '3 days', false),
  ('e0000000-0000-0000-0000-000000000002', 'm-free', 'Com música, grátis do mês', 'published', now() - interval '3 days', false),
  ('e0000000-0000-0000-0000-000000000003', 'm-always', 'Com música, sempre grátis', 'published', now() - interval '3 days', true);
delete from public.monthly_free_stories;
insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
  ('e0000000-0000-0000-0000-000000000002', now() - interval '1 day', now() + interval '20 days');

insert into public.story_assets (id, story_id, kind, path) values
  ('f0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'music', 'e0000000-0000-0000-0000-000000000001/musica.m4a'),
  ('f0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002', 'music', 'e0000000-0000-0000-0000-000000000002/musica.m4a'),
  ('f0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000003', 'music', 'e0000000-0000-0000-0000-000000000003/musica.m4a');

insert into public.story_contents (story_id, body, main_scene)
select s.id,
  (select string_agg(rpad('Parágrafo ' || n || '.', 99, ' x') || '.', E'\n\n' order by n) from generate_series(1, 8) n),
  '{"startParagraph": 4, "endParagraph": 6, "startSeconds": 120.5, "endSeconds": 200, "narrationPath": null, "estimated": false}'::jsonb
from public.stories s where s.slug like 'm-%';

-- Conta grátis ------------------------------------------------------------------
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000001'), 0,
  'grátis sem acesso completo: não lê a música da cena');
select is(public.can_read_story_media('e0000000-0000-0000-0000-000000000001/musica.m4a'), false,
  'grátis sem acesso completo: sem URL assinada para a música');
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'), 0,
  'grátis sem acesso completo: não lê a marcação da cena (só a amostra, por story_sample)');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000002'), 1,
  'grátis do mês na janela: lê a música');
select is((select (main_scene->>'startParagraph')::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000002'), 4,
  'grátis do mês na janela: lê a marcação da cena');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000003'), 1,
  'sempre grátis: lê a música');
select throws_ok(
  $$ insert into public.story_assets (story_id, kind, path)
     values ('e0000000-0000-0000-0000-000000000001', 'music', 'e0000000-0000-0000-0000-000000000001/x.m4a') $$,
  '42501', null, 'leitora não cria música');
select pg_temp.logout();

-- Fim da janela do grátis do mês --------------------------------------------------
update public.monthly_free_stories set ends_at = now() - interval '1 minute' where story_id = 'e0000000-0000-0000-0000-000000000002';
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000002'), 0,
  'fim da janela: a música some');
select is(public.can_read_story_media('e0000000-0000-0000-0000-000000000002/musica.m4a'), false,
  'fim da janela: sem URL assinada para a música');
select pg_temp.logout();

-- Premium -----------------------------------------------------------------------
select pg_temp.login('d2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.story_assets where story_id::text like 'e0000000%' and kind = 'music'), 3,
  'Premium: lê todas as músicas');
select is(public.can_read_story_media('e0000000-0000-0000-0000-000000000001/musica.m4a'), true,
  'Premium: arquivo da música liberado');
select is((select count(*)::int from public.story_contents where story_id::text like 'e0000000%' and main_scene is not null), 3,
  'Premium: lê a marcação da cena');
select pg_temp.logout();

-- Sem login ----------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'), 0, 'visitante (anon) não lê a marcação da cena de história paga');
reset role;

-- Admin e integridade -------------------------------------------------------------
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select lives_ok(
  $$ update public.story_contents set main_scene = '{"startParagraph": 1, "endParagraph": 2}'::jsonb
     where story_id = 'e0000000-0000-0000-0000-000000000001' $$,
  'admin grava a marcação da cena');
select throws_ok(
  $$ update public.story_contents set main_scene = '[1, 2]'::jsonb where story_id = 'e0000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'marcação da cena precisa ser um objeto');
select pg_temp.logout();

select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is(
  (select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'),
  0, 'depois da edição do admin, a conta grátis continua sem ler a marcação');
select pg_temp.logout();

select * from finish();
rollback;
