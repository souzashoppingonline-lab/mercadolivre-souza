-- v138: "sem promoção" no preço desejado — anúncio que o dono ranqueia SEM promoção (o preço
-- desejado é o preço cheio). Preço passa a ser opcional (dá pra marcar só a caixa).
ALTER TABLE preco_desejado ADD COLUMN IF NOT EXISTS sem_promocao BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE preco_desejado ALTER COLUMN preco DROP NOT NULL;
