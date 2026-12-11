-- Prazer Guiado: a entrega da voz padrão passa de 'auto' para 'soft' (voz suave). Só muda o padrão das falas NOVAS;
-- as que já existem (auto, soft ou plain) ficam como estão. 'auto' continua disponível no admin.
alter table public.guided_lines alter column delivery set default 'soft';
