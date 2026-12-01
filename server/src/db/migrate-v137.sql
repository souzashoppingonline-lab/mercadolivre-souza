-- v137: preço desejado por anúncio (Monitor de Promoções) — o dono preenche o preço em que quer
-- o anúncio; o analista vê e replica no ML. Tabela própria: o job checkPromocoes nunca escreve aqui.
CREATE TABLE IF NOT EXISTS preco_desejado (
  item_id        TEXT PRIMARY KEY,
  preco          NUMERIC NOT NULL CHECK (preco > 0),
  obs            TEXT,
  atualizado_por TEXT,
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);
