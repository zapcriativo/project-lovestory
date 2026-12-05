-- Publicar uma história publica as personagens dela (dez/2026).
--
-- Regra de produto: quando uma história passa a `published` (insert já publicado, ou update de draft -> published),
-- todas as personagens ligadas a ela (story_characters) que estão em rascunho passam a `published`. Se a ligada é
-- um casal, os membros (character_members) em rascunho também. Despublicar a história NÃO volta ninguém para
-- rascunho; personagem já publicada continua como está.
-- Vale para qualquer caminho (formulário, agendamento, geração com IA, SQL), por isso é trigger, não código de app.

create function public.publish_story_characters()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    update public.characters c
       set status = 'published'
     where c.status <> 'published'
       and (
         c.id in (select sc.character_id from public.story_characters sc where sc.story_id = new.id)
         or c.id in (
           select cm.member_id
           from public.story_characters sc
           join public.character_members cm on cm.couple_id = sc.character_id
           where sc.story_id = new.id
         )
       );
  end if;
  return null;
end;
$$;

comment on function public.publish_story_characters() is
  'Trigger de stories: ao publicar a história, publica as personagens ligadas (e membros de casais) que estão em rascunho. Despublicar não reverte.';

revoke execute on function public.publish_story_characters() from public, anon, authenticated;

create trigger stories_publish_characters
  after insert or update of status on public.stories
  for each row
  execute function public.publish_story_characters();

-- O elenco costuma ser gravado DEPOIS do status da história (saveStory, geração com IA): ligar uma personagem a uma
-- história que já está publicada também a publica.
create function public.publish_linked_character()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.stories s where s.id = new.story_id and s.status = 'published') then
    update public.characters c
       set status = 'published'
     where c.status <> 'published'
       and (c.id = new.character_id or c.id in (select cm.member_id from public.character_members cm where cm.couple_id = new.character_id));
  end if;
  return null;
end;
$$;

comment on function public.publish_linked_character() is
  'Trigger de story_characters: personagem ligada a história já publicada (e membros de casal) vira published.';

revoke execute on function public.publish_linked_character() from public, anon, authenticated;

create trigger story_characters_publish_character
  after insert on public.story_characters
  for each row
  execute function public.publish_linked_character();
