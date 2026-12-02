-- v139: Reativar clientes / lembrete do Canal de transmissão do ML (aba "📣 Reativar" em Clientes).
-- O envio em si é feito no painel do Mercado Livre (Canal de transmissão → seguidores da loja; a API
-- não expõe isso). Aqui só registramos QUANDO foi enviado (por loja) pro lembrete saber.
CREATE TABLE IF NOT EXISTS transmissao_envios (
  id          BIGSERIAL PRIMARY KEY,
  store_id    BIGINT REFERENCES stores(id) ON DELETE CASCADE,
  enviado_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
  enviado_por TEXT,
  obs         TEXT,
  clientes_30 INT          -- quantos clientes estavam 30+ dias sem comprar no momento do registro
);
CREATE INDEX IF NOT EXISTS transmissao_envios_store_idx ON transmissao_envios (store_id, enviado_em DESC);
-- Busca por comprador (Clientes: lista, modal e aba Reativar) — antes era seq scan.
CREATE INDEX IF NOT EXISTS orders_buyer_nickname_idx ON orders (buyer_nickname, date_created DESC);
-- Lembrete ligado por padrão (Monitor mostraria chave ausente como "desligada"), segunda e quinta.
INSERT INTO app_config (key, value) VALUES ('tg_transmissao', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO app_config (key, value) VALUES ('transmissao_lembrete_dias', '1,4') ON CONFLICT (key) DO NOTHING;
