-- v152 — Provas: status personalizados ("situações") — pedido do usuário 08/12/2026: "criar campos novos de status …
-- adicionar mais status (aparece um campo para digitar, limitar em 30 caracteres)". Cada situação tem nome livre (≤ 30)
-- e FUNCIONA COMO um dos 6 status base (status_base), que continua guiando as regras (checklist, prejuízo, datas,
-- relatórios). devolucao_provas.situacao guarda a escolhida; status segue sendo o base. Ver .claude/devolucao-provas.md.
CREATE TABLE IF NOT EXISTS devolucao_situacoes (
  chave       TEXT PRIMARY KEY,
  label       TEXT NOT NULL UNIQUE CHECK (char_length(label) BETWEEN 3 AND 30),
  status_base TEXT NOT NULL CHECK (status_base IN ('em_analise', 'prova_finalizada', 'contestacao_aberta', 'devolucao_concluida', 'recuperado', 'prejuizo_confirmado')),
  ordem       INT NOT NULL DEFAULT 100,
  ativo       BOOLEAN NOT NULL DEFAULT true,
  criado_por  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO devolucao_situacoes (chave, label, status_base, ordem) VALUES
  ('em_analise', 'Em análise', 'em_analise', 10),
  ('em_analise_aguardando', 'Em análise aguardando', 'em_analise', 11),
  ('prova_finalizada', 'Prova finalizada', 'prova_finalizada', 20),
  ('abrir_chamado_reverter', 'Abrir chamado para reverter', 'prova_finalizada', 21),
  ('contestacao_aberta', 'Contestação aberta', 'contestacao_aberta', 30),
  ('devolucao_concluida', 'Devolução concluída', 'devolucao_concluida', 40),
  ('recuperado', 'Recuperado', 'recuperado', 50),
  ('revertido_valor_retomado', 'Revertido, valor retomado', 'recuperado', 51),
  ('prejuizo_confirmado', 'Prejuízo confirmado', 'prejuizo_confirmado', 60),
  ('assumido_prejuizo', 'Finalizado assumido prejuízo', 'prejuizo_confirmado', 61)
ON CONFLICT (chave) DO NOTHING;

ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS situacao TEXT;
UPDATE devolucao_provas SET situacao = status WHERE situacao IS NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'devolucao_provas_situacao_fk') THEN
    ALTER TABLE devolucao_provas ADD CONSTRAINT devolucao_provas_situacao_fk FOREIGN KEY (situacao)
      REFERENCES devolucao_situacoes (chave) ON UPDATE CASCADE;
  END IF;
END $$;
