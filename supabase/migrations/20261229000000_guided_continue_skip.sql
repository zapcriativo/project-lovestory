-- Prazer Guiado, melhorias de dez/2026 (depois do 1º teste da pessoa usuária):
--   * dois tipos novos de fala do BANCO GERAL (sem ato): `continuar` (preenchimento curto que a narradora solta entre as
--     falas do ato) e `pular` (o que ela diz quando a pessoa aperta "Vamos para o próximo");
--   * falas com marca de música ([playmusic]/[pausemusic]) são narradas em PARTES: `audio_parts` guarda uma entrada por
--     parte `{ path, seconds, music, text }` (path nulo = parte final só com a ação de música); `audio_path` continua sendo
--     o áudio da primeira parte falada e `audio_seconds` a soma, para a escuta no admin. Sem marca, `audio_parts` é nulo;
--   * `delivery` ('auto' | 'soft' | 'plain'): como o TTS xAI entrega a fala (auto decide pelo tipo);
--   * `style_version`: versão do estilo do texto (1 = gerado antes desta migration, 2 = estilo de conversa natural) para o
--     admin saber o que regerar. Nada é migrado sozinho.
-- Acesso (inalterado, vale também para os tipos novos): só `intro` é lida por conta grátis; `continuar` e `pular` exigem
-- can_use_guided() na política de guided_lines e em readable_guided_media, que agora também reconhece os arquivos das PARTES.

-- Tipos de fala. O check de `kind` é anônimo na migration original: acha pelo conteúdo e recria nomeado.
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.guided_lines'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%''transicao''%'
      and pg_get_constraintdef(oid) not like '%act_id%'
  loop
    execute format('alter table public.guided_lines drop constraint %I', c.conname);
  end loop;
end;
$$;

alter table public.guided_lines
  add constraint guided_lines_kind_check
  check (kind in ('intro', 'instrucao', 'incentivo', 'brinquedo', 'transicao', 'final', 'continuar', 'pular'));

-- O check `(kind in ('instrucao','incentivo')) = (act_id is not null)` da migration original já faz de `continuar` e
-- `pular` falas do banco geral (act_id nulo) e continua valendo sem mudança.

alter table public.guided_lines
  add column audio_parts jsonb check (audio_parts is null or jsonb_typeof(audio_parts) = 'array'),
  add column delivery text not null default 'auto' check (delivery in ('auto', 'soft', 'plain')),
  add column style_version smallint not null default 1 check (style_version >= 1);

comment on column public.guided_lines.audio_parts is
  'Fala dividida por [playmusic]/[pausemusic]: [{path, seconds, music: play|pause|null, text}] em ordem; path nulo = parte final só com a ação. Nulo = um arquivo só (audio_path).';
comment on column public.guided_lines.delivery is
  'Entrega no TTS xAI: auto (pelo tipo da fala), soft (<soft>) ou plain (sem embrulho).';
comment on column public.guided_lines.style_version is
  'Estilo do texto: 1 = anterior a dez/2026 (soava robótico), 2 = conversa natural com a narradora presente.';

-- Achar a fala dona de um arquivo de parte (readable_guided_media).
create index guided_lines_audio_parts_idx on public.guided_lines using gin (audio_parts jsonb_path_ops)
  where audio_parts is not null;

-- Texto mudou e o áudio não foi trocado junto: o áudio antigo (e as partes) não valem mais (o app apaga os arquivos).
create or replace function public.guided_lines_clear_stale_audio()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.text is distinct from old.text and new.audio_path is not distinct from old.audio_path then
    new.audio_path := null;
    new.audio_seconds := null;
    new.audio_parts := null;
    new.voice := null;
  end if;
  return new;
end;
$$;

-- Mesmas regras de antes (admin: tudo que é referenciado; Premium: o publicado; adulta grátis: só o áudio das introduções
-- publicadas), agora também para os arquivos das PARTES de uma fala.
create or replace function public.readable_guided_media(p_paths text[])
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
          where (
              l.audio_path = p
              or (l.audio_parts is not null and l.audio_parts @> jsonb_build_array(jsonb_build_object('path', p)))
            )
            and (v_admin or (l.published and (l.kind = 'intro' or v_full)))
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
  'Arquivos de guided-media/ que a pessoa logada pode ler: admin tudo que é referenciado; Premium o publicado; adulta grátis só o áudio das introduções publicadas (inclusive as partes de uma fala).';

revoke execute on function public.readable_guided_media(text[]) from public, anon;
grant execute on function public.readable_guided_media(text[]) to authenticated;
