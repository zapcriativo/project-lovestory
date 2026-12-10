-- Prazer Guiado (dez/2026): uma narradora "voyeur" guia o casal durante o sexo. O casal escolhe móveis, o que NÃO quer,
-- brinquedos, narradora, nível (1 normal / 2 explícito) e duração; o app monta a sessão (lib/guided/session.ts):
-- introdução → passos de aquecimento em ordem → atos sorteados → final, cada segmento com uma ilustração e falas curtas
-- da narradora intercaladas com música.
--
-- Acesso (o banco decide):
--   * can_use_guided(): adulta com Premium (assinatura ou concessão) ou admin. Só ela ouve os atos, vê as ilustrações e
--     toca as músicas.
--   * Adulta sem Premium: vê a narradora, o catálogo publicado (nomes e descrições dos atos, títulos das músicas) e ouve
--     só as falas de INTRODUÇÃO publicadas. Nenhuma outra fala, imagem ou música.
--   * Visitante (anon): nada.
--   * Escrita: só admin (falas, atos, músicas e narradora). guided_sessions: a própria pessoa registra e lê as suas.
-- Arquivos: prefixo privado `guided-media/` do bucket (lib/storage.ts), só por URL assinada depois de
-- readable_guided_media(paths) (lib/guided-media.ts). O avatar da narradora fica em `character-avatars/guia-<id>/...`
-- (público, retrato vestido), como as fotos de personagem.
-- Idioma: só pt-BR no lançamento. O texto e o áudio das falas são do idioma original; traduzir depois = tabela aditiva
-- (guided_line_translations), sem mudar esta.
-- Conteúdo gerado por IA nasce como RASCUNHO: atos, falas e músicas começam com published = false e o admin publica
-- depois de revisar. O seed só traz a narradora (publicada) e o catálogo de passos/atos (rascunho, sem falas nem imagem).

-------------------------------------------------------------------------------
-- Tabelas
-------------------------------------------------------------------------------
create table public.guided_narrators (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  -- Texto para a leitora (pt-BR): quem é a narradora.
  description text not null default '' check (length(description) <= 1000),
  -- Aparência em inglês (prompt do avatar; sempre vestida).
  visual text not null default '' check (length(visual) <= 1000),
  voice text not null default 'ara' check (length(btrim(voice)) > 0),
  tts_model text not null default 'tts-xai-v1' check (length(btrim(tts_model)) > 0),
  speed numeric(3, 2) not null default 0.90 check (speed between 0.70 and 1.50),
  avatar_path text,
  avatar_alt text,
  published boolean not null default false,
  is_default boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- No máximo uma narradora padrão.
create unique index guided_narrators_one_default_idx on public.guided_narrators (is_default) where is_default;

create trigger guided_narrators_updated_at before update on public.guided_narrators
  for each row execute function public.set_updated_at();

create table public.guided_acts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(btrim(name)) between 1 and 80),
  -- 'aquecimento' = passos em ordem até o casal ficar nu (todos entram, por `position`); 'ato' = sorteados.
  phase text not null check (phase in ('aquecimento', 'ato')),
  -- Grupo do ato, que dá a ordem na sessão: oral → posicao → anal. Passos de aquecimento: 'aquecimento'.
  category text not null default 'posicao' check (category in ('aquecimento', 'oral', 'posicao', 'anal')),
  -- Descrição nossa (pt-BR), também usada no prompt das falas.
  description text not null default '' check (length(description) <= 2000),
  -- Móveis compatíveis (lib/guided/options.ts: cama, sofa, cadeira, mesa, chao, chuveiro). Vazio = qualquer lugar.
  furniture text[] not null default '{}',
  -- Restrições que o casal pode excluir (oral_nela, oral_nele, 69, anal, em_pe, de_quatro, ela_por_cima).
  tags text[] not null default '{}',
  -- Brinquedos que combinam com o ato (fala de brinquedo opcional).
  toys text[] not null default '{}',
  -- Brinquedo sem o qual o ato não entra (null = nenhum).
  required_toy text,
  min_seconds int not null default 180 check (min_seconds >= 20),
  max_seconds int not null default 300 check (max_seconds <= 1800),
  -- Ilustração (guided-media/atos/...) e a descrição da pose em inglês, NÃO explícita (editável).
  image_path text,
  image_prompt text not null default '' check (length(image_prompt) <= 1500),
  -- Vínculo opcional com o catálogo de atos dos contos (lib/ai/acts.ts).
  story_act_id text,
  published boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (min_seconds <= max_seconds)
);

create index guided_acts_phase_position_idx on public.guided_acts (phase, position);
create index guided_acts_image_path_idx on public.guided_acts (image_path) where image_path is not null;

create trigger guided_acts_updated_at before update on public.guided_acts
  for each row execute function public.set_updated_at();

create table public.guided_lines (
  id uuid primary key default gen_random_uuid(),
  -- null = banco geral (intro, transição, final, brinquedo); preenchido = fala do ato (instrução, incentivo).
  act_id uuid references public.guided_acts (id) on delete cascade,
  kind text not null check (kind in ('intro', 'instrucao', 'incentivo', 'brinquedo', 'transicao', 'final')),
  level smallint not null check (level in (1, 2)),
  toy text,
  -- Fala com marcas do xAI ([breath], [sigh], [moan], [pause]); o embrulho <soft> é posto na narração.
  text text not null check (length(btrim(text)) between 1 and 800),
  audio_path text,
  audio_seconds numeric(6, 2),
  -- Voz e velocidade com que o áudio foi gerado (para o admin ver se ficou desatualizado).
  voice text,
  published boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind in ('instrucao', 'incentivo')) = (act_id is not null)),
  check ((kind = 'brinquedo') = (toy is not null))
);

create index guided_lines_act_level_kind_idx on public.guided_lines (act_id, level, kind);
create index guided_lines_pool_idx on public.guided_lines (kind, level) where act_id is null;
create index guided_lines_audio_path_idx on public.guided_lines (audio_path) where audio_path is not null;

create trigger guided_lines_updated_at before update on public.guided_lines
  for each row execute function public.set_updated_at();

-- Texto mudou e o áudio não foi trocado junto: o áudio antigo não vale mais (o app apaga o arquivo).
create function public.guided_lines_clear_stale_audio()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.text is distinct from old.text and new.audio_path is not distinct from old.audio_path then
    new.audio_path := null;
    new.audio_seconds := null;
    new.voice := null;
  end if;
  return new;
end;
$$;

create trigger guided_lines_clear_stale_audio before update of text on public.guided_lines
  for each row execute function public.guided_lines_clear_stale_audio();

create table public.guided_music (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 80),
  prompt text not null check (length(btrim(prompt)) between 1 and 4000),
  model text not null default 'sonilo-v1-1-music',
  seconds int not null default 90 check (seconds between 10 and 600),
  -- Fila da Venice enquanto gera; limpa quando o arquivo chega.
  queue_id text,
  audio_path text,
  published boolean not null default false,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index guided_music_position_idx on public.guided_music (position);

create trigger guided_music_updated_at before update on public.guided_music
  for each row execute function public.set_updated_at();

-- Métrica: cada sessão iniciada (as escolhas e a duração planejada). Só a dona lê as suas; admin lê todas.
create table public.guided_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  options jsonb not null default '{}'::jsonb,
  planned_seconds int not null default 0 check (planned_seconds >= 0),
  -- true = sessão só com a introdução (conta sem Premium).
  locked boolean not null default false,
  created_at timestamptz not null default now()
);

create index guided_sessions_user_created_idx on public.guided_sessions (user_id, created_at desc);

-------------------------------------------------------------------------------
-- Funções de acesso
-------------------------------------------------------------------------------
create function public.can_use_guided()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_adult() and (public.has_premium() or public.is_admin());
$$;

comment on function public.can_use_guided() is
  'Prazer Guiado completo (atos, imagens, músicas): adulta com Premium (assinatura ou concessão) ou admin.';

revoke execute on function public.can_use_guided() from public, anon;
grant execute on function public.can_use_guided() to authenticated, service_role;

-- Dos caminhos dados (chaves dentro de guided-media/), os que a pessoa logada pode ler:
--   admin: qualquer arquivo referenciado por ato, fala ou música (publicados ou não, para revisar);
--   Premium adulta: os de atos, falas e músicas PUBLICADOS;
--   adulta sem Premium: só o áudio das falas de introdução publicadas;
--   o resto: nada. Caminho que nenhuma linha referencia nunca sai.
create function public.readable_guided_media(p_paths text[])
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean := public.is_admin();
  v_full boolean := public.can_use_guided();
begin
  if not v_admin and not public.is_adult() then
    return;
  end if;
  return query
    select distinct p
    from unnest(p_paths) p
    where p is not null
      and (
        exists (
          select 1 from public.guided_lines l
          where l.audio_path = p and (v_admin or (l.published and (l.kind = 'intro' or v_full)))
        )
        or ((v_admin or v_full) and exists (
          select 1 from public.guided_acts a where a.image_path = p and (v_admin or a.published)
        ))
        or ((v_admin or v_full) and exists (
          select 1 from public.guided_music m where m.audio_path = p and (v_admin or m.published)
        ))
      );
end;
$$;

comment on function public.readable_guided_media(text[]) is
  'Arquivos de guided-media/ que a pessoa logada pode ler: admin tudo que é referenciado; Premium o publicado; adulta grátis só o áudio das introduções publicadas.';

revoke execute on function public.readable_guided_media(text[]) from public, anon;
grant execute on function public.readable_guided_media(text[]) to authenticated;

-------------------------------------------------------------------------------
-- RLS
-------------------------------------------------------------------------------
alter table public.guided_narrators enable row level security;
alter table public.guided_acts enable row level security;
alter table public.guided_lines enable row level security;
alter table public.guided_music enable row level security;
alter table public.guided_sessions enable row level security;

create policy "guided_narrators: read published" on public.guided_narrators
  for select to authenticated
  using ((published and (select public.is_adult())) or (select public.is_admin()));
create policy "guided_narrators: admin write" on public.guided_narrators
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Catálogo (nome, descrição, móveis) visível para adultas; a ilustração só sai por URL assinada (readable_guided_media).
create policy "guided_acts: read published" on public.guided_acts
  for select to authenticated
  using ((published and (select public.is_adult())) or (select public.is_admin()));
create policy "guided_acts: admin write" on public.guided_acts
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Falas: adulta lê as introduções publicadas; as demais só com o Prazer Guiado completo (Premium).
create policy "guided_lines: read" on public.guided_lines
  for select to authenticated
  using (
    (select public.is_admin())
    or (published and (select public.is_adult()) and (kind = 'intro' or (select public.can_use_guided())))
  );
create policy "guided_lines: admin write" on public.guided_lines
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Músicas: o título aparece para adultas (cartão de escolha); o áudio só com Premium (readable_guided_media).
create policy "guided_music: read published" on public.guided_music
  for select to authenticated
  using ((published and (select public.is_adult())) or (select public.is_admin()));
create policy "guided_music: admin write" on public.guided_music
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "guided_sessions: read own" on public.guided_sessions
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "guided_sessions: insert own" on public.guided_sessions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_adult()));

-- Visitantes sem login não enxergam nada do Prazer Guiado.
revoke all on public.guided_narrators, public.guided_acts, public.guided_lines, public.guided_music, public.guided_sessions from anon;

-------------------------------------------------------------------------------
-- Seed: narradora e catálogo (UUIDs fixos: o copy-content de produção casa as linhas pelo id)
-------------------------------------------------------------------------------
insert into public.guided_narrators (id, name, description, visual, voice, tts_model, speed, published, is_default, sort_order) values
  ('6d000000-0000-4000-8000-000000000001', 'Lara',
   'Lara gosta de olhar. Com a voz baixa e sem pressa, ela conduz vocês dois passo a passo, do primeiro beijo até o fim.',
   'adult woman around 30 years old, long wavy blonde hair, light eyes, elegant and sensual, soft confident smile, wearing an elegant black satin blouse with a delicate gold necklace',
   'ara', 'tts-xai-v1', 0.90, true, true, 0);

-- Aquecimento: passos em ordem, até o casal ficar nu.
insert into public.guided_acts (id, slug, name, phase, category, description, furniture, tags, toys, min_seconds, max_seconds, image_prompt, position) values
  ('6d000000-0000-4000-8000-000000000101', 'beijo-lento', 'Beijo lento', 'aquecimento', 'aquecimento',
   'De frente, bem perto, vestidos. Os dois se beijam devagar, sem pressa, as mãos no rosto e na nuca, a respiração se misturando. Nada de pular etapas: só o beijo, cada vez mais fundo.',
   '{}', '{}', '{}', 45, 90,
   'woman and man standing face to face, fully clothed, kissing slowly, her hands on his face, his hand on the back of her neck', 10),
  ('6d000000-0000-4000-8000-000000000102', 'tirar-a-parte-de-cima', 'Tirar a parte de cima', 'aquecimento', 'aquecimento',
   'Um tira a blusa do outro, peça por peça, olhando nos olhos. Depois de cada peça, um beijo na pele que apareceu: ombro, clavícula, peito.',
   '{}', '{}', '{}', 45, 90,
   'woman and man standing close, he lifts her top over her head while she unbuttons his shirt, both bare-shouldered, wearing trousers',
   20),
  ('6d000000-0000-4000-8000-000000000103', 'pescoco-e-orelha', 'Pescoço e orelha', 'aquecimento', 'aquecimento',
   'Ele por trás dela, beijando o pescoço e mordiscando a orelha devagar; depois ela faz o mesmo nele. Sussurros, respiração quente, arrepio.',
   '{}', '{}', '{}', 45, 90,
   'man standing behind the woman, hugging her waist and kissing her neck, her head tilted to the side, eyes closed, both topless from the back view, wearing trousers',
   30),
  ('6d000000-0000-4000-8000-000000000104', 'maos-pelo-corpo', 'Mãos pelo corpo', 'aquecimento', 'aquecimento',
   'As mãos passeiam: costas, cintura, quadril, coxas por cima da roupa que ainda resta. Cada um guia a mão do outro até onde quer ser tocado.',
   '{}', '{}', '{}', 45, 90,
   'woman and man embracing, his hands sliding down her back to her hips, her hands on his chest, wearing only trousers and skirt',
   40),
  ('6d000000-0000-4000-8000-000000000105', 'tirar-o-resto', 'Tirar o resto', 'aquecimento', 'aquecimento',
   'Agora tudo sai: calça, saia, roupa íntima. Devagar, um ajudando o outro, até ficarem nus, de frente, se olhando por inteiro.',
   '{}', '{}', '{}', 45, 90,
   'woman and man standing face to face, undressed, holding hands and looking at each other, clothes on the floor around their feet',
   50),
  ('6d000000-0000-4000-8000-000000000106', 'toques-intimos', 'Toques íntimos', 'aquecimento', 'aquecimento',
   'Nus e colados, os dois se tocam nos lugares mais sensíveis, com a mão, devagar, descobrindo o ritmo que o outro gosta. Sem pressa de chegar a lugar nenhum.',
   '{}', '{}', '{}', 45, 90,
   'woman and man lying side by side on a bed, bodies close, caressing each other, her leg over his hip, foreheads touching',
   60);

-- Atos: sorteados entre os elegíveis (móvel, restrições, brinquedo), na ordem oral → posições → anal.
insert into public.guided_acts (id, slug, name, phase, category, description, furniture, tags, toys, image_prompt, story_act_id, position) values
  ('6d000000-0000-4000-8000-000000000201', 'oral-nela-na-cama', 'Oral nela na cama', 'ato', 'oral',
   'Ela deitada de costas, travesseiro sob a cabeça, pernas abertas. Ele desce beijando a barriga e as coxas até chegar entre elas e a leva ao prazer com a boca, no ritmo que ela pedir. Ela guia com as mãos no cabelo dele.',
   '{cama}', '{oral_nela}', '{vibrador,sugador}',
   'woman lying on her back on a bed with her knees bent and apart, man lying on his stomach between her legs with his head between her thighs, her hands in his hair',
   'oral_ela', 110),
  ('6d000000-0000-4000-8000-000000000202', 'oral-nela-na-cadeira', 'Oral nela na cadeira', 'ato', 'oral',
   'Ela sentada na beira da cadeira, recostada, uma perna apoiada no ombro dele ou no braço da cadeira. Ele ajoelhado na frente dela, com a cabeça entre os joelhos dela, a boca no centro do prazer dela. Ela assiste de cima e comanda.',
   '{cadeira}', '{oral_nela}', '{vibrador,sugador}',
   'woman seated on a chair leaning back, man kneeling in front of her with his head between her knees, one of her legs resting on his shoulder',
   'oral_ela', 120),
  ('6d000000-0000-4000-8000-000000000203', 'oral-nele', 'Oral nele', 'ato', 'oral',
   'Ele sentado na beira da cama ou do sofá, recostado. Ela de joelhos entre as pernas dele, com as mãos nas coxas dele, e o leva ao prazer com a boca e a mão, olhando para cima. Ele só sente e diz o que está gostando.',
   '{cama,sofa,cadeira}', '{oral_nele}', '{anel_peniano}',
   'man sitting on the edge of a bed leaning back on his hands, woman kneeling on the floor between his knees with her head at his lap, her hands on his thighs',
   'oral_ele', 130),
  ('6d000000-0000-4000-8000-000000000204', 'sessenta-e-nove', '69', 'ato', 'oral',
   'Deitados de lado ou um por cima do outro, em sentidos opostos, cada um com a boca no prazer do outro ao mesmo tempo. Vale ir devagar e alternar: um se entrega, depois o outro.',
   '{cama}', '{69,oral_nela,oral_nele}', '{}',
   'woman and man lying on their sides on a bed in opposite directions, head to hips, each with the head between the other''s thighs',
   'oral_69', 140),
  ('6d000000-0000-4000-8000-000000000205', 'papai-e-mamae', 'Papai e mamãe', 'ato', 'posicao',
   'Ela de costas, pernas abertas e dobradas; ele por cima, apoiado nos braços, entrando devagar. Rostos perto, beijos, olhares. O ritmo começa lento e vai crescendo.',
   '{cama,sofa,chao}', '{}', '{vibrador_casal,anel_peniano}',
   'woman lying on her back on a bed with her legs wrapped around the man''s waist, man on top supporting himself on his arms, faces close together',
   'missionario', 210),
  ('6d000000-0000-4000-8000-000000000206', 'pernas-nos-ombros', 'Pernas nos ombros', 'ato', 'posicao',
   'Ela de costas na beira da cama, as pernas apoiadas nos ombros dele; ele de joelhos ou em pé, segurando as coxas dela. Ângulo fundo, movimentos lentos e firmes.',
   '{cama}', '{}', '{anel_peniano}',
   'woman lying on her back at the edge of a bed with her legs resting on the man''s shoulders, man kneeling upright holding her thighs',
   'pernas_nos_ombros', 220),
  ('6d000000-0000-4000-8000-000000000207', 'cavalgada', 'Cavalgada', 'ato', 'posicao',
   'Ele deitado de costas; ela por cima, de frente, sentada sobre ele, controlando a profundidade e o ritmo. As mãos dele na cintura dela; as dela no peito dele.',
   '{cama,sofa}', '{ela_por_cima}', '{vibrador,vibrador_casal}',
   'man lying on his back on a bed, woman sitting astride his hips facing him, upright, her hands on his chest, his hands on her waist',
   'mulher_por_cima', 230),
  ('6d000000-0000-4000-8000-000000000208', 'cavalgada-invertida', 'Cavalgada invertida', 'ato', 'posicao',
   'Ele deitado de costas; ela por cima, de costas para ele, apoiada nas coxas dele. Ele vê as costas e o quadril dela se movendo; ela comanda tudo.',
   '{cama,sofa}', '{ela_por_cima}', '{vibrador}',
   'man lying on his back on a bed, woman sitting astride his hips facing away from him toward his feet, her hands resting on his knees',
   'cavalgando_de_costas', 240),
  ('6d000000-0000-4000-8000-000000000209', 'de-quatro', 'De quatro', 'ato', 'posicao',
   'Ela de quatro, apoiada nas mãos ou nos cotovelos; ele de joelhos atrás dela, segurando o quadril. Começa devagar e ganha força só se ela pedir.',
   '{cama,sofa,chao}', '{de_quatro}', '{vibrador}',
   'woman on her hands and knees on a bed, man kneeling upright behind her holding her hips',
   'de_quatro', 250),
  ('6d000000-0000-4000-8000-000000000210', 'conchinha', 'Conchinha', 'ato', 'posicao',
   'Os dois deitados de lado, ele atrás dela, colados como conchinhas. Ele entra devagar por trás, abraçando; ela empurra o quadril contra ele. Íntimo, lento, com beijos no pescoço.',
   '{cama}', '{}', '{vibrador,sugador,vibrador_casal}',
   'woman and man lying on their sides on a bed, spooning, man behind her with his arm around her waist, kissing her shoulder',
   'de_lado', 260),
  ('6d000000-0000-4000-8000-000000000211', 'em-pe-por-tras', 'Em pé por trás', 'ato', 'posicao',
   'Ela em pé, de costas para ele, com as mãos apoiadas na parede; ele atrás, segurando a cintura dela. Os corpos colados, a boca dele no ombro dela.',
   '{}', '{em_pe}', '{vibrador}',
   'woman standing facing a wall with her palms against it, man standing close behind her holding her waist, his face near her shoulder',
   'em_pe', 270),
  ('6d000000-0000-4000-8000-000000000212', 'sentada-no-colo', 'Sentada no colo', 'ato', 'posicao',
   'Ele sentado na cadeira ou no sofá; ela no colo dele, de frente, com as pernas de cada lado. Abraçados, ela sobe e desce devagar, os rostos juntos.',
   '{cadeira,sofa}', '{ela_por_cima}', '{vibrador_casal}',
   'man sitting on a chair, woman sitting on his lap facing him with her legs on either side of the chair, arms around each other''s necks',
   'sentada_no_colo', 280),
  ('6d000000-0000-4000-8000-000000000213', 'lotus', 'Lótus', 'ato', 'posicao',
   'Ele sentado de pernas cruzadas; ela no colo dele, de frente, envolvendo-o com as pernas. Pouco movimento e muito contato: balançar junto, respirar junto, olhar nos olhos.',
   '{cama,chao}', '{}', '{vibrador_casal}',
   'man sitting cross-legged on a bed, woman sitting in his lap facing him with her legs wrapped around his back, foreheads touching',
   'lotus', 290),
  ('6d000000-0000-4000-8000-000000000214', 'beira-da-cama', 'Beira da cama', 'ato', 'posicao',
   'Ela deitada de costas atravessada na cama, o quadril bem na beirada; ele em pé no chão, entre as pernas dela, segurando as coxas. Ele vê tudo; ela se entrega.',
   '{cama}', '{}', '{vibrador}',
   'woman lying on her back across a bed with her hips at the edge, man standing on the floor between her legs holding her thighs',
   'beira_da_cama', 300),
  ('6d000000-0000-4000-8000-000000000215', 'de-brucos', 'De bruços', 'ato', 'posicao',
   'Ela deitada de bruços, um travesseiro sob o quadril; ele por cima, por trás, o peito nas costas dela. Movimentos curtos, peso gostoso, a boca dele na orelha dela.',
   '{cama}', '{}', '{vibrador}',
   'woman lying face down on a bed with a pillow under her hips, man lying on top of her from behind, his chest against her back, his face near her ear',
   'de_brucos', 310),
  ('6d000000-0000-4000-8000-000000000216', 'sobre-a-mesa', 'Sobre a mesa', 'ato', 'posicao',
   'Ela sentada na beira da mesa, inclinada para trás nas mãos, pernas em volta dele; ele em pé entre as pernas dela. O improviso fora da cama faz parte.',
   '{mesa}', '{}', '{}',
   'woman sitting on the edge of a table leaning back on her hands with her legs around the man''s waist, man standing between her legs',
   'sobre_a_mesa', 320),
  ('6d000000-0000-4000-8000-000000000217', 'no-chuveiro', 'No chuveiro', 'ato', 'posicao',
   'Debaixo da água quente, ela de costas para ele, apoiada na parede do box; ele atrás, colado. Pé firme no chão (tapete antiderrapante ajuda), mãos ensaboadas pelo corpo.',
   '{chuveiro}', '{em_pe}', '{}',
   'woman and man standing in a shower under running water, she faces the tiled wall with her palms on it, he stands close behind her holding her waist',
   'no_chuveiro', 330),
  ('6d000000-0000-4000-8000-000000000218', 'anal-de-conchinha', 'Anal de conchinha', 'ato', 'anal',
   'Deitados de lado, ele atrás dela. Com muito lubrificante, muita calma e ela no controle: ele só avança quando ela pede, e para quando ela quiser. Carinho e conversa o tempo todo.',
   '{cama}', '{anal}', '{vibrador,sugador}',
   'woman and man lying on their sides on a bed, spooning closely, man behind her with his hand on her hip, she reaches back to hold his hand',
   null, 410);

-- Músicas iniciais (rascunho, sem áudio): o admin gera e publica. `prompt` = o estilo; o prompt final (com o prefixo
-- "Instrumental only…") é montado na hora de gerar (lib/guided/music.ts).
insert into public.guided_music (id, title, prompt, position) values
  ('6d000000-0000-4000-8000-000000000301', 'Soul lento', 'Slow sensual soul instrumental: warm Rhodes electric piano, soft bass, gentle brushed drums, a mellow guitar.', 10),
  ('6d000000-0000-4000-8000-000000000302', 'R&B instrumental', 'Smooth late-night R&B instrumental: deep soft bass, warm pads, light finger snaps, silky synth chords.', 20),
  ('6d000000-0000-4000-8000-000000000303', 'Lounge', 'Elegant lounge instrumental: soft downtempo groove, warm upright bass, muted guitar, velvet pads, candlelit hotel bar mood.', 30),
  ('6d000000-0000-4000-8000-000000000304', 'Jazz suave', 'Soft late-night jazz instrumental: brushed drums, upright bass, gentle piano trio, a breathy tenor saxophone far in the background.', 40),
  ('6d000000-0000-4000-8000-000000000305', 'Ambient relax', 'Calm ambient instrumental: slow evolving warm pads, soft piano notes with long reverb, deep and intimate, no beat.', 50);
