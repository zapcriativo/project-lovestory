-- Imagens de referência de pose por ato (public.act_references, migration 20261219000000): só admin lê/insere/apaga;
-- leitora e visitante não veem nem escrevem; no máximo 5 por ato (trigger); outro ato tem o seu limite.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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
  ('a1111111-1111-1111-1111-111111111111', 'leitora-ref@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('a9999999-9999-9999-9999-999999999999', 'admin-ref@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'a9999999-9999-9999-9999-999999999999';

-- Admin insere e lê -----------------------------------------------------------------
select pg_temp.login('a9999999-9999-9999-9999-999999999999');
select lives_ok($$ insert into public.act_references (act_id, path, created_by) values ('oral_ela', 'oral_ela/1.png', 'a9999999-9999-9999-9999-999999999999') $$, 'admin insere referência');
select is((select count(*)::int from public.act_references), 1, 'admin lê');
select is((select position from public.act_references where path = 'oral_ela/1.png'), 0, '1ª referência do ato: posição 0');
select lives_ok($$ insert into public.act_references (act_id, path) values ('oral_ela', 'oral_ela/2.png'), ('oral_ela', 'oral_ela/3.png'), ('oral_ela', 'oral_ela/4.png'), ('oral_ela', 'oral_ela/5.png') $$, 'admin chega a 5 no mesmo ato');
select is((select position from public.act_references where path = 'oral_ela/5.png'), 4, 'posição segue a fila');
select throws_ok($$ insert into public.act_references (act_id, path) values ('oral_ela', 'oral_ela/6.png') $$, '23514', 'act_references_limit', '6ª referência do mesmo ato é recusada');
select lives_ok($$ insert into public.act_references (act_id, path) values ('oral_ele', 'oral_ele/1.png') $$, 'outro ato tem o seu próprio limite');
select lives_ok($$ delete from public.act_references where path = 'oral_ela/5.png' $$, 'admin apaga');
select lives_ok($$ insert into public.act_references (act_id, path) values ('oral_ela', 'oral_ela/7.png') $$, 'depois de apagar, cabe de novo');

-- Leitora: nada -------------------------------------------------------------------------
select pg_temp.login('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.act_references), 0, 'leitora não vê nenhuma referência');
select throws_ok($$ insert into public.act_references (act_id, path) values ('oral_ela', 'oral_ela/x.png') $$, '42501', null, 'leitora não insere');
delete from public.act_references;
select pg_temp.logout();
select is((select count(*)::int from public.act_references), 6, 'leitora não apaga (as 6 linhas continuam)');

-- Visitante: nada -----------------------------------------------------------------------
select pg_temp.logout();
set local role anon;
select throws_ok($$ select count(*) from public.act_references $$, '42501', null, 'visitante não tem acesso à tabela');

select * from finish();
rollback;
