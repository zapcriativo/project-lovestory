-- Estender temporada: novo passo que reescreve o roteiro (reabre o final e cria os capítulos novos).
alter type public.generation_step_kind add value if not exists 'outline';
