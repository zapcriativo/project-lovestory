-- Prazer Guiado (migrations 20261225000000 e 20270104000000): visitante não vê nada; conta grátis adulta faz UMA sessão
-- completa, uma única vez (guided_access: free_available -> free_used; unique parcial; arquivos completos só na transação que
-- inicia a sessão, sem retomada); quem já usou só ouve a INTRODUÇÃO; Premium (assinatura ou concessão) e admin
-- leem tudo o que está publicado (admin também o rascunho), sem limite de sessões; só admin escreve; a pessoa registra e lê
-- só as próprias sessões e nunca apaga/altera.
begin;
create extension if not exists pgtap with schema extensions;
select plan(118);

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
  ('a1000000-0000-0000-0000-000000000001', 'gratis-guiado@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('a2000000-0000-0000-0000-000000000002', 'premium-guiado@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('a3000000-0000-0000-0000-000000000003', 'cortesia-guiado@teste.test', '{"birth_date": "1990-03-03", "terms_accepted": true}'),
  ('a4000000-0000-0000-0000-000000000004', 'pendente-guiado@teste.test', '{"birth_date": "1992-04-04", "terms_accepted": true}'),
  ('a5000000-0000-0000-0000-000000000005', 'usada-guiado@teste.test', '{"birth_date": "1993-06-06", "terms_accepted": true}'),
  ('a6000000-0000-0000-0000-000000000006', 'janela-guiado@teste.test', '{"birth_date": "1994-07-07", "terms_accepted": true}'),
  ('a9000000-0000-0000-0000-000000000009', 'admin-guiado@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = 'a9000000-0000-0000-0000-000000000009';
-- Conta sem idade confirmada (não adulta para o app), mesmo com Premium.
update public.profiles set adult_confirmed_at = null, age_verification_status = 'pending' where id = 'a4000000-0000-0000-0000-000000000004';
insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('a2000000-0000-0000-0000-000000000002', 'fake', 'active', now() + interval '30 days', false),
  ('a4000000-0000-0000-0000-000000000004', 'fake', 'active', now() + interval '30 days', false);
insert into public.premium_grants (user_id) values ('a3000000-0000-0000-0000-000000000003');
-- a5: usou a sessão grátis há 5 horas; a6: usou há 1 hora (sem retomada em nenhum dos dois casos).
insert into public.guided_sessions (user_id, options, planned_seconds, free_trial, created_at) values
  ('a5000000-0000-0000-0000-000000000005', '{"minutes": 15}', 900, true, now() - interval '5 hours'),
  ('a6000000-0000-0000-0000-000000000006', '{"minutes": 15}', 900, true, now() - interval '1 hour');

-- Catálogo do teste: um ato publicado com imagem e um rascunho; falas publicadas (intro, instrução) e uma rascunho; música.
update public.guided_acts set published = true, image_path = 'atos/oral-nela-na-cadeira.webp'
  where slug = 'oral-nela-na-cadeira';
update public.guided_acts set image_path = 'atos/rascunho.webp' where slug = 'de-quatro';
insert into public.guided_lines (id, act_id, kind, level, text, audio_path, audio_seconds, published) values
  ('b1000000-0000-0000-0000-000000000001', null, 'intro', 1, 'Oi, vocês dois. [breath] Fiquem bem pertinho.', 'linhas/intro-1.mp3', 4.2, true),
  ('b1000000-0000-0000-0000-000000000002', '6d000000-0000-4000-8000-000000000202', 'instrucao', 1, 'Sente na beira da cadeira.', 'linhas/instrucao-1.mp3', 3.1, true),
  ('b1000000-0000-0000-0000-000000000003', '6d000000-0000-4000-8000-000000000202', 'incentivo', 2, 'Isso, assim mesmo. [moan]', 'linhas/incentivo-2.mp3', 2.0, false),
  ('b1000000-0000-0000-0000-000000000004', null, 'intro', 2, 'Intro em rascunho.', 'linhas/intro-rascunho.mp3', 3.0, false),
  ('b1000000-0000-0000-0000-000000000005', null, 'continuar', 1, 'Continuem… [breath]', 'linhas/continuar-1.mp3', 1.5, true),
  ('b1000000-0000-0000-0000-000000000006', null, 'pular', 1, 'Tudo bem, vamos para outra…', 'linhas/pular-1.mp3', 2.0, true);
-- Falas em partes (marca de música no meio): audio_path = 1ª parte, audio_seconds = soma.
insert into public.guided_lines (id, act_id, kind, level, text, audio_path, audio_seconds, audio_parts, published) values
  ('b1000000-0000-0000-0000-000000000007', null, 'intro', 1, 'Vou colocar uma música [playmusic] Pronto!', 'linhas/intro-p1.mp3', 5.0,
   '[{"path":"linhas/intro-p1.mp3","seconds":3,"music":null,"text":"Vou colocar uma música"},{"path":"linhas/intro-p2.mp3","seconds":2,"music":"play","text":"Pronto!"}]', true),
  ('b1000000-0000-0000-0000-000000000008', '6d000000-0000-4000-8000-000000000202', 'instrucao', 1, 'Sente aqui [pausemusic] agora vai', 'linhas/instr-p1.mp3', 4.0,
   '[{"path":"linhas/instr-p1.mp3","seconds":2,"music":null,"text":"Sente aqui"},{"path":"linhas/instr-p2.mp3","seconds":2,"music":"pause","text":"agora vai"}]', true);
insert into public.guided_music (id, title, prompt, audio_path, published) values
  ('c1000000-0000-0000-0000-000000000001', 'Soul lento', 'slow soul', 'musicas/soul.m4a', true);

-- Regras do esquema --------------------------------------------------------------------------
select throws_ok($$ insert into public.guided_lines (kind, level, text) values ('instrucao', 1, 'sem ato') $$,
  '23514', null, 'instrução exige ato');
select throws_ok($$ insert into public.guided_lines (kind, level, text) values ('brinquedo', 1, 'sem brinquedo') $$,
  '23514', null, 'fala de brinquedo exige o brinquedo');
select throws_ok($$ insert into public.guided_lines (kind, level, text) values ('intro', 3, 'nível 3') $$,
  '23514', null, 'nível só 1 ou 2');
update public.guided_lines set text = 'Oi, vocês dois. Fiquem pertinho.' where id = 'b1000000-0000-0000-0000-000000000001';
select is((select audio_path from public.guided_lines where id = 'b1000000-0000-0000-0000-000000000001'), null,
  'texto mudou sem trocar o áudio: áudio antigo é descartado');
update public.guided_lines set audio_path = 'linhas/intro-1.mp3', audio_seconds = 4.2 where id = 'b1000000-0000-0000-0000-000000000001';
select throws_ok($$ insert into public.guided_lines (act_id, kind, level, text) values ('6d000000-0000-4000-8000-000000000202', 'continuar', 1, 'com ato') $$,
  '23514', null, 'continuar é do banco geral: não aceita ato');
select throws_ok($$ insert into public.guided_lines (kind, level, text) values ('xyz', 1, 'tipo inválido') $$,
  '23514', null, 'tipo de fala fora da lista');
select throws_ok($$ insert into public.guided_lines (kind, level, text, audio_parts) values ('pular', 1, 'x', '{"a":1}') $$,
  '23514', null, 'audio_parts precisa ser lista');
select throws_ok($$ insert into public.guided_lines (kind, level, text, delivery) values ('pular', 1, 'x', 'gritado') $$,
  '23514', null, 'delivery só auto, soft ou plain');
insert into public.guided_lines (id, kind, level, text, audio_path, audio_seconds, audio_parts) values
  ('b1000000-0000-0000-0000-000000000009', 'intro', 1, 'Antes [playmusic] depois', 'linhas/tmp-p1.mp3', 2, '[{"path":"linhas/tmp-p1.mp3","seconds":2,"music":null,"text":"Antes"}]');
update public.guided_lines set text = 'Outro texto' where id = 'b1000000-0000-0000-0000-000000000009';
select is((select audio_parts from public.guided_lines where id = 'b1000000-0000-0000-0000-000000000009'), null,
  'texto mudou sem trocar o áudio: as partes também são descartadas');
delete from public.guided_lines where id = 'b1000000-0000-0000-0000-000000000009';
-- Silêncio [pauseXs] (migration 20261230000000): mudar só o X não descarta o áudio; pôr/tirar/mover a marca, sim.
select is(public.guided_narration_key('Oi [pause8s] tchau [ Pause 2,5 s ]'), 'Oi [pause*] tchau [pause*]',
  'chave de narração: cada [pauseXs] vira [pause*] (espaços, vírgula e caixa não importam)');
select is(public.guided_narration_key('Oi [pause] [long-pause] [breath]'), 'Oi [pause] [long-pause] [breath]',
  'chave de narração: [pause] curta e outras marcas ficam como estão');
insert into public.guided_lines (id, kind, level, text, audio_path, audio_seconds, audio_parts, voice) values
  ('b1000000-0000-0000-0000-00000000000a', 'intro', 1, 'Fiquem quietos [pause8s] agora vem', 'linhas/sil-p1.mp3', 4,
   '[{"path":"linhas/sil-p1.mp3","seconds":2,"music":null,"text":"Fiquem quietos"},{"path":"linhas/sil-p2.mp3","seconds":2,"music":null,"text":"agora vem"}]', 'ara');
update public.guided_lines set text = 'Fiquem quietos [pause12s] agora vem' where id = 'b1000000-0000-0000-0000-00000000000a';
select is((select audio_path from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a'), 'linhas/sil-p1.mp3',
  'só o X da marca mudou: o áudio (caminho) é mantido');
select is((select jsonb_array_length(audio_parts) from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a'), 2,
  'só o X da marca mudou: as partes também são mantidas');
select is((select voice from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a'), 'ara',
  'só o X da marca mudou: a voz registrada é mantida');
update public.guided_lines set text = 'Fiquem quietos [ pause 2,5 s ] agora vem' where id = 'b1000000-0000-0000-0000-00000000000a';
select is((select audio_seconds from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a'), 4.00,
  'X com vírgula e espaços: ainda é só o número: áudio mantido');
update public.guided_lines set text = 'Fiquem quietos agora vem' where id = 'b1000000-0000-0000-0000-00000000000a';
select is((select audio_path from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a'), null,
  'marca tirada: o áudio é descartado (a fala vira outros pedaços)');
update public.guided_lines set text = 'Fiquem quietos [pause3s] agora vem', audio_path = 'linhas/sil-p1.mp3', audio_seconds = 4,
  audio_parts = '[{"path":"linhas/sil-p1.mp3","seconds":2,"music":null,"text":"Fiquem quietos"}]' where id = 'b1000000-0000-0000-0000-00000000000a';
update public.guided_lines set text = 'Fiquem [pause3s] quietos agora vem' where id = 'b1000000-0000-0000-0000-00000000000a';
select is((select audio_parts from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a'), null,
  'marca movida de lugar: as partes são descartadas');
delete from public.guided_lines where id = 'b1000000-0000-0000-0000-00000000000a';
select is((select count(*)::int from public.guided_lines where style_version = 1 and delivery = 'soft'), (select count(*)::int from public.guided_lines),
  'padrão: estilo versão 1 e entrega soft (voz suave)');
select is((select count(*)::int from public.guided_narrators where is_default), 1, 'seed: uma narradora padrão');
select is((select count(*)::int from public.guided_acts where phase = 'aquecimento'), 6, 'seed: 6 passos de aquecimento');
select is((select count(*)::int from public.guided_acts where phase = 'ato'), 23, 'seed: 23 atos (inclui masturbação mútua, 2 exibições e 2 anais nele)');
select ok(exists (select 1 from public.guided_acts where slug = 'oral-nela-na-cadeira' and 'cadeira' = any(furniture)),
  'seed: oral nela na cadeira');
-- Atos finais (migration 20270101000000): 3 atos, rascunho, sem imagem; restrição só nos que têm quem recusar.
select is((select array_agg(slug order by position) from public.guided_acts where phase = 'final' and category = 'final'),
  array['gozam-juntos', 'goza-na-boca', 'goza-nos-peitos'], 'seed: 3 atos finais (fase e categoria final)');
select is((select count(*)::int from public.guided_acts where phase = 'final' and (published or image_path is not null)), 0,
  'seed: finais nascem rascunho e sem imagem');
select is((select array_agg(slug order by slug) from public.guided_acts where phase = 'final' and tags <> '{}'),
  array['goza-na-boca', 'goza-nos-peitos'], 'seed: o final "juntos" não tem marca de restrição');
-- Masturbação mútua (migration 20270102000000): categoria nova, rascunho sem imagem, restrição própria, antes do primeiro oral.
select ok(exists (
  select 1 from public.guided_acts
  where slug = 'masturbacao-mutua' and phase = 'ato' and category = 'masturbacao' and not published and image_path is null
    and tags = '{masturbacao_mutua}' and image_prompt <> ''
), 'seed: masturbação mútua (categoria masturbacao, rascunho, sem imagem, restrição masturbacao_mutua)');
select ok((select position from public.guided_acts where slug = 'masturbacao-mutua')
  > (select max(position) from public.guided_acts where phase = 'aquecimento')
  and (select position from public.guided_acts where slug = 'masturbacao-mutua')
  < (select min(position) from public.guided_acts where category = 'oral'), 'seed: masturbação mútua fica entre o aquecimento e o primeiro oral');
-- Exibição, anal nele e chicote (migration 20270103000000): rascunho sem imagem, marcas de restrição, brinquedos nos dois sentidos.
select ok((select count(*) = 2 and bool_and(phase = 'ato' and tags = '{exibicao}' and not published and image_path is null and image_prompt <> '')
  from public.guided_acts where category = 'exibicao'), 'seed: 2 atos de exibição (categoria exibicao, marca exibicao, rascunho, sem imagem)');
select ok((select max(position) from public.guided_acts where phase = 'aquecimento') < (select min(position) from public.guided_acts where category = 'exibicao')
  and (select max(position) from public.guided_acts where category = 'exibicao') < (select position from public.guided_acts where slug = 'masturbacao-mutua'),
  'seed: exibição fica depois do aquecimento e antes da masturbação mútua');
select ok((select count(*) = 3 and bool_and(not published and image_path is null)
  from public.guided_acts where category = 'anal' and slug in ('anal-de-conchinha', 'masturba-e-massageia-a-prostata', 'fio-terra'))
  and (select bool_and(tags = '{anal,anal_ele}') from public.guided_acts where slug in ('masturba-e-massageia-a-prostata', 'fio-terra')),
  'seed: atos anais nele (categoria anal, marcas anal e anal_ele, rascunho)');
select ok((select bool_and('chicote_ele_nela' = any(toys)) from public.guided_acts where slug in ('de-quatro', 'de-brucos', 'em-pe-por-tras', 'beira-da-cama'))
  and (select bool_and('chicote_ela_nele' = any(toys)) from public.guided_acts where slug in ('cavalgada', 'cavalgada-invertida', 'sentada-no-colo'))
  and not exists (select 1 from public.guided_acts where 'chicote_ele_nela' = any(toys) and 'chicote_ela_nele' = any(toys)),
  'seed: chicote ele nela / ela nele nos atos certos (e nenhum ato com os dois sentidos)');
select throws_ok($$ insert into public.guided_acts (slug, name, phase, category) values ('final-exibicao', 'X', 'final', 'exibicao') $$,
  '23514', null, 'fase final continua exigindo a categoria final (exibicao também não vale)');
select throws_ok($$ insert into public.guided_acts (slug, name, phase, category) values ('final-masturbacao', 'X', 'final', 'masturbacao') $$,
  '23514', null, 'fase final continua exigindo a categoria final');
select throws_ok($$ insert into public.guided_acts (slug, name, phase, category) values ('fase-invalida', 'X', 'xyz', 'posicao') $$,
  '23514', null, 'fase fora da lista');
select throws_ok($$ insert into public.guided_acts (slug, name, phase, category) values ('final-sem-cat', 'X', 'final', 'oral') $$,
  '23514', null, 'fase final exige a categoria final');
select throws_ok($$ insert into public.guided_acts (slug, name, phase, category) values ('ato-cat-final', 'X', 'ato', 'final') $$,
  '23514', null, 'categoria final só na fase final');

-- Visitante ---------------------------------------------------------------------------------------
select pg_temp.logout();
set local role anon;
select throws_ok($$ select * from public.guided_acts $$, '42501', null, 'visitante não lê atos');
select throws_ok($$ select * from public.guided_lines $$, '42501', null, 'visitante não lê falas');
select throws_ok($$ select * from public.guided_narrators $$, '42501', null, 'visitante não lê narradoras');
select throws_ok($$ select * from public.guided_music $$, '42501', null, 'visitante não lê músicas');
select throws_ok($$ select public.readable_guided_media(array['linhas/intro-1.mp3']) $$, '42501', null,
  'visitante não chama readable_guided_media');
select throws_ok($$ select public.can_use_guided() $$, '42501', null, 'visitante não chama can_use_guided');
select throws_ok($$ select public.guided_access() $$, '42501', null, 'visitante não chama guided_access');
select throws_ok($$ select public.guided_free_delivering() $$, '42501', null, 'visitante não chama guided_free_delivering');
select throws_ok($$ select * from public.guided_sessions $$, '42501', null, 'visitante não lê sessões');
select throws_ok($$ insert into public.guided_sessions (user_id, options) values ('a1000000-0000-0000-0000-000000000001', '{}') $$,
  '42501', null, 'visitante não registra sessão');
reset role;

-- Conta grátis que ainda não usou a sessão (free_available) ------------------------------------------
select pg_temp.login('a1000000-0000-0000-0000-000000000001');
select is(public.guided_access(), 'free_available', 'grátis nova: free_available');
select is(public.guided_free_delivering(), false, 'grátis nova: nada em entrega');
select is(public.can_use_guided(), true, 'grátis nova: lê o catálogo completo (para montar a sessão)');
select is((select count(*)::int from public.guided_narrators), 1, 'grátis nova: vê a narradora publicada');
select is((select count(*)::int from public.guided_acts), 1, 'grátis nova: vê só o ato publicado (catálogo)');
select is((select array_agg(id order by id) from public.guided_lines),
  array['b1000000-0000-0000-0000-000000000001'::uuid, 'b1000000-0000-0000-0000-000000000002'::uuid, 'b1000000-0000-0000-0000-000000000005'::uuid,
    'b1000000-0000-0000-0000-000000000006'::uuid, 'b1000000-0000-0000-0000-000000000007'::uuid, 'b1000000-0000-0000-0000-000000000008'::uuid],
  'grátis nova: todas as falas publicadas (precisa delas para montar a sessão), nenhum rascunho');
select is((select count(*)::int from public.guided_music), 1, 'grátis nova: vê o título da música publicada');
select is((select array_agg(p order by p collate "C") from public.readable_guided_media(array[
  'linhas/intro-1.mp3', 'linhas/instrucao-1.mp3', 'atos/oral-nela-na-cadeira.webp', 'musicas/soul.m4a', 'linhas/intro-rascunho.mp3',
  'linhas/intro-p1.mp3', 'linhas/intro-p2.mp3', 'linhas/instr-p1.mp3', 'linhas/instr-p2.mp3', 'linhas/continuar-1.mp3', 'linhas/pular-1.mp3']) p),
  array['linhas/intro-1.mp3', 'linhas/intro-p1.mp3', 'linhas/intro-p2.mp3'],
  'grátis nova: antes de iniciar, arquivos só das introduções (nenhum arquivo completo é assinado sem a sessão)');
select throws_ok($$ insert into public.guided_lines (kind, level, text) values ('intro', 1, 'invasão') $$,
  '42501', null, 'grátis não escreve falas');
with t as (update public.guided_acts set published = true returning 1) select is((select count(*)::int from t), 0,
  'grátis não altera atos (RLS)');
select throws_ok($$ insert into public.guided_narrators (name) values ('Outra') $$, '42501', null, 'grátis não cria narradora');
select throws_ok($$ insert into public.guided_sessions (user_id, options, planned_seconds)
  values ('a1000000-0000-0000-0000-000000000001', '{"minutes": 15}', 60) $$,
  '42501', null, 'grátis não registra sessão comum (só a grátis)');
select throws_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a2000000-0000-0000-0000-000000000002', '{}', true) $$,
  '42501', null, 'não registra sessão em nome de outra pessoa');
select lives_ok($$ insert into public.guided_sessions (user_id, options, planned_seconds, free_trial)
  values ('a1000000-0000-0000-0000-000000000001', '{"minutes": 15}', 60, true) $$, 'grátis nova inicia a sua sessão grátis');
select is(public.guided_access(), 'free_used', 'depois de iniciar: free_used (para sempre)');
select is(public.guided_free_delivering(), true, 'depois de iniciar, na mesma transação: entrega em andamento');
select throws_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a1000000-0000-0000-0000-000000000001', '{}', true) $$,
  '42501', null, 'a segunda sessão grátis é recusada pela política');
select is((select array_agg(p order by p collate "C") from public.readable_guided_media(array[
  'linhas/intro-1.mp3', 'linhas/instrucao-1.mp3', 'atos/oral-nela-na-cadeira.webp', 'musicas/soul.m4a', 'linhas/intro-rascunho.mp3', 'linhas/continuar-1.mp3']) p),
  array['atos/oral-nela-na-cadeira.webp', 'linhas/continuar-1.mp3', 'linhas/instrucao-1.mp3', 'linhas/intro-1.mp3', 'musicas/soul.m4a'],
  'grátis na entrega (mesma transação do início): arquivos publicados completos (rascunho e desconhecido ficam de fora)');
select throws_ok($$ delete from public.guided_sessions $$, '42501', null, 'conta não apaga a sessão (a cota é vitalícia)');
select throws_ok($$ update public.guided_sessions set free_trial = false $$, '42501', null, 'conta não altera a sessão (nem destrava a cota)');

-- Duas inserções grátis "simultâneas" (índice único parcial): o banco recusa a segunda mesmo sem a política ------------------
select pg_temp.logout();
select throws_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a1000000-0000-0000-0000-000000000001', '{}', true) $$,
  '23505', null, 'índice único: no máximo uma sessão grátis por conta');
select lives_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a1000000-0000-0000-0000-000000000001', '{}', false) $$,
  'o índice só vale para free_trial (sessões comuns não são limitadas)');
delete from public.guided_sessions where user_id = 'a1000000-0000-0000-0000-000000000001' and not free_trial;

-- Depois da entrega (outra transação: simulada recuando o created_at), a conta grátis NÃO recebe arquivos completos -------------
update public.guided_sessions set created_at = now() - interval '1 minute'
  where user_id = 'a1000000-0000-0000-0000-000000000001' and free_trial;
select pg_temp.login('a1000000-0000-0000-0000-000000000001');
select is(public.guided_free_delivering(), false, 'depois da entrega: nada em entrega (sem retomada)');
select is(public.can_use_guided(), false, 'depois da entrega: sem catálogo completo');
select is((select array_agg(p order by p collate "C") from public.readable_guided_media(array[
  'linhas/intro-1.mp3', 'linhas/instrucao-1.mp3', 'atos/oral-nela-na-cadeira.webp', 'musicas/soul.m4a']) p),
  array['linhas/intro-1.mp3'], 'depois da entrega: só a introdução (não consegue pedir URLs completas depois)');

-- Conta grátis que já usou (a5): sem retomada ---------------------------------------------------------------------
select pg_temp.login('a5000000-0000-0000-0000-000000000005');
select is(public.guided_access(), 'free_used', 'usada: free_used');
select is(public.guided_free_delivering(), false, 'usada: nada em entrega');
select is(public.can_use_guided(), false, 'usada: sem Prazer Guiado completo');
select is((select array_agg(id order by id) from public.guided_lines),
  array['b1000000-0000-0000-0000-000000000001'::uuid, 'b1000000-0000-0000-0000-000000000007'::uuid],
  'usada: só as introduções publicadas (nem continuar nem pular)');
select is((select count(*)::int from public.guided_lines where kind in ('continuar', 'pular')), 0, 'usada: nenhuma fala continuar/pular');
select is((select array_agg(p order by p collate "C") from public.readable_guided_media(array[
  'linhas/intro-1.mp3', 'linhas/instrucao-1.mp3', 'atos/oral-nela-na-cadeira.webp', 'musicas/soul.m4a', 'linhas/intro-rascunho.mp3',
  'linhas/intro-p1.mp3', 'linhas/intro-p2.mp3', 'linhas/instr-p1.mp3', 'linhas/instr-p2.mp3', 'linhas/continuar-1.mp3', 'linhas/pular-1.mp3']) p),
  array['linhas/intro-1.mp3', 'linhas/intro-p1.mp3', 'linhas/intro-p2.mp3'], 'usada: arquivos só das introduções (inclusive as partes)');
select throws_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a5000000-0000-0000-0000-000000000005', '{}', true) $$,
  '42501', null, 'usada: não inicia outra sessão grátis');
select throws_ok($$ insert into public.guided_sessions (user_id, options) values ('a5000000-0000-0000-0000-000000000005', '{}') $$,
  '42501', null, 'usada: não inicia sessão comum (sem Premium)');

-- Conta grátis que usou há 1 hora (a6): também sem retomada ---------------------------------------------------------------
select pg_temp.login('a6000000-0000-0000-0000-000000000006');
select is(public.guided_access(), 'free_used', 'há 1 hora: free_used');
select is(public.guided_free_delivering(), false, 'há 1 hora: nada em entrega (sem retomada)');
select is(public.can_use_guided(), false, 'há 1 hora: sem catálogo completo');
select is((select count(*)::int from public.readable_guided_media(array['atos/oral-nela-na-cadeira.webp', 'linhas/instrucao-1.mp3'])), 0,
  'há 1 hora: nenhum arquivo completo (não retoma)');
select is((select array_agg(p) from public.readable_guided_media(array['linhas/intro-1.mp3', 'linhas/instrucao-1.mp3']) p),
  array['linhas/intro-1.mp3'], 'há 1 hora: só a introdução');

-- Conta não adulta (mesmo com assinatura) -----------------------------------------------------------
select pg_temp.login('a4000000-0000-0000-0000-000000000004');
select is(public.can_use_guided(), false, 'sem idade confirmada: sem Prazer Guiado');
select is((select count(*)::int from public.guided_lines), 0, 'sem idade confirmada: nenhuma fala');
select is((select count(*)::int from public.readable_guided_media(array['linhas/intro-1.mp3'])), 0,
  'sem idade confirmada: nenhum arquivo');
select is(public.guided_access(), 'none', 'sem idade confirmada: guided_access none');
select throws_ok($$ insert into public.guided_sessions (user_id, options) values ('a4000000-0000-0000-0000-000000000004', '{}') $$,
  '42501', null, 'sem idade confirmada: não registra sessão');
select throws_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a4000000-0000-0000-0000-000000000004', '{}', true) $$,
  '42501', null, 'sem idade confirmada: não registra sessão grátis');

-- Premium (assinatura) -------------------------------------------------------------------------------
select pg_temp.login('a2000000-0000-0000-0000-000000000002');
select is(public.can_use_guided(), true, 'Premium: Prazer Guiado completo');
select is(public.guided_access(), 'premium', 'Premium: guided_access premium');
select lives_ok($$ insert into public.guided_sessions (user_id, options) values ('a2000000-0000-0000-0000-000000000002', '{}') $$, 'Premium inicia sessão');
select lives_ok($$ insert into public.guided_sessions (user_id, options) values ('a2000000-0000-0000-0000-000000000002', '{}') $$, 'Premium inicia outra (ilimitado)');
select throws_ok($$ insert into public.guided_sessions (user_id, options, free_trial) values ('a2000000-0000-0000-0000-000000000002', '{}', true) $$,
  '42501', null, 'Premium não registra como sessão grátis');
select is((select array_agg(id order by id) from public.guided_lines),
  array['b1000000-0000-0000-0000-000000000001'::uuid, 'b1000000-0000-0000-0000-000000000002'::uuid, 'b1000000-0000-0000-0000-000000000005'::uuid,
    'b1000000-0000-0000-0000-000000000006'::uuid, 'b1000000-0000-0000-0000-000000000007'::uuid, 'b1000000-0000-0000-0000-000000000008'::uuid],
  'Premium: todas as falas publicadas, inclusive continuar e pular (não as rascunho)');
select is((select array_agg(p order by p collate "C") from public.readable_guided_media(array[
  'linhas/intro-1.mp3', 'linhas/instrucao-1.mp3', 'linhas/incentivo-2.mp3', 'atos/oral-nela-na-cadeira.webp', 'atos/rascunho.webp',
  'musicas/soul.m4a', 'qualquer/coisa.mp3', 'linhas/instr-p2.mp3', 'linhas/continuar-1.mp3', 'linhas/pular-1.mp3', 'linhas/intro-p2.mp3']) p),
  array['atos/oral-nela-na-cadeira.webp', 'linhas/continuar-1.mp3', 'linhas/instr-p2.mp3', 'linhas/instrucao-1.mp3', 'linhas/intro-1.mp3',
    'linhas/intro-p2.mp3', 'linhas/pular-1.mp3', 'musicas/soul.m4a'],
  'Premium: arquivos publicados (inclusive partes, continuar e pular); rascunho e caminho desconhecido ficam de fora');
select is((select count(*)::int from public.guided_sessions where user_id <> (select auth.uid())), 0, 'Premium não lê sessões de outra pessoa');
with t as (delete from public.guided_lines returning 1) select is((select count(*)::int from t), 0, 'Premium não apaga falas (RLS)');
with t as (update public.guided_music set published = false returning 1) select is((select count(*)::int from t), 0,
  'Premium não altera músicas (RLS)');

-- Premium concedido pelo admin -------------------------------------------------------------------------
select pg_temp.login('a3000000-0000-0000-0000-000000000003');
select is(public.can_use_guided(), true, 'concessão: Prazer Guiado completo');
select is(public.guided_access(), 'premium', 'concessão: guided_access premium');
select is((select count(*)::int from public.readable_guided_media(array['atos/oral-nela-na-cadeira.webp', 'linhas/instrucao-1.mp3'])), 2,
  'concessão: imagem e falas dos atos');

-- Admin --------------------------------------------------------------------------------------------------
select pg_temp.login('a9000000-0000-0000-0000-000000000009');
select is(public.can_use_guided(), true, 'admin: Prazer Guiado completo');
select is((select count(*)::int from public.guided_lines), 8, 'admin: vê também as falas em rascunho');
select is((select count(*)::int from public.guided_acts), 32, 'admin: vê todo o catálogo (6 aquecimentos, 23 atos e 3 finais)');
select is((select count(*)::int from public.readable_guided_media(array['linhas/incentivo-2.mp3', 'atos/rascunho.webp', 'qualquer/coisa.mp3'])), 2,
  'admin: arquivos em rascunho, mas nunca caminho não referenciado');
select lives_ok($$ insert into public.guided_lines (kind, level, toy, text) values ('brinquedo', 2, 'vibrador', 'Liga o vibrador.') $$,
  'admin escreve falas');
select lives_ok($$ insert into public.guided_lines (kind, level, text, style_version, delivery) values ('pular', 2, 'Ok, vamos seguir.', 2, 'plain') $$,
  'admin escreve falas pular (banco geral, estilo 2, entrega plain)');
select lives_ok($$ update public.guided_acts set published = true where slug = 'de-quatro' $$, 'admin publica ato');
select lives_ok($$ update public.guided_narrators set speed = 0.95 where is_default $$, 'admin edita a narradora');
select is(public.guided_access(), 'premium', 'admin: guided_access premium');
select is((select count(*)::int from public.guided_sessions), 5, 'admin lê as sessões (métrica)');

select pg_temp.login('a1000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.guided_sessions), 1, 'grátis lê a própria sessão');

-- Ato final publicado: o catálogo aparece como o de qualquer ato; arquivo só para quem tem Premium ----------------------
select pg_temp.login('a9000000-0000-0000-0000-000000000009');
select lives_ok($$ update public.guided_acts set published = true, image_path = 'atos/gozam-juntos.webp' where slug = 'gozam-juntos' $$,
  'admin publica um ato final com imagem');
select pg_temp.login('a2000000-0000-0000-0000-000000000002');
select is((select array_agg(slug) from public.guided_acts where phase = 'final'), array['gozam-juntos'],
  'Premium: só o final publicado (os rascunhos não aparecem)');
select is((select count(*)::int from public.readable_guided_media(array['atos/gozam-juntos.webp'])), 1,
  'Premium: imagem do ato final publicado');
select pg_temp.login('a5000000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.readable_guided_media(array['atos/gozam-juntos.webp'])), 0,
  'usada: a imagem do ato final não sai (só a introdução)');

select * from finish();
rollback;
