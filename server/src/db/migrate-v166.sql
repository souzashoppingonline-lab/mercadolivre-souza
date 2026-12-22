-- v166 — PGDAS-D oficial por empresa e mês (Análise Tributária). Só os NÚMEROS do extrato: o PDF é
-- lido no navegador e não é guardado. Chave = raiz do CNPJ (8 dígitos: o PGDAS é por empresa, não por
-- filial) + período de apuração. `receitas` = receita de cada mês anterior impressa no extrato
-- ({"AAAA-MM": valor}), usada para calcular o RBT12 oficial de outros meses.
CREATE TABLE IF NOT EXISTS tributario_pgdas (
  cnpj_base   TEXT NOT NULL CHECK (cnpj_base ~ '^[0-9]{8}$'),
  periodo     TEXT NOT NULL CHECK (periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  rbt12       NUMERIC(14,2) NOT NULL CHECK (rbt12 >= 0),
  receita     NUMERIC(14,2) NOT NULL CHECK (receita >= 0),
  das         NUMERIC(14,2) NOT NULL CHECK (das >= 0),
  pis_cofins  NUMERIC(14,2) CHECK (pis_cofins >= 0),
  receitas    JSONB,
  origem      TEXT NOT NULL DEFAULT 'manual' CHECK (origem IN ('pdf','manual')),
  enviado_por TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (cnpj_base, periodo)
);
