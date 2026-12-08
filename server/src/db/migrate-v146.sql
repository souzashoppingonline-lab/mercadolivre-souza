-- v146 — Provas / Recuperação: motivos padronizados editáveis (pedido do usuário, 08/12/2026: "caso seja necessário
-- adicionar motivo"). A lista sai do CHECK fixo da v144 para uma tabela; os 10 motivos originais entram como base.
-- A FK mantém a análise estatística íntegra (ocorrência só aponta para motivo cadastrado). Ver .claude/devolucao-provas.md.
CREATE TABLE IF NOT EXISTS devolucao_motivos (
  chave      TEXT PRIMARY KEY,               -- slug gerado do nome (ex.: 'cor_diferente')
  label      TEXT NOT NULL UNIQUE,
  ordem      INT NOT NULL DEFAULT 100,       -- os 10 originais primeiro; novos depois, em ordem alfabética
  ativo      BOOLEAN NOT NULL DEFAULT true,
  criado_por TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO devolucao_motivos (chave, label, ordem) VALUES
  ('avaria_transporte', 'Avaria no transporte', 1), ('embalagem_violada', 'Embalagem danificada / violada', 2),
  ('produto_diferente', 'Produto diferente do anunciado', 3), ('defeito', 'Defeito / não funciona', 4),
  ('faltando_peca', 'Faltando peça ou item', 5), ('arrependimento', 'Desistência / arrependimento', 6),
  ('nao_recebido', 'Comprador diz que não recebeu', 7), ('devolvido_errado', 'Devolveram outro produto / usado', 8),
  ('uso_indevido', 'Mau uso pelo comprador', 9), ('outro', 'Outro', 999)
ON CONFLICT (chave) DO NOTHING;

ALTER TABLE devolucao_provas DROP CONSTRAINT IF EXISTS devolucao_provas_motivo_check;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'devolucao_provas_motivo_fk') THEN
    ALTER TABLE devolucao_provas ADD CONSTRAINT devolucao_provas_motivo_fk FOREIGN KEY (motivo)
      REFERENCES devolucao_motivos (chave) ON UPDATE CASCADE;
  END IF;
END $$;
