-- Personagens: visibilidade, escrita só admin, follows, idade 18+, casais e contagens do catálogo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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

create function pg_temp.chr(p_slug text) returns uuid language sql as $$
  select id from public.characters where slug = p_slug;
$$;

create function pg_temp.story(p_slug text) returns uuid language sql as $$
  select id from public.stories where slug = p_slug;
$$;

grant execute on all functions in schema pg_temp to authenticated;

-- Pessoas ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'leitora@teste.test',
   '{"birth_date": "1995-05-10", "terms_accepted": true, "display_name": "Leitora"}'),
  ('22222222-2222-2222-2222-222222222222', 'outra@teste.test',
   '{"birth_date": "1990-01-01", "terms_accepted": true, "display_name": "Outra"}'),
  ('99999999-9999-9999-9999-999999999999', 'admin@teste.test',
   '{"birth_date": "1985-03-03", "terms_accepted": true, "display_name": "Admin"}');
update public.profiles set role = 'admin' where id = '99999999-9999-9999-9999-999999999999';

-- Fixtures --------------------------------------------------------------------
insert into public.stories (slug, title, status, publish_at) values
  ('c-pub-1', 'Publicada 1', 'published', now() - interval '20 days'),
  ('c-pub-2', 'Publicada 2', 'published', now() - interval '5 days'),
  ('c-draft', 'Rascunho', 'draft', now() - interval '1 day'),
  ('c-agendada', 'Agendada', 'published', now() + interval '3 days');

insert into public.characters (slug, name, kind, origin_country, age, status) values
  ('c-ana', 'Ana', 'individual', 'BR', 30, 'published'),
  ('c-bia', 'Bia', 'individual', 'FR', 28, 'published'),
  ('c-rascunho', 'Rascunho', 'individual', 'BR', 25, 'draft'),
  ('c-sem-novela', 'Sem novela', 'individual', 'BR', 40, 'published'),
  ('c-so-rascunho-story', 'Só em rascunho', 'individual', 'PT', 33, 'published'),
  ('c-apoio', 'Só de apoio', 'individual', 'AR', 60, 'published'),
  ('c-apoio-vira', 'Apoio que vira protagonista', 'individual', 'BR', 45, 'published');
insert into public.characters (slug, name, kind, status) values ('c-casal', 'Ana & Bia', 'couple', 'published');

insert into public.character_members (couple_id, member_id) values
  (pg_temp.chr('c-casal'), pg_temp.chr('c-ana')),
  (pg_temp.chr('c-casal'), pg_temp.chr('c-bia'));

insert into public.story_characters (story_id, character_id, role) values
  (pg_temp.story('c-pub-1'), pg_temp.chr('c-ana'), 'protagonist'),
  (pg_temp.story('c-pub-2'), pg_temp.chr('c-casal'), 'protagonist'),
  (pg_temp.story('c-pub-2'), pg_temp.chr('c-rascunho'), 'supporting'),
  (pg_temp.story('c-draft'), pg_temp.chr('c-so-rascunho-story'), 'protagonist'),
  (pg_temp.story('c-agendada'), pg_temp.chr('c-sem-novela'), 'protagonist'),
  (pg_temp.story('c-pub-1'), pg_temp.chr('c-apoio'), 'supporting'),
  (pg_temp.story('c-pub-1'), pg_temp.chr('c-apoio-vira'), 'supporting'),
  (pg_temp.story('c-pub-2'), pg_temp.chr('c-apoio-vira'), 'protagonist');
-- Ligar a uma história publicada publica a personagem (migration 20261218000000); aqui a fixture precisa dela em
-- rascunho para testar a visibilidade.
update public.characters set status = 'draft' where slug = 'c-rascunho';

-- Banco: idade e casais --------------------------------------------------------
select throws_ok(
  $$ insert into public.characters (slug, name, kind, age) values ('c-menor', 'Menor', 'individual', 17) $$,
  '23514', null, 'personagem menor de 18 é recusada'
);
select throws_ok(
  $$ insert into public.characters (slug, name, kind, age, origin_country) values ('c-origem', 'Origem', 'individual', 30, 'brasil') $$,
  '23514', null, 'origem precisa ser ISO-2 maiúsculo'
);
select throws_ok(
  $$ insert into public.characters (slug, name, kind) values ('c-sem-idade', 'Sem idade', 'individual') $$,
  '23514', null, 'individual exige idade'
);
select throws_ok(
  $$ insert into public.characters (slug, name, kind, age) values ('c-casal-idade', 'Casal com idade', 'couple', 30) $$,
  '23514', null, 'casal não tem idade própria'
);
select throws_ok(
  format($$ insert into public.character_members (couple_id, member_id) values (%L, %L) $$, pg_temp.chr('c-ana'), pg_temp.chr('c-bia')),
  '23514', null, 'só casal pode ter membros'
);
insert into public.characters (slug, name, kind) values ('c-casal-2', 'Outro casal', 'couple');
select throws_ok(
  format($$ insert into public.character_members (couple_id, member_id) values (%L, %L) $$, pg_temp.chr('c-casal-2'), pg_temp.chr('c-casal')),
  '23514', null, 'casal só aceita membros individuais'
);
select throws_ok(
  format($$ update public.characters set kind = 'couple', age = null, origin_country = null where id = %L $$, pg_temp.chr('c-ana')),
  '23514', null, 'quem tem vínculo de casal não muda de tipo'
);

-- Catálogo: contagens -----------------------------------------------------------
select is((select published_stories from public.character_catalog where slug = 'c-ana'), 2,
  'individual conta as histórias dela e as do casal de que faz parte');
select is((select published_stories from public.character_catalog where slug = 'c-casal'), 1,
  'casal conta só as vinculadas a ele');
select is((select published_stories from public.character_catalog where slug = 'c-so-rascunho-story'), 0,
  'história em rascunho não conta');
select is((select published_stories from public.character_catalog where slug = 'c-sem-novela'), 0,
  'história agendada (publish_at no futuro) não conta');
select is((select origins from public.character_catalog where slug = 'c-casal'), array['BR', 'FR'],
  'casal herda as origens dos membros');
select is((select latest_publish_at::date from public.character_catalog where slug = 'c-ana'), (now() - interval '5 days')::date,
  'latest_publish_at considera as histórias do casal');

-- Catálogo: protagonistas (círculos do /descobrir) ------------------------------
select is((select protagonist_stories from public.character_catalog where slug = 'c-ana'), 2,
  'protagonist_stories conta as próprias e as do casal protagonista');
select is((select array[published_stories, protagonist_stories] from public.character_catalog where slug = 'c-apoio'), array[1, 0],
  'personagem só de apoio tem história lançada mas nenhuma como protagonista');
select is((select protagonist_stories from public.character_catalog where slug = 'c-apoio-vira'), 1,
  'apoio numa história e protagonista em outra lançada conta como protagonista');

-- Leitora ----------------------------------------------------------------------
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select is((select count(*)::int from public.characters where slug = 'c-rascunho'), 0, 'rascunho invisível para leitora');
select is((select count(*)::int from public.characters where slug = 'c-ana'), 1, 'publicada visível para leitora');
select is((select count(*)::int from public.story_characters where character_id = pg_temp.chr('c-rascunho')), 0,
  'vínculo de personagem em rascunho invisível para leitora');
select is((select count(*)::int from public.story_characters where story_id = pg_temp.story('c-draft')), 0,
  'vínculo de história em rascunho invisível para leitora');
select is((select count(*)::int from public.story_characters where story_id = pg_temp.story('c-agendada')), 0,
  'vínculo de história agendada invisível para leitora');

select throws_ok(
  $$ insert into public.characters (slug, name, kind, age, status) values ('c-hack', 'Hack', 'individual', 30, 'published') $$,
  '42501', null, 'leitora não cria personagem'
);
select throws_ok(
  format($$ insert into public.story_characters (story_id, character_id) values (%L, %L) $$, pg_temp.story('c-pub-1'), pg_temp.chr('c-bia')),
  '42501', null, 'leitora não vincula personagem a história'
);

-- Follow só nas próprias linhas -------------------------------------------------
insert into public.character_follows (user_id, character_id) values ('11111111-1111-1111-1111-111111111111', pg_temp.chr('c-ana'));
select throws_ok(
  format($$ insert into public.character_follows (user_id, character_id) values ('22222222-2222-2222-2222-222222222222', %L) $$, pg_temp.chr('c-bia')),
  '42501', null, 'não dá para seguir em nome de outra pessoa'
);
select pg_temp.login('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.character_follows), 0, 'follow de outra pessoa é invisível');

-- Admin ------------------------------------------------------------------------
select pg_temp.login('99999999-9999-9999-9999-999999999999');
select is((select count(*)::int from public.characters where slug = 'c-rascunho'), 1, 'admin vê rascunho');
select is((select protagonist_stories from public.character_catalog where slug = 'c-so-rascunho-story'), 0,
  'admin: protagonista só de história em rascunho não conta');
select is((select protagonist_stories from public.character_catalog where slug = 'c-sem-novela'), 0,
  'admin: protagonista só de história agendada não conta');
select is((select protagonist_stories from public.character_catalog where slug = 'c-bia'), 1,
  'admin: individual herda o protagonismo do casal');

select pg_temp.logout();
select * from finish();
rollback;
