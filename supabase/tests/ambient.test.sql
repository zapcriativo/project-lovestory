-- Som ambiente por trecho (story_assets.kind = 'ambient_scene') e plano (story_contents.ambient_plan),
-- migration 20261220000000: mesmo acesso das outras mídias e do texto completo. Conta grátis sem acesso
-- completo (a amostra) não lê as faixas, os arquivos nem o plano; Premium, grátis do mês (na janela) e
-- sempre grátis leem; só admin escreve.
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
  ('d1111111-1111-1111-1111-111111111111', 'gratis-amb@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('d2222222-2222-2222-2222-222222222222', 'premium-amb@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('d9999999-9999-9999-9999-999999999999', 'admin-amb@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'd9999999-9999-9999-9999-999999999999';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('d2222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false);

insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('e0000000-0000-0000-0000-0000000000a1', 'am-pub', 'Com ambiente, publicada', 'published', now() - interval '3 days', false),
  ('e0000000-0000-0000-0000-0000000000a2', 'am-free', 'Com ambiente, grátis do mês', 'published', now() - interval '3 days', false),
  ('e0000000-0000-0000-0000-0000000000a3', 'am-always', 'Com ambiente, sempre grátis', 'published', now() - interval '3 days', true);
delete from public.monthly_free_stories;
insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
  ('e0000000-0000-0000-0000-0000000000a2', now() - interval '1 day', now() + interval '20 days');

insert into public.story_assets (id, story_id, kind, path) values
  ('f0000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-0000000000a1', 'ambient_scene', 'e0000000-0000-0000-0000-0000000000a1/ambiente-1-x.mp3'),
  ('f0000000-0000-0000-0000-0000000000a2', 'e0000000-0000-0000-0000-0000000000a2', 'ambient_scene', 'e0000000-0000-0000-0000-0000000000a2/ambiente-1-x.mp3'),
  ('f0000000-0000-0000-0000-0000000000a3', 'e0000000-0000-0000-0000-0000000000a3', 'ambient_scene', 'e0000000-0000-0000-0000-0000000000a3/ambiente-1-x.mp3');

insert into public.story_contents (story_id, body, ambient_plan)
select s.id,
  (select string_agg(rpad('Parágrafo ' || n || '.', 99, ' x') || '.', E'\n\n' order by n) from generate_series(1, 8) n),
  ('{"segments": [{"startParagraph": 0, "endParagraph": 7, "startAnchor": "paragrafo 1", "label": "Bar", "prompt": "bar ambience", "assetId": "'
    || case s.slug when 'am-pub' then 'f0000000-0000-0000-0000-0000000000a1' when 'am-free' then 'f0000000-0000-0000-0000-0000000000a2' else 'f0000000-0000-0000-0000-0000000000a3' end
    || '"}]}')::jsonb
from public.stories s where s.slug like 'am-%';

-- Conta grátis ------------------------------------------------------------------
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-0000000000a1'), 0,
  'grátis sem acesso completo: não lê a faixa do ambiente por trecho');
select is(public.can_read_story_media('e0000000-0000-0000-0000-0000000000a1/ambiente-1-x.mp3'), false,
  'grátis sem acesso completo: sem URL assinada para a faixa');
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-0000000000a1'), 0,
  'grátis sem acesso completo: não lê o plano (só a amostra, por story_sample)');
select is((select count(*)::int from public.story_assets where story_id = 'e0000000-0000-0000-0000-0000000000a1' and kind = 'ambient_scene'), 0,
  'amostra: nenhuma faixa de ambiente aparece na lista de mídias');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-0000000000a2'), 1,
  'grátis do mês na janela: lê a faixa');
select is((select ambient_plan->'segments'->0->>'label' from public.story_contents where story_id = 'e0000000-0000-0000-0000-0000000000a2'), 'Bar',
  'grátis do mês na janela: lê o plano');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-0000000000a3'), 1,
  'sempre grátis: lê a faixa');
select is(public.can_read_story_media('e0000000-0000-0000-0000-0000000000a3/ambiente-1-x.mp3'), true,
  'sempre grátis: arquivo da faixa liberado');
select throws_ok(
  $$ insert into public.story_assets (story_id, kind, path)
     values ('e0000000-0000-0000-0000-0000000000a1', 'ambient_scene', 'e0000000-0000-0000-0000-0000000000a1/x.mp3') $$,
  '42501', null, 'leitora não cria faixa de ambiente');
select pg_temp.logout();

-- A amostra grátis não carrega ambiente nem plano -----------------------------------
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select (to_jsonb(r) ? 'ambient_plan')::boolean from public.story_sample('e0000000-0000-0000-0000-0000000000a1') r), false,
  'story_sample (a amostra) não devolve o plano de ambiente');
select pg_temp.logout();

-- Fim da janela do grátis do mês --------------------------------------------------
update public.monthly_free_stories set ends_at = now() - interval '1 minute' where story_id = 'e0000000-0000-0000-0000-0000000000a2';
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'f0000000-0000-0000-0000-0000000000a2'), 0,
  'fim da janela: a faixa some');
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-0000000000a2'), 0,
  'fim da janela: o plano some');
select is(public.can_read_story_media('e0000000-0000-0000-0000-0000000000a2/ambiente-1-x.mp3'), false,
  'fim da janela: sem URL assinada para a faixa');
select pg_temp.logout();

-- Premium -----------------------------------------------------------------------
select pg_temp.login('d2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.story_assets where story_id::text like 'e0000000%' and kind = 'ambient_scene'), 3,
  'Premium: lê todas as faixas');
select is(public.can_read_story_media('e0000000-0000-0000-0000-0000000000a1/ambiente-1-x.mp3'), true,
  'Premium: arquivo da faixa liberado');
select is((select count(*)::int from public.story_contents where story_id::text like 'e0000000%' and ambient_plan is not null), 3,
  'Premium: lê o plano');
select pg_temp.logout();

-- Sem login ----------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-0000000000a1'), 0, 'visitante (anon) não lê o plano de história paga');
reset role;

-- Admin e integridade -------------------------------------------------------------
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select lives_ok(
  $$ update public.story_contents set ambient_plan = '{"segments": []}'::jsonb
     where story_id = 'e0000000-0000-0000-0000-0000000000a1' $$,
  'admin grava o plano de ambiente');
select throws_ok(
  $$ update public.story_contents set ambient_plan = '[1, 2]'::jsonb where story_id = 'e0000000-0000-0000-0000-0000000000a1' $$,
  '23514', null, 'o plano de ambiente precisa ser um objeto');
select pg_temp.logout();

select * from finish();
rollback;
