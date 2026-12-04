-- Camada de compatibilidade (db/compat.sql): a separação de papéis e a leitura de identidade.
-- Roda como superusuário (pg_prove -U postgres), como os demais testes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- (d) auth.uid() ---------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
select is(auth.uid(), null, 'auth.uid() é null com claims vazio');

select set_config('request.jwt.claims', '{"sub": "not-a-uuid"}', true);
select is(auth.uid(), null, 'auth.uid() é null com sub inválido');

select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111"}', true);
select is(auth.uid(), '11111111-1111-1111-1111-111111111111'::uuid, 'auth.uid() lê o sub das claims');
select set_config('request.jwt.claims', '', true);

-- (c) app_authenticator não vira service_role ------------------------------------
create function pg_temp.try_set_role(p_login text, p_role text) returns text language plpgsql as $$
begin
  execute format('set local session authorization %I', p_login);
  execute format('set local role %I', p_role);
  raise exception 'ok' using errcode = 'XX999'; -- desfaz o session authorization (bloco com exceção = savepoint)
exception when others then
  return case when sqlstate = 'XX999' then 'ok' else sqlstate end;
end;
$$;
select is(pg_temp.try_set_role('app_authenticator', 'service_role'), '42501', 'app_authenticator não consegue set role service_role');
select is(pg_temp.try_set_role('app_authenticator', 'authenticated'), 'ok', 'app_authenticator consegue set role authenticated');
select is(pg_has_role('app_authenticator', 'service_role', 'member'), false, 'app_authenticator não é membro de service_role');

-- (a) authenticated sem claims não vê conteúdo restrito ---------------------------
insert into public.stories (slug, title, status, publish_at)
values ('compat-restrita', 'Restrita', 'published', now() - interval '1 day');
insert into public.story_contents (story_id, body)
select id, 'Parágrafo um.' || E'\n\n' || 'Parágrafo dois.' || E'\n\n' || 'Parágrafo três.' || E'\n\n' || 'Parágrafo quatro.'
from public.stories where slug = 'compat-restrita';

set local role authenticated;
select is((select count(*)::int from public.story_contents), 0, 'authenticated sem claims não lê story_contents');
select is((select count(*)::int from public.profiles), 0, 'authenticated sem claims não vê perfis');
reset role;

-- (b) anon continua barrado onde já era -------------------------------------------
set local role anon;
select throws_ok($$ select * from public.story_contents $$, '42501', null, 'anon segue barrado (42501) em story_contents');
reset role;

select * from finish();
rollback;
