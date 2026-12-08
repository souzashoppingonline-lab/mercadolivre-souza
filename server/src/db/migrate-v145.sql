-- v145 — Devoluções → Provas / Recuperação, fase 5: Análise IA (pedido do usuário, 07/12/2026).
-- Cada análise fica guardada (não sobrescreve): o resultado já conferido pelo código (provasIa.posProcessar),
-- o checklist do momento, o modelo e quem pediu. A tela mostra a mais recente. Ver .claude/devolucao-provas.md.
CREATE TABLE IF NOT EXISTS devolucao_prova_ia (
  id             BIGSERIAL PRIMARY KEY,
  prova_id       BIGINT NOT NULL REFERENCES devolucao_provas(id) ON DELETE CASCADE,
  resultado      JSONB NOT NULL,           -- argumentacao, evidencias_faltando[], inconsistencias[{ponto,base}], texto_ml, probabilidade…, alertas[]
  checklist      JSONB,                    -- checklist no momento da análise
  fotos_enviadas INT NOT NULL DEFAULT 0,
  modelo         TEXT,
  usuario        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devprova_ia_prova ON devolucao_prova_ia (prova_id, created_at DESC);

-- Histórico ganha o tipo 'ia' (análise gerada).
ALTER TABLE devolucao_prova_historico DROP CONSTRAINT IF EXISTS devolucao_prova_historico_tipo_check;
ALTER TABLE devolucao_prova_historico ADD CONSTRAINT devolucao_prova_historico_tipo_check
  CHECK (tipo IN ('criada', 'alteracao', 'status', 'anexo', 'chamado', 'nota', 'excluida', 'ia'));
