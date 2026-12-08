-- v153 — Provas: botão "Finalizar" + aba "Aguardando devolução" (pedido do usuário 08/12/2026: "crie o botão finalizar … caso seja
-- devolução ele ficará em outra aba chamado aguardando devolução para conferência se irá receber mesmo; recebendo muda o status e finaliza").
-- Novo status base 'aguardando_devolucao' (decidido, mas o produto ainda não voltou): não é encerrado, não entra em pendências/prazos.
-- aguardando_desde = dia em que entrou nele (conta "há quantos dias espera"). Ver .claude/devolucao-provas.md.
ALTER TABLE devolucao_provas DROP CONSTRAINT IF EXISTS devolucao_provas_status_check;
ALTER TABLE devolucao_provas ADD CONSTRAINT devolucao_provas_status_check
  CHECK (status IN ('em_analise', 'prova_finalizada', 'contestacao_aberta', 'aguardando_devolucao', 'devolucao_concluida', 'recuperado', 'prejuizo_confirmado'));
ALTER TABLE devolucao_situacoes DROP CONSTRAINT IF EXISTS devolucao_situacoes_status_base_check;
ALTER TABLE devolucao_situacoes ADD CONSTRAINT devolucao_situacoes_status_base_check
  CHECK (status_base IN ('em_analise', 'prova_finalizada', 'contestacao_aberta', 'aguardando_devolucao', 'devolucao_concluida', 'recuperado', 'prejuizo_confirmado'));
INSERT INTO devolucao_situacoes (chave, label, status_base, ordem) VALUES
  ('aguardando_devolucao', 'Aguardando devolução', 'aguardando_devolucao', 35),
  ('produto_recebido', 'Produto recebido', 'devolucao_concluida', 41)
ON CONFLICT (chave) DO NOTHING;
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS aguardando_desde DATE;
