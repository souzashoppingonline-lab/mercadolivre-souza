-- v136: Monitor de Promoções — estado ATUAL de promoção de cada anúncio ML que vende
-- (conferido a cada 30 min no ML pelo worker, sem depender do webhook public_offers)
-- + eventos de entrada/saída. Ver .claude/business-rules.md "Monitor de Promoções".
CREATE TABLE IF NOT EXISTS promo_monitor (
  item_id        TEXT PRIMARY KEY,
  store_id       BIGINT,
  em_promo       BOOLEAN NOT NULL DEFAULT false,
  preco_atual    NUMERIC,           -- preço que o comprador paga agora
  preco_cheio    NUMERIC,           -- preço "de" (sem promoção)
  desconto_pct   NUMERIC,
  promo_tipo     TEXT,              -- tipo informado pelo ML (quando vem)
  ultimo_preco_promo NUMERIC,       -- preço da última promoção (pra mostrar "estava R$ X")
  entrou_em      TIMESTAMPTZ,       -- última entrada em promoção
  saiu_em        TIMESTAMPTZ,       -- última saída de promoção
  verificado_em  TIMESTAMPTZ,
  fonte          TEXT,              -- 'sale_price' | 'item'
  erro           TEXT
);
CREATE INDEX IF NOT EXISTS promo_monitor_saiu_idx ON promo_monitor (saiu_em DESC) WHERE em_promo = false;

CREATE TABLE IF NOT EXISTS promo_monitor_eventos (
  id         BIGSERIAL PRIMARY KEY,
  item_id    TEXT NOT NULL,
  store_id   BIGINT,
  evento     TEXT NOT NULL CHECK (evento IN ('entrou', 'saiu')),
  preco_antes NUMERIC,
  preco_depois NUMERIC,
  desconto_pct NUMERIC,
  em         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS promo_monitor_eventos_em_idx ON promo_monitor_eventos (em DESC);
