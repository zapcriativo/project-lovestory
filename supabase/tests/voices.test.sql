-- Vozes da narração: lista fechada (união MiniMax + xAI + ElevenLabs + Gemini, public.is_known_voice), modelo de TTS por
-- história (stories.narrator_tts_model, lista fechada, nulo = modelo do ambiente) e escrita só por admin.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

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
grant execute on all functions in schema pg_temp to authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'leitora@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true, "display_name": "Leitora"}'),
  ('99999999-9999-9999-9999-999999999999', 'admin@teste.test', '{"birth_date": "1985-03-03", "terms_accepted": true, "display_name": "Admin"}');
update public.profiles set role = 'admin' where id = '99999999-9999-9999-9999-999999999999';

insert into public.stories (slug, title, status, publish_at)
values ('v-story', 'Voz', 'published', now() - interval '1 day');
insert into public.characters (slug, name, kind, age, status) values ('v-ana', 'Ana', 'individual', 30, 'published');

select throws_ok($$update public.characters set voice = 'pf_dora' where slug = 'v-ana'$$, '23514', null, 'voz fora da lista é recusada (personagem)');
select throws_ok($$update public.stories set narrator_voice = 'Nope' where slug = 'v-story'$$, '23514', null, 'voz fora da lista é recusada (narrador)');
select lives_ok($$update public.characters set voice = 'SweetGirl' where slug = 'v-ana'$$, 'voz do MiniMax é aceita');
select lives_ok($$update public.characters set voice = 'ara' where slug = 'v-ana'$$, 'voz do xAI é aceita (troca de modelo não trava)');
select lives_ok($$update public.stories set narrator_voice = 'luna' where slug = 'v-story'$$, 'narrador do xAI é aceito');

select lives_ok($$update public.stories set narrator_voice = 'Alice' where slug = 'v-story'$$, 'voz do ElevenLabs é aceita');
select lives_ok($$update public.stories set narrator_voice = 'Zubenelgenubi' where slug = 'v-story'$$, 'voz do Gemini é aceita');
select throws_ok($$update public.stories set narrator_voice = 'alice' where slug = 'v-story'$$, '23514', null, 'id de voz é exato (caixa importa)');
select is((select narrator_tts_model from public.stories where slug = 'v-story'), null, 'sem escolha, o modelo da história é nulo (usa o do ambiente)');
select lives_ok($$update public.stories set narrator_tts_model = 'tts-gemini-3-1-flash' where slug = 'v-story'$$, 'modelo Gemini é aceito');
select throws_ok($$update public.stories set narrator_tts_model = 'tts-kokoro' where slug = 'v-story'$$, '23514', null, 'modelo fora da lista é recusado');
update public.stories set narrator_tts_model = null, narrator_voice = 'luna' where slug = 'v-story';

select pg_temp.login('99999999-9999-9999-9999-999999999999');
update public.characters set voice = 'WiseWoman' where slug = 'v-ana';
update public.stories set narrator_voice = 'CalmWoman' where slug = 'v-story';
select pg_temp.logout();
select is((select voice from public.characters where slug = 'v-ana'), 'WiseWoman', 'admin troca a voz da personagem');

select pg_temp.login('11111111-1111-1111-1111-111111111111');
update public.characters set voice = 'LivelyGirl' where slug = 'v-ana';
update public.stories set narrator_voice = 'LivelyGirl', narrator_tts_model = 'tts-xai-v1' where slug = 'v-story';
select pg_temp.logout();
select is((select voice from public.characters where slug = 'v-ana'), 'WiseWoman', 'leitora não troca a voz da personagem');
select is((select narrator_voice from public.stories where slug = 'v-story'), 'CalmWoman', 'leitora não troca a voz do narrador');
select is((select narrator_tts_model from public.stories where slug = 'v-story'), null, 'leitora não troca o modelo do narrador');

select * from finish();
rollback;
