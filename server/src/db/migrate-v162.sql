-- v162 — Central do Assistente, fase 3: fornecedores para o pedido de compra.
-- O pedido é montado pelo sistema (ruptura × fornecedor ligado) e você envia do seu e-mail — nada é enviado sozinho.
CREATE TABLE IF NOT EXISTS fornecedores (
  id          SERIAL PRIMARY KEY,
  nome        TEXT NOT NULL,
  email       TEXT,
  contato     TEXT,          -- nome de quem atende ("Marcos")
  telefone    TEXT,
  prazo_dias  INT,           -- prazo de entrega típico
  obs         TEXT,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fornecedores_nome_uq ON fornecedores (lower(nome));
-- Qual fornecedor abastece cada anúncio (um por anúncio). Apagar o fornecedor apaga as ligações.
CREATE TABLE IF NOT EXISTS fornecedor_itens (
  item_id        TEXT PRIMARY KEY,
  fornecedor_id  INT NOT NULL REFERENCES fornecedores(id) ON DELETE CASCADE,
  ligado_por     TEXT,
  ligado_em      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fornecedor_itens_forn_idx ON fornecedor_itens (fornecedor_id);
