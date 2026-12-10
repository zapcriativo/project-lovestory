-- Prazer Guiado: marca de silêncio `[pauseXs]` nas falas (X = segundos, de 1 a 60; ex.: `[pause8s]`, `[pause2.5s]`).
--
-- O silêncio é feito pelo player, sem áudio e sem custo de TTS: a fala é dividida na marca (cada lado é narrado em
-- separado, em `audio_parts`) e a parte seguinte só começa X segundos depois do fim da anterior. A duração é lida do
-- TEXTO ATUAL da fala na hora de montar a sessão (lib/guided/session.ts), então mudar só o número X NÃO pode descartar o
-- áudio já narrado. Antes, qualquer mudança no texto limpava audio_path/audio_seconds/audio_parts/voice.
--
-- Agora o gatilho compara a "chave de narração" do texto: cada `[pauseXs]` (com ou sem espaços, ponto ou vírgula, válida ou
-- não) vira `[pause*]`. Mudou só o X: mesma chave, o áudio fica. Pôs, tirou ou moveu uma marca (ou mudou qualquer outra
-- palavra): chave diferente, o áudio é descartado como sempre (a fala vira outros pedaços e precisa ser narrada de novo).
-- A mesma regra existe em lib/guided/tags.ts (`narrationKey`): mantenha as duas iguais.
-- Nada de dados é migrado: só a função e o gatilho (que já existe, `guided_lines_clear_stale_audio`).

create or replace function public.guided_narration_key(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(p_text, '\[\s*pause\s*[-+]?\d[0-9.,]*\s*s\s*\]', '[pause*]', 'gi');
$$;

comment on function public.guided_narration_key(text) is
  'Texto da fala no que importa para a narração: cada [pauseXs] vira [pause*] (mudar só o X não invalida o áudio).';

create or replace function public.guided_lines_clear_stale_audio()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.audio_path is not distinct from old.audio_path
     and public.guided_narration_key(new.text) is distinct from public.guided_narration_key(old.text) then
    new.audio_path := null;
    new.audio_seconds := null;
    new.audio_parts := null;
    new.voice := null;
  end if;
  return new;
end;
$$;
