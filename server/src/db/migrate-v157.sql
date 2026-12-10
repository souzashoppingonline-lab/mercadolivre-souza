-- v157 — Provas: modelos de frases para a disputa com a IA / atendimento do Mercado Livre (pedido do usuário 10/12/2026:
-- "essa frase funcionou com a IA do Mercado Livre; gostaria de adicionar esse modelo e poder adicionar mais modelos").
-- devolucao_modelos_texto: biblioteca de textos reutilizáveis (tipo 'mensagem_ml' = mensagem para o atendimento/IA do ML;
-- 'contraprova' = argumentação que vai no PDF). Marcadores trocados na hora de usar: {pedido} {video} {embalagem} {produto}.
-- devolucao_provas.mensagem_ml: a mensagem enviada ao ML nesta ocorrência (interna: não vai para o PDF). Ver .claude/devolucao-provas.md.
CREATE TABLE IF NOT EXISTS devolucao_modelos_texto (
  id          BIGSERIAL PRIMARY KEY,
  titulo      TEXT NOT NULL CHECK (char_length(titulo) BETWEEN 3 AND 80),
  texto       TEXT NOT NULL CHECK (char_length(texto) BETWEEN 10 AND 6000),
  tipo        TEXT NOT NULL DEFAULT 'mensagem_ml' CHECK (tipo IN ('mensagem_ml', 'contraprova')),
  funcionou   BOOLEAN NOT NULL DEFAULT false,      -- marcado quando a frase já deu resultado com o ML
  ativo       BOOLEAN NOT NULL DEFAULT true,       -- excluir = desativar (nada some do banco)
  usos        INT NOT NULL DEFAULT 0,
  criado_por  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devmodtexto_tipo ON devolucao_modelos_texto (tipo, ativo);
INSERT INTO devolucao_modelos_texto (titulo, texto, tipo, funcionou, criado_por)
SELECT 'Pedir analista humano — vídeo da embalagem',
       'Solicito atendimento com um analista humano. O assistente informou que não consegue abrir vídeos, e a prova principal deste caso é o vídeo da embalagem deste pedido (filmamos todos os envios, com número do pedido e data na tela: {embalagem}). Ele mostra [descreva a embalagem — ex.: as 4 xícaras em caixas individuais, plástico-bolha interno e externo, plástico-bolha colmeia, embalagem externa reforçada com fita e etiqueta de FRÁGIL]. [O que o comprador relatou — ex.: A própria compradora relatou que a caixa externa chegou amassada], o que indica impacto no transporte depois da coleta pela logística do Mercado Livre. Peço que um analista assista ao vídeo e reavalie a atribuição de responsabilidade, para que o custo e a reputação não fiquem com o vendedor.' || chr(10) || 'Vídeo: {video}',
       'mensagem_ml', true, 'modelo inicial'
WHERE NOT EXISTS (SELECT 1 FROM devolucao_modelos_texto WHERE titulo = 'Pedir analista humano — vídeo da embalagem');
ALTER TABLE devolucao_provas ADD COLUMN IF NOT EXISTS mensagem_ml TEXT;
