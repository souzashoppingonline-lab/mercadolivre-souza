-- v150 — Provas: ocorrência criada pelo sistema só sai de "Reclamações com prazo e sem prova" para "Prazos das
-- ocorrências abertas" depois que alguém INTERVÉM (salvar, enviar evidência, chamado/nota, IA) — pedido do usuário
-- 08/12/2026. intervencao_em = 1ª ação de uma pessoa. Ver .claude/devolucao-provas.md.
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS intervencao_em TIMESTAMPTZ;
-- Retroativo: criada por pessoa → intervenção = criação.
UPDATE devolucao_provas SET intervencao_em = created_at
 WHERE intervencao_em IS NULL AND COALESCE(criado_por, '') <> 'sistema';
-- Criada pelo sistema → 1ª ação de pessoa registrada no histórico (o que não é do 'sistema' nem a criação).
UPDATE devolucao_provas pv SET intervencao_em = h.primeira
  FROM (SELECT prova_id, min(created_at) AS primeira FROM devolucao_prova_historico
         WHERE COALESCE(usuario, '') <> 'sistema' AND tipo <> 'criada' GROUP BY prova_id) h
 WHERE pv.id = h.prova_id AND pv.intervencao_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_devprovas_aguardando ON devolucao_provas (order_id) WHERE intervencao_em IS NULL AND apagado_em IS NULL;
