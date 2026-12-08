-- v155 — Provas: venda Full (pedido do usuário 08/12/2026: "ter opção se for Full setar Full; nos relatórios e em todos os blocos
-- aparece um rótulo verde FULL"). O Full vem sozinho da logística do pedido (orders.shipping_type = fulfillment);
-- full_manual guarda a escolha à mão quando o usuário corrige: 'sim' / 'nao'; NULL = automático. Ver .claude/devolucao-provas.md.
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS full_manual TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'devolucao_provas_full_manual_check') THEN
    ALTER TABLE devolucao_provas ADD CONSTRAINT devolucao_provas_full_manual_check CHECK (full_manual IN ('sim', 'nao'));
  END IF;
END $$;
