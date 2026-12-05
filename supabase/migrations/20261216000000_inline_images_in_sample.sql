-- Imagens no meio do texto (modo leitura), dez/2026.
--
-- Decisão de produto: no modo leitura, as imagens do modo ouvir aparecem junto do parágrafo que ilustram.
--   * imagens COMUNS (a de cena `image` e as `listen_image` não íntimas): qualquer conta logada que vê aquele
--     parágrafo — inclusive na AMOSTRA grátis, mas só as que caem dentro dela;
--   * imagens ÍNTIMAS (`intimate_image` e `listen_image` com intimate = true), áudio e o resto: só com acesso
--     completo, como sempre. Para quem não tem, o leitor mostra um cadeado no lugar, SEM receber o arquivo.
--
-- O banco continua sendo a fonte da verdade:
--   1) story_text_paragraph_count / story_asset_paragraphs: a numeração de parágrafos (espelho de storyParagraphs e
--      assetPositions em lib/story-text.ts: blocos separados por linha em branco, sem marcadores {{asset:...}} e sem
--      separadores de cena `---`/`***`).
--   2) story_images_layout (interna, sem grant): cada imagem da história com o parágrafo que ilustra, se é íntima e se
--      cai dentro da amostra (parágrafo < parágrafos da coluna gerada story_contents.sample).
--   3) can_read_story_media (mesma assinatura): acesso completo lê tudo, como antes; acesso de AMOSTRA lê só o arquivo
--      de imagem comum dentro da amostra. Vale para a policy do storage e para a assinatura de URLs.
--   4) readable_story_media(text[]): o mesmo filtro para vários arquivos de uma vez (o servidor assina só o que volta).
--   5) story_inline_images(story): o que o leitor recebe — completo: todas as imagens com o arquivo; amostra: só as que
--      caem dentro dela, com o arquivo só nas comuns (íntima vem com path nulo e locked = true).

-------------------------------------------------------------------------------
-- 1. Numeração de parágrafos (funções puras)
-------------------------------------------------------------------------------

-- Quantos parágrafos de texto há (títulos "##" contam; marcadores e separadores de cena não).
create function public.story_text_paragraph_count(p_body text)
returns int
language sql
immutable
parallel safe
set search_path = ''
as $$
  select count(*)::int
  from unnest(public.story_text_chunks(p_body)) as c
  where c !~ '^(-{3,}|\*\*\*)$';
$$;

comment on function public.story_text_paragraph_count(text) is
  'Parágrafos de texto (espelho de storyParagraphs(body).length em lib/story-text.ts).';

-- Cada marcador {{asset:id}} do texto com o índice do parágrafo logo antes dele (-1 = antes do 1º parágrafo).
-- Espelho de assetPositions (lib/story-text.ts).
create function public.story_asset_paragraphs(p_body text)
returns table (asset_id uuid, after_paragraph int)
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_chunk text;
  v_seen int := -1;
  v_match text[];
begin
  for v_chunk in
    select regexp_replace(raw, '^\s+|\s+$', '', 'g')
    from unnest(regexp_split_to_array(replace(coalesce(p_body, ''), E'\r\n', E'\n'), E'\\n\\s*\\n')) with ordinality as u(raw, i)
    order by i
  loop
    continue when v_chunk = '';
    v_match := regexp_match(v_chunk, '^\{\{asset:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\}\}$');
    if v_match is not null then
      asset_id := lower(v_match[1])::uuid;
      after_paragraph := v_seen;
      return next;
      continue;
    end if;
    continue when v_chunk ~ '^(-{3,}|\*\*\*)$';
    v_seen := v_seen + 1;
  end loop;
end;
$$;

comment on function public.story_asset_paragraphs(text) is
  'Marcadores {{asset:id}} do texto e o parágrafo antes de cada um (espelho de assetPositions em lib/story-text.ts).';

-------------------------------------------------------------------------------
-- 2. Imagens da história com o parágrafo que ilustram (interna)
-------------------------------------------------------------------------------
-- paragraph: numeração de storyParagraphs, limitada ao texto (marcador antes do 1º parágrafo = 0).
-- source: 'text' (marcador no texto: image / intimate_image) ou 'listen' (listen_image do listen_plan).
-- in_sample: o parágrafo está dentro da amostra grátis (story_contents.sample).
create function public.story_images_layout(p_story uuid)
returns table (asset_id uuid, source text, paragraph int, intimate boolean, path text, in_sample boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select sc.body, sc.listen_plan,
      public.story_text_paragraph_count(sc.body) as total,
      public.story_text_paragraph_count(sc.sample) as sample_n
    from public.story_contents sc
    where sc.story_id = p_story
  ),
  in_text as (
    select a.id as asset_id, 'text'::text as source,
      greatest(0, least(c.total - 1, m.after_paragraph)) as paragraph,
      a.kind = 'intimate_image' as intimate, a.path
    from c
    cross join lateral public.story_asset_paragraphs(c.body) m
    join public.story_assets a on a.id = m.asset_id and a.story_id = p_story and a.kind in ('image', 'intimate_image')
  ),
  listen as (
    select a.id as asset_id, 'listen'::text as source,
      greatest(0, least(c.total - 1, (e->>'paragraph')::numeric::int)) as paragraph,
      coalesce(e->>'intimate', 'false') = 'true' as intimate, a.path
    from c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.listen_plan->'images') = 'array' then c.listen_plan->'images' else '[]'::jsonb end
    ) e
    join public.story_assets a
      on a.story_id = p_story and a.kind = 'listen_image'
     and (e->>'assetId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and a.id = (e->>'assetId')::uuid
    where jsonb_typeof(e->'paragraph') = 'number'
  )
  select x.asset_id, x.source, x.paragraph, x.intimate, x.path, x.paragraph < c.sample_n as in_sample
  from (select * from in_text union all select * from listen) x
  cross join c
  where c.total > 0;
$$;

comment on function public.story_images_layout(uuid) is
  'Interna (sem grant): imagens da história (texto e modo ouvir) com o parágrafo que ilustram, se são íntimas e se caem na amostra grátis.';

revoke execute on function public.story_images_layout(uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 3. Arquivo de story-media: quem pode ler
-------------------------------------------------------------------------------
-- Mesma assinatura e grants de 20261207000000_complete_stories.sql (a policy "story-media: read if full access"
-- usa esta função, então passa a valer a mesma regra).
create or replace function public.can_read_story_media(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(p_name, '/', 1);
  v_access text;
begin
  if v_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_access := public.story_access(v_folder::uuid);
  if v_access = 'full' then
    return true;
  end if;
  if v_access <> 'sample' then
    return false;
  end if;
  -- Amostra: só imagem comum (não íntima) cujo parágrafo está dentro da amostra. Áudio, íntimas e o resto: não.
  return exists (
    select 1 from public.story_images_layout(v_folder::uuid) l
    where l.path = p_name and not l.intimate and l.in_sample
  );
end;
$$;

comment on function public.can_read_story_media(text) is
  'Arquivo <story_id>/... do bucket story-media: acesso completo lê tudo; acesso de amostra lê só imagem comum (não íntima) dentro da amostra; o resto, nada.';

revoke execute on function public.can_read_story_media(text) from anon, public;
grant execute on function public.can_read_story_media(text) to authenticated;

-- Vários arquivos de uma vez (o servidor assina só os que voltam). Uma checagem de acesso por história.
create function public.readable_story_media(p_paths text[])
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folder text;
  v_access text;
begin
  for v_folder in
    select distinct split_part(p, '/', 1) from unnest(p_paths) p
    where split_part(p, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  loop
    v_access := public.story_access(v_folder::uuid);
    if v_access = 'full' then
      return query select distinct p from unnest(p_paths) p where split_part(p, '/', 1) = v_folder;
    elsif v_access = 'sample' then
      return query
        select distinct p from unnest(p_paths) p
        where split_part(p, '/', 1) = v_folder
          and exists (
            select 1 from public.story_images_layout(v_folder::uuid) l
            where l.path = p and not l.intimate and l.in_sample
          );
    end if;
  end loop;
end;
$$;

comment on function public.readable_story_media(text[]) is
  'Dos caminhos dados, os que a pessoa logada pode ler (mesma regra de can_read_story_media).';

revoke execute on function public.readable_story_media(text[]) from public, anon;
grant execute on function public.readable_story_media(text[]) to authenticated;

-------------------------------------------------------------------------------
-- 4. Imagens no meio do texto, para o leitor
-------------------------------------------------------------------------------
-- Completo: todas as imagens, com o arquivo (o servidor assina). Amostra: só as que caem dentro dela; o arquivo só
-- das comuns (íntima: path nulo e locked = true, para o leitor mostrar o cadeado). Sem acesso: nada.
create function public.story_inline_images(p_story uuid)
returns table (asset_id uuid, source text, paragraph int, intimate boolean, path text, locked boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_access text := public.story_access(p_story);
begin
  if v_access = 'full' then
    return query
      select l.asset_id, l.source, l.paragraph, l.intimate, l.path, false
      from public.story_images_layout(p_story) l
      order by l.paragraph, l.source desc, l.asset_id;
  elsif v_access = 'sample' then
    return query
      select l.asset_id, l.source, l.paragraph, l.intimate,
        case when l.intimate then null else l.path end,
        l.intimate
      from public.story_images_layout(p_story) l
      where l.in_sample
      order by l.paragraph, l.source desc, l.asset_id;
  end if;
end;
$$;

comment on function public.story_inline_images(uuid) is
  'Imagens no meio do texto para a pessoa logada: completo = todas com o arquivo; amostra = só dentro dela, íntimas sem arquivo (locked).';

revoke execute on function public.story_inline_images(uuid) from public, anon;
grant execute on function public.story_inline_images(uuid) to authenticated;
