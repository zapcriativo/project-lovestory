-- Backup do texto substituído por "Gerar novo texto com IA": só admin lê/escreve; leitora (mesmo Premium) e visitante, nada.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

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
  ('b1111111-1111-1111-1111-111111111111', 'leitora-bkp@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('b9999999-9999-9999-9999-999999999999', 'admin-bkp@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'b9999999-9999-9999-9999-999999999999';
insert into public.stories (id, slug, title, status) values
  ('b0000000-0000-0000-0000-000000000001', 'bkp-hist', 'Backup', 'draft');
insert into public.story_text_backups (story_id, body) values ('b0000000-0000-0000-0000-000000000001', 'Texto antigo.');

select pg_temp.login('b1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.story_text_backups), 0, 'leitora não enxerga backups');
select throws_ok($$ insert into public.story_text_backups (story_id, body) values ('b0000000-0000-0000-0000-000000000001', 'x') $$,
  null, null, 'leitora não escreve backup');
select pg_temp.logout();

set local role anon;
select throws_ok($$ select * from public.story_text_backups $$, '42501', null, 'visitante sem acesso à tabela');
select pg_temp.logout();

select pg_temp.login('b9999999-9999-9999-9999-999999999999');
select is((select body from public.story_text_backups where story_id = 'b0000000-0000-0000-0000-000000000001'), 'Texto antigo.', 'admin lê o backup');
select lives_ok($$ update public.story_text_backups set body = 'Outro.' where story_id = 'b0000000-0000-0000-0000-000000000001' $$, 'admin atualiza o backup');
select lives_ok($$ delete from public.story_text_backups where story_id = 'b0000000-0000-0000-0000-000000000001' $$, 'admin apaga o backup');
select pg_temp.logout();
delete from public.stories where id = 'b0000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.story_text_backups), 0, 'backup some com a história (cascade)');

select * from finish();
rollback;
