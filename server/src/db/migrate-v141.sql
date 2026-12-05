-- v141: Acompanhamento de produto no Telegram (worker acompanharProdutos, 09:20; ver workers.md).
-- Primeiro item, pedido do usuário (05/12/2026): Secar Antimofo 80g 24un — os 4 anúncios ML somados
-- (UNIFULL Full + cross docking + o pausado, TOP MIX Full). Avisa se a média de 7 dias cair abaixo de 15/dia.
-- Projeção combinada para janeiro/2027: 620 un (cenário provável). Só cria se ainda não existir.
INSERT INTO app_config (key, value) VALUES ('acompanhamento_produtos',
  '[{"nome":"Secar Antimofo 80g 24un","itens":["MLB8020666560","MLB4874860491","MLB7053885356","MLB4840744703"],"min_dia":15,"prev_mes":{"mes":"2027-01","unidades":620}}]')
ON CONFLICT (key) DO NOTHING;
