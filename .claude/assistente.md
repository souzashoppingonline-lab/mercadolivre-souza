# Central do Assistente (Inteligência de Negócio)

Página `pages/central-assistente.html` (menu do módulo **Inteligência de Negócio**, `js/layout-bi.js`). Pedido do usuário em 12/12/2026, inspirado em vitrine de "funcionário de IA para marketplace": uma fila de avisos onde o assistente junta o que precisa de atenção, já resumido, e você decide com um botão. Visual e nome próprios (nada copiado).

## Fase 1 (implementada, v160) — avisos
Nada é alterado no Mercado Livre nem em dado nenhum; cada card leva à tela onde a ação é feita.

| Card (`tipo`) | Fonte (já existia) | Prioridade |
|---|---|---|
| ☀️ Resumo de ontem (`resumo`) | `reports.getResumoDiarioData()` + perguntas abertas | info |
| 💬 Perguntas sem resposta (`perguntas`) | `questions.status='UNANSWERED'` (6 mais antigas) | alta se a mais antiga > 12 h |
| 📦 Vai acabar o estoque (`estoque`) | `reports.getRupturaEstoque({dias:7})` (mesma regra do alerta 07:30) | alta se algum < 3 dias |
| 📣 Ajustes de ADS (`ads`) | `adsDados.carregarAlertas()` (7 dias fechados) | alta se houver alerta alto |
| ⭐ Qualidade baixa (`qualidade`) | `item_seo_score`: anúncio ativo, `score < 50`, `sales_30d > 0` (8 que mais vendem) + o que falta (fotos < 6, vídeo, atributos, título < 55, descrição < 100 palavras) | média |
| 🏦 Extrato precisa de atenção (`financeiro`) | último mês de `ofx_resumos_mensais` (conta 0): `alertas` ou `sem_categoria` > 0 | média / info |

- **Montagem** (`server/src/assistente.js`, `montarCards()`): cada fonte roda isolada (`Promise.all` + try/catch) — falha numa não derruba as outras; o resultado traz `fontes{nome:{ok, cards, ms, erro}}` e a tela mostra "Não consegui olhar: …". Cache Redis `assistente:cards` 120 s.
- **Card**: `{ id, tipo, prioridade alta|media|info, titulo, texto, numeros[{rot,val}], itens[{nome, det, nivel, link?}], link{href,rot}, assinatura }`. `id` é estável por assunto (`estoque:ruptura`, `ads:alertas`, `resumo:<dia>`, `financeiro:<mês>`…); `assinatura` = hash do conteúdo que importa.
- **Decisões** (`assistente_acoes`, uma por card): **✓ Feito** some até a `assinatura` mudar (o assunto voltou diferente → aparece de novo); **🔕 Silenciar** 1/3/7 dias some até `ate`, mesmo mudando; **↩ Reabrir** (no histórico) apaga a decisão. Todo clique vai para `assistente_historico` (nunca apaga) com o usuário logado.
- **Tela**: filtros por tipo com contagem, cards ordenados por prioridade, "Ver N itens" expande a lista, histórico em `<details>`. Segue `docs/UX_UI_STANDARDS.md` (skeleton, `UX.aguardar`, toast de confirmação, saída antecipada do card, reduced-motion).

## Fase 2 (implementada, v161) — rascunhos da IA, você aprova
Tabela `assistente_rascunhos` (tipo `resposta`|`titulo`, ref = id da pergunta / MLB, texto da IA, `texto_final` publicado/usado, `extra` jsonb, status `rascunho`→`publicado`|`usado`|`descartado`, quem criou/decidiu). Módulo `server/src/assistenteIa.js`.
- **✍️ Responder com IA** (cada pergunta do card 💬): a IA recebe a pergunta, título/preço/estoque/logística, **atributos, variações e descrição lidos do anúncio no ML na hora** (`mlClient.getItem` + `getItemDescription` — ação pontual explícita, mesma exceção de `answerQuestion`; se o ML falhar, segue só com o banco e a tela avisa) e as **8 últimas respostas que você deu no mesmo anúncio** (para manter o seu jeito). Regras do prompt: só dados do JSON, nada de prazo/contato/link, até ~350 caracteres; o que não estiver nos dados vira **`[confirmar: …]`**. Devolve `resposta`, `faltou[]`, `confianca`, `base[]` (de onde tirou cada fato).
- **Aprovar e publicar no ML**: bloqueado na tela e no servidor enquanto houver `[confirmar`; publica por `perguntas.responderPergunta()` (fonte única, também usada por `/api/perguntas/:id/responder` e pelo reply do Telegram), grava `publicado` + histórico ("publicou resposta da IA" ou "(editada)") e limpa o cache dos cards.
- **✍️ Sugerir título com IA** (cada anúncio do card ⭐): só título atual, marca, atributos, variações e descrição; ≤ 60 caracteres (corta na última palavra inteira), sem palavra promocional, sem afirmar volume de busca. **Não altera o anúncio**: copiar, abrir no ML, "Marquei como usado" (registra). Motivo: anúncio com vendas pode ter o título travado pelo ML e o sistema ainda não tem escrita de anúncio — decisão em `decisions.md`.
- Gerar de novo descarta o rascunho anterior em aberto (fica registrado). IA só roda quando você clica (custo controlado). Sem `ANTHROPIC_API_KEY` a janela avisa.

## Fase seguinte (planejada, não implementada)
3. Aplicar título pelo sistema (escrita de anúncio no worker, tratando o bloqueio do ML), pedido ao fornecedor (precisa de contatos de fornecedor cadastrados), envio do Full (depende da conversa de `wms.md`), "explicar por que o anúncio caiu" (precisa confirmar se guardamos o preço de quem ganha o catálogo), aprender com as correções (rascunho editado × publicado já fica salvo em `assistente_rascunhos` para isso).
