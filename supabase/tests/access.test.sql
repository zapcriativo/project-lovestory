-- Regras de acesso do Entrelinhas: cadastro 18+, vagas grátis, Premium e RLS do texto.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

-- Helpers ---------------------------------------------------------------------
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

create function pg_temp.ch(p_slug text, p_number int) returns uuid language sql as $$
  select c.id from public.chapters c join public.stories s on s.id = c.story_id
  where s.slug = p_slug and c.number = p_number;
$$;

create function pg_temp.story(p_slug text) returns uuid language sql as $$
  select id from public.stories where slug = p_slug;
$$;

grant execute on all functions in schema pg_temp to authenticated;

-- Cadastro --------------------------------------------------------------------
select throws_ok(
  $$ insert into auth.users (id, email, raw_user_meta_data)
     values (gen_random_uuid(), 'menor@teste.test',
             jsonb_build_object('birth_date', (current_date - interval '17 years')::date, 'terms_accepted', true)) $$,
  'P0001', 'underage_or_missing_birth_date', 'cadastro de menor de 18 é recusado'
);

select throws_ok(
  $$ insert into auth.users (id, email, raw_user_meta_data)
     values (gen_random_uuid(), 'semtermo@teste.test',
             jsonb_build_object('birth_date', '1990-01-01', 'terms_accepted', false)) $$,
  'P0001', 'terms_not_accepted', 'cadastro sem aceite dos termos é recusado'
);

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'leitora@teste.test',
   '{"birth_date": "1995-05-10", "terms_accepted": true, "display_name": "Leitora"}');

select is(
  (select age_verification_status::text from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  'self_declared', 'perfil nasce com idade autodeclarada'
);

-- Fixtures: temporadas de 3 capítulos; 2 já publicados, o 3º em uma semana ----
insert into public.stories (slug, title, tier, status, total_chapters) values
  ('t-free-a', 'Grátis A', 'free', 'published', 3),
  ('t-free-b', 'Grátis B', 'free', 'published', 3),
  ('t-free-c', 'Grátis C', 'free', 'published', 3),
  ('t-free-done', 'Grátis completa', 'free', 'published', 3),
  ('t-premium', 'Premium', 'premium', 'published', 3),
  ('t-draft', 'Rascunho', 'free', 'draft', 3);

insert into public.chapters (story_id, number, title, publish_at)
select s.id, n, 'Cap ' || n,
  case
    when s.slug = 't-free-done' then now() - make_interval(days => 30 - n)
    when n < 3 then now() - make_interval(days => 10 - n)
    else now() + interval '7 days'
  end
from public.stories s cross join generate_series(1, 3) n
where s.slug like 't-%';

insert into public.chapter_contents (chapter_id, body)
select c.id, 'texto' from public.chapters c join public.stories s on s.id = c.story_id where s.slug like 't-%';

-- Sem vaga / sem assinatura ----------------------------------------------------
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select ok(public.can_read_chapter(pg_temp.ch('t-premium', 1)), 'capítulo 1 de Premium é leitura livre');
select ok(not public.can_read_chapter(pg_temp.ch('t-free-a', 2)), 'grátis em publicação exige vaga');
select ok(public.can_read_chapter(pg_temp.ch('t-free-done', 2)), 'grátis completa não exige vaga');
select ok(not public.can_read_chapter(pg_temp.ch('t-draft', 1)), 'rascunho não é legível');
select is((select count(*)::int from public.chapter_contents where chapter_id = pg_temp.ch('t-free-a', 2)), 0,
  'RLS esconde o texto de capítulo sem acesso');

-- Vagas grátis -----------------------------------------------------------------
select is(public.follow_story(pg_temp.story('t-free-a'))::text, 'free_slot', 'seguir grátis ocupa vaga');
select ok(public.can_read_chapter(pg_temp.ch('t-free-a', 2)), 'com vaga lê o capítulo publicado');
select ok(not public.can_read_chapter(pg_temp.ch('t-free-a', 3)), 'capítulo futuro continua bloqueado');
select is(public.follow_story(pg_temp.story('t-free-b'))::text, 'free_slot', 'segunda vaga');
select throws_ok($$ select public.follow_story(pg_temp.story('t-free-c')) $$, 'P0001', 'free_slots_full',
  'terceira novelinha grátis em publicação é recusada');
select is(public.free_slots_used(), 2, 'duas vagas em uso');

select throws_ok(
  $$ insert into public.library_entries (user_id, story_id, via)
     values ('11111111-1111-1111-1111-111111111111', pg_temp.story('t-free-c'), 'free_slot') $$,
  '42501', null, 'não dá para furar a vaga inserindo direto na biblioteca'
);
select throws_ok(
  $$ update public.profiles set role = 'admin' where id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null, 'leitora não consegue virar admin'
);

-- Premium ----------------------------------------------------------------------
select ok(not public.can_read_chapter(pg_temp.ch('t-premium', 2)), 'Premium bloqueado sem assinatura');

select pg_temp.logout();
insert into public.subscriptions (user_id, provider, status, current_period_end)
values ('11111111-1111-1111-1111-111111111111', 'fake', 'active', now() + interval '30 days');
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select ok(public.can_read_chapter(pg_temp.ch('t-premium', 2)), 'assinatura ativa libera Premium');
select is(public.follow_story(pg_temp.story('t-free-c'))::text, 'premium', 'com Premium seguir não gasta vaga');

select pg_temp.logout();
update public.subscriptions set status = 'canceled', cancel_at_period_end = true
where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select ok(public.can_read_chapter(pg_temp.ch('t-premium', 2)), 'cancelada vale até o fim do período');

select pg_temp.logout();
update public.subscriptions set status = 'expired', current_period_end = now() - interval '1 minute'
where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select ok(not public.can_read_chapter(pg_temp.ch('t-premium', 2)), 'expirada volta o cadeado');
select ok(not public.can_read_chapter(pg_temp.ch('t-free-c', 2)), 'grátis seguida pelo Premium fica bloqueada sem vaga');
select is((select count(*)::int from public.library_entries where story_id = pg_temp.story('t-premium')), 0,
  'sanidade: Premium não estava na biblioteca');

-- Último capítulo publicado libera a vaga ----------------------------------------
select pg_temp.logout();
update public.chapters set publish_at = now() - interval '1 minute'
where id = pg_temp.ch('t-free-a', 3);
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select is(public.follow_story(pg_temp.story('t-free-c'))::text, 'free_slot',
  'temporada concluída libera a vaga e a grátis passa a usá-la');
select ok(public.can_read_chapter(pg_temp.ch('t-free-a', 3)), 'temporada concluída segue legível');

select * from finish();
rollback;
