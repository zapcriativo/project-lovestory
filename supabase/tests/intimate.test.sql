-- Imagem íntima do casal (story_assets.kind = 'intimate_image', migration 20261212000000): mesmo acesso
-- das outras mídias da história. Conta grátis sem acesso completo não lê o asset nem o arquivo; Premium,
-- grátis do mês e sempre grátis leem; a amostra nunca traz o marcador; só admin escreve.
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
  ('a1111111-1111-1111-1111-111111111111', 'gratis-intima@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('a2222222-2222-2222-2222-222222222222', 'premium-intima@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('a9999999-9999-9999-9999-999999999999', 'admin-intima@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'a9999999-9999-9999-9999-999999999999';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('a2222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false);

insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('b0000000-0000-0000-0000-000000000001', 'i-pub', 'Intensa publicada', 'published', now() - interval '3 days', false),
  ('b0000000-0000-0000-0000-000000000002', 'i-free', 'Intensa grátis do mês', 'published', now() - interval '3 days', false),
  ('b0000000-0000-0000-0000-000000000003', 'i-always', 'Intensa sempre grátis', 'published', now() - interval '3 days', true);
delete from public.monthly_free_stories;
insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
  ('b0000000-0000-0000-0000-000000000002', now() - interval '1 day', now() + interval '20 days');

insert into public.story_assets (id, story_id, kind, path) values
  ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'intimate_image', 'b0000000-0000-0000-0000-000000000001/intima.webp'),
  ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'intimate_image', 'b0000000-0000-0000-0000-000000000002/intima.webp'),
  ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'intimate_image', 'b0000000-0000-0000-0000-000000000003/intima.webp');

-- 8 parágrafos de 100 caracteres; a imagem íntima entra depois do 5º (fora da amostra de ~25%).
insert into public.story_contents (story_id, body)
select s.id, (
  select string_agg(
    rpad('Parágrafo ' || n || '.', 99, ' x') || '.' || case when n = 5 then E'\n\n{{asset:c0000000-0000-0000-0000-00000000000' || right(s.id::text, 1) || '}}' else '' end,
    E'\n\n' order by n)
  from generate_series(1, 8) n
)
from public.stories s where s.slug like 'i-%';

-- Conta grátis ------------------------------------------------------------------
select pg_temp.login('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'c0000000-0000-0000-0000-000000000001'), 0,
  'grátis sem acesso completo: não lê o asset íntimo');
select is(public.can_read_story_media('b0000000-0000-0000-0000-000000000001/intima.webp'), false,
  'grátis sem acesso completo: sem URL assinada para o arquivo íntimo');
select is((select count(*)::int from public.story_contents where story_id = 'b0000000-0000-0000-0000-000000000001'), 0,
  'grátis sem acesso completo: o texto com o marcador não aparece');
select is((select sample from public.story_sample('b0000000-0000-0000-0000-000000000001')) like '%asset:%', false,
  'amostra nunca traz o marcador da imagem íntima');
select is((select count(*)::int from public.story_assets where id = 'c0000000-0000-0000-0000-000000000002'), 1,
  'grátis do mês na janela: lê o asset íntimo');
select is(public.can_read_story_media('b0000000-0000-0000-0000-000000000002/intima.webp'), true,
  'grátis do mês na janela: arquivo íntimo liberado');
select is((select count(*)::int from public.story_assets where id = 'c0000000-0000-0000-0000-000000000003'), 1,
  'sempre grátis: lê o asset íntimo');
select throws_ok(
  $$ insert into public.story_assets (story_id, kind, path)
     values ('b0000000-0000-0000-0000-000000000001', 'intimate_image', 'b0000000-0000-0000-0000-000000000001/x.webp') $$,
  '42501', null, 'leitora não cria asset íntimo');
select pg_temp.logout();

-- Fim da janela do grátis do mês: volta a não ler ---------------------------------
update public.monthly_free_stories set ends_at = now() - interval '1 minute' where story_id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.login('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where id = 'c0000000-0000-0000-0000-000000000002'), 0,
  'fim da janela: asset íntimo some');
select pg_temp.logout();

-- Premium -----------------------------------------------------------------------
select pg_temp.login('a2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.story_assets where story_id::text like 'b0000000%' and kind = 'intimate_image'), 3,
  'Premium: lê todas as imagens íntimas');
select is(public.can_read_story_media('b0000000-0000-0000-0000-000000000001/intima.webp'), true,
  'Premium: arquivo íntimo liberado');
select pg_temp.logout();

-- Sem login ----------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.story_assets where story_id = 'b0000000-0000-0000-0000-000000000001'), 0, 'visitante (anon) não lê os assets (nem as íntimas) de história paga');
reset role;

-- Admin --------------------------------------------------------------------------
select pg_temp.login('a9999999-9999-9999-9999-999999999999');
select lives_ok(
  $$ insert into public.story_assets (story_id, kind, path)
     values ('b0000000-0000-0000-0000-000000000001', 'intimate_image', 'b0000000-0000-0000-0000-000000000001/y.webp') $$,
  'admin cria asset íntimo');
select is((select count(*)::int from public.story_assets where story_id = 'b0000000-0000-0000-0000-000000000001' and kind = 'intimate_image'), 2,
  'admin lê os assets íntimos');
select pg_temp.logout();

-- Intensa com 2 imagens íntimas dentro da cena (dez/2026): as duas seguem a mesma regra ------------
insert into public.stories (id, slug, title, status, publish_at, always_free) values
  ('b0000000-0000-0000-0000-000000000004', 'i-duas', 'Intensa com duas imagens', 'published', now() - interval '3 days', false);
insert into public.story_assets (id, story_id, kind, path) values
  ('c0000000-0000-0000-0000-000000000041', 'b0000000-0000-0000-0000-000000000004', 'intimate_image', 'b0000000-0000-0000-0000-000000000004/intima-1.webp'),
  ('c0000000-0000-0000-0000-000000000042', 'b0000000-0000-0000-0000-000000000004', 'intimate_image', 'b0000000-0000-0000-0000-000000000004/intima-2.webp');
-- 12 parágrafos; as imagens entram depois do 6º e do 9º (fora da amostra de ~25%).
insert into public.story_contents (story_id, body)
select 'b0000000-0000-0000-0000-000000000004', string_agg(
  rpad('Parágrafo ' || n || '.', 99, ' x') || '.' ||
    case n when 6 then E'\n\n{{asset:c0000000-0000-0000-0000-000000000041}}' when 9 then E'\n\n{{asset:c0000000-0000-0000-0000-000000000042}}' else '' end,
  E'\n\n' order by n)
from generate_series(1, 12) n;

select pg_temp.login('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_assets where story_id = 'b0000000-0000-0000-0000-000000000004'), 0,
  'intensa com 2 imagens, conta grátis: não lê nenhuma');
select is(public.can_read_story_media('b0000000-0000-0000-0000-000000000004/intima-2.webp'), false,
  'intensa com 2 imagens, conta grátis: sem URL da 2ª');
select is((select sample from public.story_sample('b0000000-0000-0000-0000-000000000004')) like '%asset:%', false,
  'intensa com 2 imagens: amostra sem marcadores');
select pg_temp.logout();

select pg_temp.login('a2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.story_assets where story_id = 'b0000000-0000-0000-0000-000000000004' and kind = 'intimate_image'), 2,
  'intensa com 2 imagens, Premium: lê as duas');
select is(public.can_read_story_media('b0000000-0000-0000-0000-000000000004/intima-2.webp'), true,
  'intensa com 2 imagens, Premium: URL da 2ª liberada');
select pg_temp.logout();

select * from finish();
rollback;
