-- Músicas iniciais do Prazer Guiado (rascunho, sem áudio): o admin gera e publica.
-- Ficaram de fora da migration 20261225 em produção, que já tinha sido aplicada; entram aqui.
-- `prompt` = o estilo; o prompt final (com o prefixo "Instrumental only…") é montado na hora de gerar (lib/guided/music.ts).
insert into public.guided_music (id, title, prompt, position) values
  ('6d000000-0000-4000-8000-000000000301', 'Soul lento', 'Slow sensual soul instrumental: warm Rhodes electric piano, soft bass, gentle brushed drums, a mellow guitar.', 10),
  ('6d000000-0000-4000-8000-000000000302', 'R&B instrumental', 'Smooth late-night R&B instrumental: deep soft bass, warm pads, light finger snaps, silky synth chords.', 20),
  ('6d000000-0000-4000-8000-000000000303', 'Lounge', 'Elegant lounge instrumental: soft downtempo groove, warm upright bass, muted guitar, velvet pads, candlelit hotel bar mood.', 30),
  ('6d000000-0000-4000-8000-000000000304', 'Jazz suave', 'Soft late-night jazz instrumental: brushed drums, upright bass, gentle piano trio, a breathy tenor saxophone far in the background.', 40),
  ('6d000000-0000-4000-8000-000000000305', 'Ambient relax', 'Calm ambient instrumental: slow evolving warm pads, soft piano notes with long reverb, deep and intimate, no beat.', 50)
on conflict (id) do nothing;
