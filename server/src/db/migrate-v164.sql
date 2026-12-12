-- v164 — 2º fornecedor por anúncio (pedido do usuário). ordem 1 = principal (o pedido sugerido vai para ele),
-- ordem 2 = alternativo (aparece no aviso com contato, para quando o principal não tiver).
ALTER TABLE fornecedor_itens ADD COLUMN IF NOT EXISTS ordem SMALLINT NOT NULL DEFAULT 1;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fornecedor_itens_ordem_ck') THEN
    ALTER TABLE fornecedor_itens ADD CONSTRAINT fornecedor_itens_ordem_ck CHECK (ordem IN (1, 2));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fornecedor_itens_item_ordem_pk') THEN
    ALTER TABLE fornecedor_itens DROP CONSTRAINT IF EXISTS fornecedor_itens_pkey;
    ALTER TABLE fornecedor_itens ADD CONSTRAINT fornecedor_itens_item_ordem_pk PRIMARY KEY (item_id, ordem);
  END IF;
END $$;
