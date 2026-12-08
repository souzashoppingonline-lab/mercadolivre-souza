-- v148 — Provas / Recuperação: resultado e reputação vindos do Mercado Livre (pedido do usuário, 08/12/2026).
-- ml_resultado = sugestão calculada quando a reclamação fecha (returns.raw_data.resolution) — o usuário confirma;
-- ml_reputacao_* = resposta da consulta de reputação do ML (afetou ou não), usada para preencher afetou_reputacao
-- quando ainda está em branco. Ver .claude/devolucao-provas.md.
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS ml_resultado       JSONB;        -- {status_sugerido, explicacao, reason, benefited, applied_coverage, closed_by, data, valor}
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS ml_resultado_em    TIMESTAMPTZ;
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS ml_reputacao_bruto JSONB;        -- resposta crua da API (diagnóstico)
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS ml_reputacao_em    TIMESTAMPTZ;  -- última consulta
