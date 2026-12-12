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

## Fase 3 (implementada, v162) — mais avisos, IA aprende, pedido ao fornecedor
Avisos novos em `assistente.js` (todos só leitura, cada um isolado como os da fase 1):

| Card (`tipo`) | Regra | Fonte |
|---|---|---|
| 📈 Pararam de vender (`movimento`, id `vendas:parou`) | ≥ 4 un. nos 30 dias anteriores (8–37 dias atrás) **e** 0 nos últimos 7 **e** com estoque (sem estoque = ruptura, outro card). Alta se vendia ≥ 10 | `vw_ml_orders` (3 janelas numa consulta, `SQL_JANELAS`) |
| 📈 Voltaram a vender (`movimento`, `vendas:voltou`) | vendeu nos últimos 7 dias, 0 nos 30 anteriores, mas vendeu entre 38 e 120 dias atrás | idem |
| 🎯 Muita visita e pouca venda (`conversao`, `conversao:baixa`) | ≥ 100 visitas/30d e conversão < 1%, com **sugestão de melhoria** só com fatos do sistema: sem promoção, preço para ganhar o catálogo, fotos < 6, sem vídeo, atributos faltando, título/descrição curtos | `item_seo_score` + `promo_monitor` + `catalog_competition` |
| 🎯 Análise de conversão (`conversao`, `conversao:analise`) | entre os anúncios com ≥ 100 visitas: quantos convertem bem (≥ 5%) × quase nada (< 1%), média geral, 5 melhores e 5 piores | idem |
| 🏷️ Sem promoção (`promocao`, `promocao:sem`) | anúncio que vendeu em 30 dias e está `em_promo=false`; primeiro os que **saíram** da promoção nos últimos 7 dias ("estava R$ X") | `promo_monitor` (job `checkPromocoes`, 30 min) |
| 🏆 Fora do 1º lugar do catálogo (`catalogo`, `catalogo:perdendo`) | anúncio ativo de catálogo com vencedor ≠ ele: seu preço, preço para ganhar (diferença), preço do vencedor, o que falta (Full, frete grátis…) | `catalog_competition` (job 04:50) |
| 🧾 Pedido para <fornecedor> (`fornecedor`, `fornecedor:<id>`) | itens da ruptura (10 dias) agrupados pelo fornecedor ligado; e-mail pronto (texto fixo, sem IA) com quantidade sugerida e último custo (`items.cost`) | `getRupturaEstoque` + `fornecedor_itens` |
| 🧾 Acabando sem fornecedor (`fornecedor:sem`) | itens da ruptura sem fornecedor ligado — seletor para ligar (ou cadastrar) ali mesmo | idem |

- Limites de conversão = os do Analista Ecom (`CONVERSAO_BOA`, `CONVERSAO_RUIM`, `VISITAS_30D_RELEVANTES` importados de `analistaEcom.js` — fonte única).
- **Pedido ao fornecedor**: tabelas `fornecedores` e `fornecedor_itens` (um fornecedor por anúncio). Botão **🧾 Fornecedores** no topo (cadastrar/editar/apagar). No card: **✉️ Montar pedido** → para/assunto/mensagem editáveis → **Abrir no meu e-mail** (`mailto:`), **Copiar** ou **Marquei como enviado** (= Feito, vai ao histórico). O sistema **não envia e-mail sozinho**.
- **IA aprende com você**: o rascunho de resposta recebe as 6 últimas respostas que você **editou** antes de publicar (`ia_escreveu` × `voce_publicou`) e copia o tom/tamanho/saudação — só como estilo, nunca os fatos. A janela mostra "🎓 Escrita no seu jeito: usou N correção(ões)".

## Fase 4 (implementada, v163) — funcionou? + pedido acompanhado e enviado pelo sistema
- **🧪 Funcionou?** (`server/src/assistenteResultado.js`, tabela `assistente_acompanhamentos`): "Feito" num aviso dos tipos `qualidade`, `conversao`, `promocao`, `catalogo`, `movimento` (e "Marquei como usado" num título, tipo `titulo`) grava um acompanhamento por anúncio do aviso (máx. 15) com o **antes** = 7 dias antes (vendas, faturamento, visitas de `item_visits`, conversão, preço médio — uma consulta indexada). O worker mede o **depois** (7 dias depois) às **07:45** (`assistente-medir`, máx. 300 por rodada) e limpa o cache. Veredito: vendas +10% = melhorou, −10% = piorou, senão igual; conversão em p.p. quando há visitas nas duas janelas. Aviso `resultado:recente` (medidos nos últimos 14 dias) e seção **"O que funcionou na sua loja (90 dias)"** com % que melhorou e média de vendas por tipo de ação. A tela avisa: mostra o que mudou, **não prova a causa**.
- **🚚 Pedido acompanhado** (tabela `pedidos_compra`): o pedido montado vira registro com os itens e o **estoque de cada um no momento do pedido**. Status **enviado → confirmado → chegou → concluído** (ou cancelado), botões no aviso `pedido:<id>`; previsão de chegada = hoje + prazo do fornecedor (editável, aceita "20/12/2026"). Alertas no aviso: ⏰ previsão passou e não chegou; 🔥 produto que acaba (ritmo atual) antes da previsão; ✅ estoque já subiu (todo item ≥ estoque no pedido + metade da quantidade) — sugere concluir. Produto num pedido em aberto **não entra de novo** no pedido sugerido ao fornecedor.
- **📤 Enviar pelo sistema**: o pedido sai pelo Resend (`resendClient.sendEmail`, que ganhou `text`, `replyTo` e `bcc` opcionais) com **cópia oculta para `RESEND_TO_EMAIL`** e **resposta para `PEDIDO_REPLY_TO`** (ou o 1º endereço de `RESEND_TO_EMAIL`) — o fornecedor responde para você. Erro do e-mail volta na tela com a dica (`explicarErroEmail`) e o pedido **não** é registrado. Continua existindo "Abrir no meu e-mail" + "Já enviei do meu e-mail" (registra como `via=manual`).

## Fase seguinte (planejada, não implementada)
5. Aplicar título pelo sistema (escrita de anúncio no worker, tratando o bloqueio do ML), envio do Full (depende da conversa de `wms.md`), resumo da manhã da Central no Telegram, ordenar avisos por R$ em jogo, vendendo com prejuízo, dinheiro parado, prazos de devolução, Shopee/TikTok na Central.
