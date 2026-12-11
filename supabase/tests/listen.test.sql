-- Imagens do modo ouvir (story_assets.kind = 'listen_image') e plano de ouvir (story_contents.listen_plan),
-- migration 20261215000000: mesmo acesso das outras mídias e do texto completo. Conta grátis sem acesso
-- completo não lê a imagem, o arquivo nem o plano (a amostra nunca tem nada disso); Premium, grátis do mês e
-- sempre grátis leem; visitante não; só admin escreve.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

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
  ('d1111111-1111-1111-1111-111111111111', 'gratis-ouvir@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('d2222222-2222-2222-2222-222222222222', 'premium-ouvir@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('d9999999-9999-9999-9999-999999999999', 'admin-ouvir@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'd9999999-9999-9999-9999-999999999999';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('d2222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false);

insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('e0000000-0000-0000-0000-000000000001', 'l-pub', 'Ouvir, publicada', 'published', now() - interval '3 days', false),
  ('e0000000-0000-0000-0000-000000000002', 'l-free', 'Ouvir, grátis do mês', 'published', now() - interval '3 days', false),
  ('e0000000-0000-0000-0000-000000000003', 'l-always', 'Ouvir, sempre grátis', 'published', now() - interval '3 days', true);
delete from public.monthly_free_stories;
insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
  ('e0000000-0000-0000-0000-000000000002', now() - interval '1 day', now() + interval '20 days');

insert into public.story_assets (id, story_id, kind, path) values
  ('f0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'listen_image', 'e0000000-0000-0000-0000-000000000001/ouvir.webp'),
  ('f0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002', 'listen_image', 'e0000000-0000-0000-0000-000000000002/ouvir.webp'),
  ('f0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000003', 'listen_image', 'e0000000-0000-0000-0000-000000000003/ouvir.webp');

insert into public.story_contents (story_id, body, listen_plan)
select s.id,
  (select string_agg(rpad('Parágrafo ' || n || '.', 99, ' x') || '.', E'\n\n' order by n) from generate_series(1, 8) n),
  '{"paragraphSeconds": [0, 10, 20, 30, 40, 50, 60, 70], "estimated": false, "images": [{"assetId": "f0000000-0000-0000-0000-000000000001", "paragraph": 3, "intimate": false}]}'::jsonb
from public.stories s where s.slug like 'l-%';

-- Conta grátis ------------------------------------------------------------------
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000001'), 0,
  'grátis sem acesso completo: não lê a imagem do modo ouvir');
select is(public.can_read_story_media('e0000000-0000-0000-0000-000000000001/ouvir.webp'), false,
  'grátis sem acesso completo: sem URL assinada para a imagem do modo ouvir');
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'), 0,
  'grátis sem acesso completo: não lê o plano de ouvir (só a amostra, por story_sample)');
select is((select position('{{asset' in coalesce(sample, '')) from public.story_sample('e0000000-0000-0000-0000-000000000001')), 0,
  'a amostra não traz marcador de mídia');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000002'), 1,
  'grátis do mês na janela: lê a imagem do modo ouvir');
select is((select (listen_plan->'images'->0->>'paragraph')::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000002'), 3,
  'grátis do mês na janela: lê o plano de ouvir');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000003'), 1,
  'sempre grátis: lê a imagem do modo ouvir');
select is((select jsonb_array_length(listen_plan->'paragraphSeconds') from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000003'), 8,
  'sempre grátis: lê o plano de ouvir');
select throws_ok(
  $$ insert into public.story_assets (story_id, kind, path)
     values ('e0000000-0000-0000-0000-000000000001', 'listen_image', 'e0000000-0000-0000-0000-000000000001/x.webp') $$,
  '42501', null, 'leitora não cria imagem do modo ouvir');
select pg_temp.logout();

-- Fim da janela do grátis do mês --------------------------------------------------
update public.monthly_free_stories set ends_at = now() - interval '1 minute' where story_id = 'e0000000-0000-0000-0000-000000000002';
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-000000000002'), 0,
  'fim da janela: a imagem some');
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000002'), 0,
  'fim da janela: o plano some');
select is(public.can_read_story_media('e0000000-0000-0000-0000-000000000002/ouvir.webp'), false,
  'fim da janela: sem URL assinada para a imagem');
select pg_temp.logout();

-- Premium -----------------------------------------------------------------------
select pg_temp.login('d2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.story_assets where story_id::text like 'e0000000%' and kind = 'listen_image'), 3,
  'Premium: lê todas as imagens do modo ouvir');
select is(public.can_read_story_media('e0000000-0000-0000-0000-000000000001/ouvir.webp'), true,
  'Premium: arquivo da imagem liberado');
select is((select count(*)::int from public.story_contents where story_id::text like 'e0000000%' and listen_plan is not null), 3,
  'Premium: lê o plano de ouvir');
select pg_temp.logout();

-- Sem login ----------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'), 0, 'visitante (anon) não lê o plano de ouvir de história paga');
reset role;

-- Admin e integridade -------------------------------------------------------------
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select lives_ok(
  $$ update public.story_contents set listen_plan = '{"paragraphSeconds": null, "estimated": true, "images": []}'::jsonb
     where story_id = 'e0000000-0000-0000-0000-000000000001' $$,
  'admin grava o plano de ouvir');
select throws_ok(
  $$ update public.story_contents set listen_plan = '[1, 2]'::jsonb where story_id = 'e0000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'plano de ouvir precisa ser um objeto');
select pg_temp.logout();

select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is(
  (select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'),
  0, 'depois da edição do admin, a conta grátis continua sem ler o plano');
select pg_temp.logout();

select * from finish();
rollback;
