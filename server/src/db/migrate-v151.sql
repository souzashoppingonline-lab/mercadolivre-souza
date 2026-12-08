-- v151 — Provas: campo "Anotações internas" (pedido do usuário, 08/12/2026) — texto livre da equipe que NÃO vai
-- para o PDF nem para a IA (só tela, histórico/auditoria e Excel interno). Ver .claude/devolucao-provas.md.
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS anotacoes_internas TEXT;
