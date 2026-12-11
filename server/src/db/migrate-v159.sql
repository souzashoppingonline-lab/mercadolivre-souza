-- v159 — ADS: "Desempenho ao competir por impressões" por campanha e dia (pedido do usuário 11/12/2026: "se a API buscar
-- essa informação vai me ajudar bastante na tomada de decisão"). Vem do mesmo sync diário de ADS (worker, adsSync.js):
-- GET …/product_ads/campaigns/search?date_from=D&date_to=D&metrics=…impression_share… (validado em 05/12/2026).
-- Valores gravados em % (0–100). eligiveis = impressões que a campanha poderia ter ganho (prints ÷ share) — base para
-- somar períodos de forma ponderada. Ver .claude/mercadolivre.md (Publicidade).
CREATE TABLE IF NOT EXISTS ads_campanha_dia (
  campaign_id           BIGINT NOT NULL,
  dia                   DATE   NOT NULL,
  store_id              BIGINT NOT NULL,
  prints                INT,
  impression_share      NUMERIC,   -- % ganhas
  top_impression_share  NUMERIC,   -- % no topo
  lost_by_budget        NUMERIC,   -- % perdidas por orçamento
  lost_by_rank          NUMERIC,   -- % perdidas por classificação (ad rank)
  atualizado_em         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, dia)
);
CREATE INDEX IF NOT EXISTS ads_campanha_dia_store_idx ON ads_campanha_dia (store_id, dia);
