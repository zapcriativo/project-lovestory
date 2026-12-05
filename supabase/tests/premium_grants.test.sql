-- Premium concedido pelo admin (public.premium_grants, migration 20261217000000): libera tudo que o Premium
-- libera (texto, narração, imagem íntima) pelas mesmas funções de acesso; só admin concede/retira/lista;
-- a própria conta nunca se concede; retirar volta à amostra com progresso preservado; assinatura e concessão
-- são independentes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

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
  ('d1111111-1111-1111-1111-111111111111', 'cortesia@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('d2222222-2222-2222-2222-222222222222', 'outra_100%@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('d3333333-3333-3333-3333-333333333333', 'assinante-cortesia@teste.test', '{"birth_date": "1990-03-03", "terms_accepted": true}'),
  ('d9999999-9999-9999-9999-999999999999', 'admin-cortesia@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'd9999999-9999-9999-9999-999999999999';
update public.profiles set display_name = 'Marina Cortesia' where id = 'd1111111-1111-1111-1111-111111111111';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('d3333333-3333-3333-3333-333333333333', 'fake', 'active', now() + interval '30 days', false);

insert into public.stories (id, slug, title, status, publish_at, always_free, narration_path) values
  ('e0000000-0000-0000-0000-000000000001', 'g-pub', 'Premium publicada', 'published', now() - interval '3 days', false,
   'e0000000-0000-0000-0000-000000000001/narracao.mp3');
insert into public.story_assets (id, story_id, kind, path) values
  ('f0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'intimate_image',
   'e0000000-0000-0000-0000-000000000001/intima.webp');
insert into public.story_contents (story_id, body)
select 'e0000000-0000-0000-0000-000000000001', (
  select string_agg(
    rpad('Parágrafo ' || n || '.', 99, ' x') || '.' || case when n = 5 then E'\n\n{{asset:f0000000-0000-0000-0000-000000000001}}' else '' end,
    E'\n\n' order by n)
  from generate_series(1, 8) n
);

-- Sem concessão: amostra ------------------------------------------------------------
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is(public.has_premium(), false, 'sem concessão: sem Premium');
select is(public.premium_source(), null, 'sem concessão: premium_source null');
select is(public.story_access('e0000000-0000-0000-0000-000000000001'), 'sample', 'sem concessão: amostra');

-- Leitora não se concede nem concede a outra ---------------------------------------------
select throws_ok($$ select public.set_premium_grant('d1111111-1111-1111-1111-111111111111', true) $$,
  '42501', 'forbidden', 'leitora não se concede Premium pela função');
select throws_ok($$ select public.set_premium_grant('d2222222-2222-2222-2222-222222222222', true) $$,
  '42501', 'forbidden', 'leitora não concede Premium a outra conta');
select throws_ok($$ insert into public.premium_grants (user_id) values ('d1111111-1111-1111-1111-111111111111') $$,
  '42501', null, 'leitora não insere direto em premium_grants');
select throws_ok($$ insert into public.premium_grant_log (user_id, granted) values ('d1111111-1111-1111-1111-111111111111', true) $$,
  '42501', null, 'leitora não escreve no histórico');
select throws_ok($$ update public.profiles set role = 'admin' where id = 'd1111111-1111-1111-1111-111111111111' $$,
  '42501', null, 'leitora não vira admin pelo perfil');
select throws_ok($$ select * from public.admin_list_users() $$, '42501', 'forbidden', 'leitora não lista usuárias');
select is((select count(*)::int from public.premium_grants), 0, 'leitora não lê premium_grants (RLS)');
select is(public.has_premium(), false, 'continua sem Premium depois das tentativas');

-- Visitante --------------------------------------------------------------------------------
select pg_temp.logout();
set local role anon;
select throws_ok($$ select * from public.premium_grants $$, '42501', null, 'visitante não lê premium_grants');
select throws_ok($$ select * from public.admin_list_users() $$, '42501', null, 'visitante não chama admin_list_users');
select throws_ok($$ select public.set_premium_grant('d1111111-1111-1111-1111-111111111111', true) $$, '42501', null,
  'visitante não chama set_premium_grant');
reset role;

-- Admin lista e concede -------------------------------------------------------------------
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select is((select count(*)::int from public.admin_list_users('cortesia@teste')), 3,
  'admin busca por e-mail (cortesia@, assinante-cortesia@ e admin-cortesia@)');
select is((select id from public.admin_list_users('marina')), 'd1111111-1111-1111-1111-111111111111'::uuid,
  'admin busca por nome, sem diferenciar maiúsculas');
select is((select count(*)::int from public.admin_list_users('100%')), 1, '% na busca é literal');
select is((select count(*)::int from public.admin_list_users('a_m')), 0, '_ na busca é literal (não casa com "adm")');
select is((select count(*)::int from public.admin_list_users('teste.test', 2, 0)), 2, 'paginação: limite');
select ok((select bool_and(total >= 4) from public.admin_list_users('teste.test', 2, 0)), 'paginação: total conta a busca inteira');
select is((select email from public.admin_list_users('assinante-cortesia')), 'assinante-cortesia@teste.test', 'admin vê o e-mail');
select is((select has_subscription from public.admin_list_users('assinante-cortesia')), true, 'lista mostra assinatura valendo');
select is((select subscription_status::text from public.admin_list_users('assinante-cortesia')), 'active', 'lista mostra o status');
select throws_ok($$ select public.set_premium_grant(gen_random_uuid(), true) $$, 'P0002', 'user_not_found', 'conta inexistente');

select public.set_premium_grant('d1111111-1111-1111-1111-111111111111', true);
select public.set_premium_grant('d1111111-1111-1111-1111-111111111111', true); -- idempotente
select public.set_premium_grant('d3333333-3333-3333-3333-333333333333', true);
select is((select granted_by from public.premium_grants where user_id = 'd1111111-1111-1111-1111-111111111111'),
  'd9999999-9999-9999-9999-999999999999'::uuid, 'concessão guarda quem concedeu');
select is((select count(*)::int from public.premium_grant_log where user_id = 'd1111111-1111-1111-1111-111111111111'), 1,
  'histórico registra só a mudança (marcar de novo não duplica)');
select is((select premium_granted from public.admin_list_users('marina')), true, 'lista mostra a concessão');

-- Conta com concessão: Premium completo ---------------------------------------------------------
select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is(public.has_premium(), true, 'concessão: has_premium verdadeira');
select is(public.premium_source(), 'grant', 'concessão: premium_source = grant');
select is(public.story_access('e0000000-0000-0000-0000-000000000001'), 'full', 'concessão: história inteira');
select is((select count(*)::int from public.story_contents where story_id = 'e0000000-0000-0000-0000-000000000001'), 1,
  'concessão: texto completo visível');
select ok(public.can_read_story_media('e0000000-0000-0000-0000-000000000001/narracao.mp3'), 'concessão: narração liberada');
select ok(public.can_read_story_media('e0000000-0000-0000-0000-000000000001/intima.webp'), 'concessão: imagem íntima liberada');
insert into public.reading_progress (user_id, story_id, position, audio_seconds)
values ('d1111111-1111-1111-1111-111111111111', 'e0000000-0000-0000-0000-000000000001', 0.7, 300);

-- Admin retira: volta à amostra, progresso preservado -------------------------------------------
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select public.set_premium_grant('d1111111-1111-1111-1111-111111111111', false);
select is((select array_agg(granted order by id) from public.premium_grant_log where user_id = 'd1111111-1111-1111-1111-111111111111'),
  array[true, false], 'histórico: concedeu e retirou');

select pg_temp.login('d1111111-1111-1111-1111-111111111111');
select is(public.story_access('e0000000-0000-0000-0000-000000000001'), 'sample', 'retirada: volta à amostra');
select ok(not public.can_read_story_media('e0000000-0000-0000-0000-000000000001/narracao.mp3'), 'retirada: áudio some');
select is((select position from public.reading_progress where story_id = 'e0000000-0000-0000-0000-000000000001'),
  0.7000::numeric(5, 4), 'retirada: progresso preservado');

-- Assinatura + concessão: independentes -------------------------------------------------------------
select pg_temp.login('d3333333-3333-3333-3333-333333333333');
select is(public.premium_source(), 'subscription', 'assinatura + concessão: assinatura tem prioridade na tela');
select pg_temp.logout();
update public.subscriptions set status = 'expired', current_period_end = now() - interval '1 minute'
  where user_id = 'd3333333-3333-3333-3333-333333333333';
select pg_temp.login('d3333333-3333-3333-3333-333333333333');
select is(public.premium_source(), 'grant', 'assinatura expirou: concessão continua');
select is(public.story_access('e0000000-0000-0000-0000-000000000001'), 'full', 'assinatura expirou: segue com acesso completo');
select pg_temp.logout();
update public.subscriptions set status = 'active', current_period_end = now() + interval '30 days'
  where user_id = 'd3333333-3333-3333-3333-333333333333';
select pg_temp.login('d9999999-9999-9999-9999-999999999999');
select public.set_premium_grant('d3333333-3333-3333-3333-333333333333', false);
select pg_temp.login('d3333333-3333-3333-3333-333333333333');
select is(public.premium_source(), 'subscription', 'retirar a concessão não mexe na assinatura');
select pg_temp.logout();
select is((select status::text from public.subscriptions where user_id = 'd3333333-3333-3333-3333-333333333333'), 'active',
  'assinatura intacta depois de retirar a concessão');

select * from finish();
rollback;
