-- v163 — Central do Assistente, fase 4: medir se funcionou + acompanhar o pedido ao fornecedor.

-- Cada anúncio de um aviso marcado como "Feito" (ou título marcado como usado) vira um acompanhamento:
-- "antes" = 7 dias antes da ação (gravado na hora); "depois" = 7 dias depois (o worker mede às 07:45).
CREATE TABLE IF NOT EXISTS assistente_acompanhamentos (
  id          BIGSERIAL PRIMARY KEY,
  card_id     TEXT NOT NULL,
  tipo        TEXT NOT NULL,            -- tipo do aviso (qualidade, conversao, promocao, catalogo, movimento, titulo…)
  acao        TEXT,                     -- texto curto do que foi feito
  item_id     TEXT NOT NULL,
  item_titulo TEXT,
  usuario     TEXT,
  feito_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
  medir_em    TIMESTAMPTZ NOT NULL,     -- feito_em + 7 dias
  antes       JSONB,                    -- { un, fat, visitas, conversao, preco_medio }
  depois      JSONB,
  medido_em   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistente_acomp_medir_idx ON assistente_acompanhamentos (medir_em) WHERE medido_em IS NULL;
CREATE INDEX IF NOT EXISTS assistente_acomp_medido_idx ON assistente_acompanhamentos (medido_em DESC);

-- Pedido de compra: enviado → confirmado → chegou → concluído (estoque entrou) | cancelado.
CREATE TABLE IF NOT EXISTS pedidos_compra (
  id             BIGSERIAL PRIMARY KEY,
  fornecedor_id  INT REFERENCES fornecedores(id) ON DELETE SET NULL,
  fornecedor_nome TEXT,                 -- guardado para o histórico não sumir se o fornecedor for apagado
  status         TEXT NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado', 'confirmado', 'chegou', 'concluido', 'cancelado')),
  itens          JSONB NOT NULL,        -- [{ item_id, titulo, qtd, estoque_no_pedido }]
  para           TEXT,
  assunto        TEXT,
  corpo          TEXT,
  via            TEXT NOT NULL CHECK (via IN ('sistema', 'manual')),
  email_id       TEXT,                  -- id devolvido pelo serviço de e-mail (via = sistema)
  enviado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  enviado_por    TEXT,
  prazo_previsto DATE,
  confirmado_em  TIMESTAMPTZ,
  chegou_em      TIMESTAMPTZ,
  concluido_em   TIMESTAMPTZ,
  cancelado_em   TIMESTAMPTZ,
  obs            TEXT,
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pedidos_compra_abertos_idx ON pedidos_compra (enviado_em DESC) WHERE status IN ('enviado', 'confirmado', 'chegou');
