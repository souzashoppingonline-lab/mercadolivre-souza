-- v154 — Provas: ao confirmar que a devolução chegou, dizer se teve prejuízo (pedido do usuário 08/12/2026:
-- "depois que for confirmada a devolução ter a opção não teve prejuízo ou teve prejuízo e lança o valor").
-- Sem prejuízo → "Produto recebido" (devolução concluída, prejuízo 0); com prejuízo → "Recebido com prejuízo" (prejuízo confirmado + valor).
INSERT INTO devolucao_situacoes (chave, label, status_base, ordem) VALUES
  ('recebido_com_prejuizo', 'Recebido com prejuízo', 'prejuizo_confirmado', 62)
ON CONFLICT (chave) DO NOTHING;
