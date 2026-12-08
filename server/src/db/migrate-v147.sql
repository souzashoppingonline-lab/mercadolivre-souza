-- v147 — Provas / Recuperação: alertas de prazo no Telegram (pedido do usuário, 08/12/2026).
-- Cada ocorrência aberta avisa 1x quando faltam < 48 h e 1x quando faltam < 12 h (dedup por coluna).
-- Ver .claude/devolucao-provas.md e workers.md.
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS alerta_48h_em TIMESTAMPTZ;
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS alerta_12h_em TIMESTAMPTZ;
