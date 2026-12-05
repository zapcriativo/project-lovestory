-- Publicar a história publica as personagens ligadas (migration 20261218000000).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into public.characters (id, slug, name, age, status) values
  ('c1000000-0000-0000-0000-000000000001', 'pc-a', 'PC A', 30, 'draft'),
  ('c1000000-0000-0000-0000-000000000002', 'pc-b', 'PC B', 31, 'draft'),
  ('c1000000-0000-0000-0000-000000000003', 'pc-c', 'PC C', 32, 'published'),
  ('c1000000-0000-0000-0000-000000000004', 'pc-outra', 'PC Outra', 33, 'draft');
insert into public.stories (id, slug, title, status) values
  ('d1000000-0000-0000-0000-000000000001', 'pc-hist', 'PC história', 'draft');
insert into public.story_characters (story_id, character_id) values
  ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001'),
  ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002'),
  ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000003');

select is((select count(*)::int from public.characters where slug in ('pc-a','pc-b') and status = 'draft'), 2,
  'história em rascunho não publica as personagens');

update public.stories set status = 'published' where slug = 'pc-hist';
select is((select count(*)::int from public.characters where slug in ('pc-a','pc-b') and status = 'published'), 2,
  'publicar a história publica as 2 personagens em rascunho');
select is((select status::text from public.characters where slug = 'pc-c'), 'published', 'personagem já publicada continua');
select is((select status::text from public.characters where slug = 'pc-outra'), 'draft', 'personagem sem ligação não muda');

update public.stories set status = 'draft' where slug = 'pc-hist';
select is((select count(*)::int from public.characters where slug in ('pc-a','pc-b','pc-c') and status = 'published'), 3,
  'despublicar a história não volta as personagens para rascunho');

-- Personagem ligada depois, com a história já publicada.
update public.stories set status = 'published' where slug = 'pc-hist';
insert into public.story_characters (story_id, character_id) values
  ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000004');
select is((select status::text from public.characters where slug = 'pc-outra'), 'published', 'ligar personagem a história publicada a publica');

-- Insert já publicado + casal com membros em rascunho.
insert into public.characters (id, slug, name, kind, age, status) values
  ('c2000000-0000-0000-0000-000000000001', 'pc-m1', 'M1', 'individual', 30, 'draft'),
  ('c2000000-0000-0000-0000-000000000002', 'pc-m2', 'M2', 'individual', 30, 'draft'),
  ('c2000000-0000-0000-0000-000000000003', 'pc-casal', 'Casal', 'couple', null, 'draft');
insert into public.character_members (couple_id, member_id) values
  ('c2000000-0000-0000-0000-000000000003', 'c2000000-0000-0000-0000-000000000001'),
  ('c2000000-0000-0000-0000-000000000003', 'c2000000-0000-0000-0000-000000000002');
insert into public.stories (id, slug, title, status) values
  ('d1000000-0000-0000-0000-000000000002', 'pc-hist2', 'PC história 2', 'published');
insert into public.story_characters (story_id, character_id) values
  ('d1000000-0000-0000-0000-000000000002', 'c2000000-0000-0000-0000-000000000003');
select is((select status::text from public.characters where slug = 'pc-casal'), 'published', 'casal ligado a história publicada é publicado');
select is((select count(*)::int from public.characters where slug in ('pc-m1','pc-m2') and status = 'published'), 2, 'membros do casal também');
select is((select count(*)::int from pg_trigger where tgname in ('stories_publish_characters','story_characters_publish_character')), 2, 'triggers existem');

select * from finish();
rollback;
