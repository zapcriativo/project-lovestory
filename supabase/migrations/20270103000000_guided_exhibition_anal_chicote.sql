-- Prazer Guiado: categoria 'exibicao' (um se mostra, o outro olha), dois atos de exibição, dois atos de estímulo anal nele
-- (categoria 'anal') e os brinquedos "chicote / palmada" nos dois sentidos.
--
-- Ordem dos grupos na sessão: exibicao -> masturbacao -> oral -> posicao -> anal (lib/guided/session.ts, CATEGORY_ORDER).
-- Restrições novas (lib/guided/options.ts): `exibicao` (os dois atos de exibição) e `anal_ele`. Os atos anais nele levam as
-- DUAS marcas (`anal` e `anal_ele`): quem exclui "Anal" perde todos; quem só exclui "Anal nele" mantém o anal nela.
-- Chicote: o banco de falas de brinquedo é por id de brinquedo (guided_lines.toy, texto livre), então cada sentido é um
-- brinquedo (`chicote_ele_nela`, `chicote_ela_nele`); nada muda no schema, só os ids que o app aceita.
--
-- O check de categoria é reescrito com a lista nova. A regra phase = 'final' <=> category = 'final' vive em outro
-- constraint (guided_acts_final_phase_category_check, da migration 20270101000000) e não muda. RLS e
-- `readable_guided_media` valem para qualquer linha de `guided_acts`: nada muda nelas.
-- Os atos entram como RASCUNHO, sem imagem nem áudio (o admin gera falas, narração e imagem, vê o custo e publica).

alter table public.guided_acts drop constraint if exists guided_acts_category_check;
alter table public.guided_acts
  add constraint guided_acts_category_check check (category in ('aquecimento', 'exibicao', 'masturbacao', 'oral', 'posicao', 'anal', 'final'));

comment on column public.guided_acts.tags is
  'Restrições que o casal pode excluir (exibicao, masturbacao_mutua, oral_nela, oral_nele, 69, anal, anal_ele, em_pe, de_quatro, ela_por_cima, gozar_na_boca, gozar_nos_peitos).';
comment on column public.guided_acts.toys is
  'Brinquedos que combinam (vibrador, sugador, vibrador_casal, anel_peniano, chicote_ele_nela, chicote_ela_nele).';

-- position 70/80: depois do aquecimento (10-60) e antes da masturbação mútua (100). 420/430: depois do anal existente (410).
-- min/max: valores "de 45 min"; a sessão escala pela duração escolhida (ACT_TIME_SCALE).
insert into public.guided_acts (id, slug, name, phase, category, description, furniture, tags, toys, min_seconds, max_seconds, image_prompt, position) values
  ('6d000000-0000-4000-8000-000000000231', 'ela-se-exibe', 'Ela se exibe para ele', 'ato', 'exibicao',
   'Ele sentado na beira da cama ou do sofá, só olhando; ela de pé na frente dele, a poucos passos, se mostrando devagar, só para ele. Ela passa as mãos pelo corpo, tira o que ainda restar, vira de costas, se inclina, se deixa ver por inteiro. Ele olha e comenta, sem tocar nela, e a vontade vai crescendo. Nível 1: sensual e sugerido; ela tira a roupa devagar e se mostra, e ele pode se tocar por cima da roupa ou do que sobrou. Nível 2: explícito e cru; ela mostra a bunda e a buceta para ele de perto, abre as pernas, se toca para ele ver, enquanto ele se masturba olhando; pode nomear tudo sem rodeios.',
   '{cama,sofa,cadeira}', '{exibicao}', '{vibrador}', 150, 240,
   'woman standing with her back to the man who is sitting on the edge of a bed watching her, one hand sliding along her own waist, faces turned away or hidden',
   70),
  ('6d000000-0000-4000-8000-000000000232', 'ele-se-exibe', 'Ele se exibe para ela', 'ato', 'exibicao',
   'Ela sentada na beira da cama ou do sofá, só olhando; ele de pé na frente dela, se mostrando devagar, só para ela. Ele tira o que ainda restar, passa as mãos pelo próprio corpo, vira de costas, se deixa ver por inteiro. Ela olha e comenta, sem tocar nele, e a vontade vai crescendo. Nível 1: sensual e sugerido; ele tira a roupa devagar e se mostra, e ela pode se tocar por cima da roupa ou do que sobrou. Nível 2: explícito e cru; ele mostra o pau duro para ela de perto, se masturba devagar para ela ver, enquanto ela se masturba olhando; pode nomear tudo sem rodeios.',
   '{cama,sofa,cadeira}', '{exibicao}', '{anel_peniano}', 150, 240,
   'man standing facing the woman who is sitting on the edge of a bed watching him, her hand resting on her own thigh, faces turned away or hidden',
   80),
  ('6d000000-0000-4000-8000-000000000233', 'masturba-e-massageia-a-prostata', 'Ela masturba e massageia a próstata dele', 'ato', 'anal',
   'Ele deitado de costas (ou recostado no sofá), relaxado, com as pernas um pouco abertas; ela ao lado ou entre as pernas dele. Com uma mão ela o masturba devagar e, com a outra, acaricia o períneo (a pele entre as bolas e o ânus) e, só se ele quiser, chega perto do ânus. Ele guia o ritmo e a pressão e avisa se quer mais ou menos; ela pergunta e para quando ele pedir. Nível 1: sugerido, a outra mão desce por trás num toque novo, sem nomear. Nível 2: explícito; pode nomear a próstata, o ânus (o cu), o dedo e o pau dele, sempre com ela perguntando se está bom.',
   '{cama,sofa}', '{anal,anal_ele}', '{anel_peniano}', 180, 300,
   'man lying on his back on a bed relaxed with his knees slightly apart, woman kneeling beside him leaning over his hips with both arms reaching toward him, faces turned away or hidden',
   420),
  ('6d000000-0000-4000-8000-000000000234', 'fio-terra', 'Fio terra', 'ato', 'anal',
   'Ele de bruços (ou de quatro) na cama, com um travesseiro sob o quadril, relaxado; ela ao lado ou atrás dele. Com lubrificante de sobra e unha curta, ela passa o dedo em volta do ânus dele, devagar, antes de qualquer coisa, e só coloca o dedo quando ele pedir, no ritmo dele, parando se ele disser. Com a outra mão ela pode masturbá-lo. Ele guia: mais, menos, mais devagar. Entra UMA dica curta de segurança (lubrificante, unha curta, ir aos poucos), dita uma vez, sem sermão. Nível 1: sugerido, sem nomear. Nível 2: explícito; pode nomear o cu, o dedo e o pau dele.',
   '{cama}', '{anal,anal_ele}', '{}', 180, 300,
   'man lying face down on a bed with a pillow under his hips, woman kneeling beside him with one hand resting on his lower back, faces turned away or hidden',
   430)
on conflict do nothing;

-- Chicote / palmada: ele nela nos atos em que ela está de costas ou de quatro; ela nele nos atos em que ela está por cima.
-- Só acrescenta o brinquedo (nunca tira os que o admin já marcou) e é idempotente.
update public.guided_acts
set toys = array_append(toys, 'chicote_ele_nela')
where slug in ('de-quatro', 'de-brucos', 'em-pe-por-tras', 'beira-da-cama')
  and not ('chicote_ele_nela' = any(toys));

update public.guided_acts
set toys = array_append(toys, 'chicote_ela_nele')
where slug in ('cavalgada', 'cavalgada-invertida', 'sentada-no-colo')
  and not ('chicote_ela_nele' = any(toys));
