-- v165 — NCM do anúncio, cadastrado À MÃO (pedido do usuário: base para simular CBS/IBS
-- da Reforma Tributária — todas as empresas são do Simples). O worker NUNCA escreve aqui
-- (o sync do ML não apaga). Só 8 dígitos, sem pontos. Ver .claude/analise-tributaria.md.
ALTER TABLE items ADD COLUMN IF NOT EXISTS ncm TEXT;
ALTER TABLE items ADD COLUMN IF NOT EXISTS ncm_updated_at TIMESTAMPTZ;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'items_ncm_ck') THEN
    ALTER TABLE items ADD CONSTRAINT items_ncm_ck CHECK (ncm IS NULL OR ncm ~ '^[0-9]{8}$');
  END IF;
END $$;
