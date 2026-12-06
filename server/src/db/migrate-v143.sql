-- v143: página "ADS Campanha ML" (Operacional) — histórico do Product Ads por dia (v197.38).
-- Sync no worker (adsSync.js): campanhas (metadados) + métricas DIÁRIAS por anúncio, por loja ML.
-- Uma linha por (dia, anúncio): reprocessar o mesmo dia substitui (DELETE da loja/dia + INSERT na transação) —
-- nunca duplica. Métricas da campanha = soma dos anúncios dela no dia.
CREATE TABLE IF NOT EXISTS ads_campanhas (
  campaign_id    BIGINT PRIMARY KEY,
  store_id       BIGINT NOT NULL,
  advertiser_id  BIGINT,
  nome           TEXT,
  status         TEXT,              -- active / paused / … (como o ML devolve)
  strategy       TEXT,              -- PROFITABILITY / INCREASE / VISIBILITY …
  acos_target    NUMERIC,
  roas_target    NUMERIC,
  budget         NUMERIC,
  daily_budget   NUMERIC,
  criada_em      TIMESTAMPTZ,
  alterada_em    TIMESTAMPTZ,
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ads_campanhas_store_idx ON ads_campanhas (store_id);

CREATE TABLE IF NOT EXISTS ads_item_dia (
  dia             DATE   NOT NULL,
  item_id         TEXT   NOT NULL,
  store_id        BIGINT NOT NULL,
  campaign_id     BIGINT,
  prints          INT     NOT NULL DEFAULT 0,
  clicks          INT     NOT NULL DEFAULT 0,
  cost            NUMERIC NOT NULL DEFAULT 0,
  direct_amount   NUMERIC NOT NULL DEFAULT 0,
  indirect_amount NUMERIC NOT NULL DEFAULT 0,
  total_amount    NUMERIC NOT NULL DEFAULT 0,
  direct_units    INT     NOT NULL DEFAULT 0,
  indirect_units  INT     NOT NULL DEFAULT 0,
  units           INT     NOT NULL DEFAULT 0,
  atualizado_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (dia, item_id)
);
CREATE INDEX IF NOT EXISTS ads_item_dia_store_idx ON ads_item_dia (store_id, dia);
CREATE INDEX IF NOT EXISTS ads_item_dia_camp_idx  ON ads_item_dia (campaign_id, dia);

-- Último sync de cada (loja, dia) — "última sincronização" na tela e base do backfill (não rebuscar o que já tem).
CREATE TABLE IF NOT EXISTS ads_sync_dias (
  store_id       BIGINT NOT NULL,
  dia            DATE   NOT NULL,
  anuncios       INT,
  erro           TEXT,
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, dia)
);

-- Última análise do Analista de ADS (IA) por escopo (período + loja) — reabrir não paga de novo.
CREATE TABLE IF NOT EXISTS ads_ia_analises (
  escopo     TEXT PRIMARY KEY,          -- 'AAAA-MM-DD|AAAA-MM-DD|<store_id ou todas>'
  analise    JSONB NOT NULL,
  base       JSONB,
  modelo     TEXT,
  gerado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Metas da página (editáveis na tela ⚙️): ACOS máximo, ROAS meta, gasto mínimo p/ "sem resultado"…
INSERT INTO app_config (key, value) VALUES ('ads_metas', '{"acos_max":5,"roas_meta":20,"gasto_min_sem_venda":20,"cpc_alta_pct":30,"conv_queda_pct":40}')
ON CONFLICT (key) DO NOTHING;
INSERT INTO app_config (key, value) VALUES ('tg_ads', 'true') ON CONFLICT (key) DO NOTHING;
