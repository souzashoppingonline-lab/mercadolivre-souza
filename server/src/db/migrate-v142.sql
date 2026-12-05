-- v142: ADS (Product Ads do ML) por anúncio — campanha e métricas dos últimos 7 dias FECHADOS.
-- Preenchida 1×/dia pelo worker (syncAdsItens, 06:15; comando manual `ads-sync`) — ver workers.md.
-- Usada nas mensagens do Telegram/Tela (linha 📣 ADS). API validada com token real em 05/12/2026.
CREATE TABLE IF NOT EXISTS ads_item_metrics (
  item_id          TEXT PRIMARY KEY,
  store_id         BIGINT,
  advertiser_id    BIGINT,
  campaign_id      BIGINT,
  campaign_name    TEXT,
  campaign_status  TEXT,          -- active / paused …
  ad_status        TEXT,          -- status do anúncio dentro do ADS
  daily_budget     NUMERIC,
  acos_target      NUMERIC,
  strategy         TEXT,
  cost_7d          NUMERIC,       -- gasto (R$) nos 7 dias
  clicks_7d        INT,
  prints_7d        INT,
  units_7d         INT,           -- unidades vendidas atribuídas ao ADS (diretas + indiretas)
  amount_7d        NUMERIC,       -- receita atribuída ao ADS (direta + indireta)
  acos_7d          NUMERIC,       -- % (o ML já devolve em %)
  periodo_de       DATE,
  periodo_ate      DATE,
  atualizado_em    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ads_item_metrics_store_idx ON ads_item_metrics (store_id);
-- Lojas que tiveram o ADS sincronizado (pra diferenciar "fora de campanha" de "não sincronizado").
CREATE TABLE IF NOT EXISTS ads_sync_lojas (
  store_id       BIGINT PRIMARY KEY,
  advertiser_id  BIGINT,
  itens          INT,
  campanhas      INT,
  erro           TEXT,
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);
