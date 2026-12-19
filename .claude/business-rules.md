# Regras de Negócio

> Escopo: comportamento de domínio que não é óbvio olhando só a assinatura de uma função — thresholds, definições, e por que o sistema decide X e não Y. Regras puramente financeiras (fórmula de margem, ROI) estão em `finance.md` para não duplicar. **Sempre que uma nova regra de negócio for descoberta ou definida, registre aqui.**

## Análise de Vendas do Mês — fórmulas dos insights (`GET /api/analises/vendas-mes`)

**Sem normalização por dia útil** — decisão explícita do usuário: todo dia do mês conta igual nas comparações (não pondera por quantos dias úteis cada mês teve). Ver `decisions.md`.

- **Dia "ocorrido" vs. futuro**: se o mês selecionado é o mês corrente, dias após hoje ficam com `receita`/`pedidos`/`ticket_medio` = `null` e `ocorrido: false` — nunca contam como "zero vendas" nos KPIs, rankings ou insights.
- **Crescimento vs. mês anterior**: compara receita acumulada do mês atual (só dias já ocorridos) com a receita do mês anterior **no mesmo número de dias** (não o mês anterior inteiro) — comparação justa entre períodos de tamanho igual.
- **Média histórica por dia-do-mês**: média (e desvio-padrão populacional) da receita de cada dia-do-mês (1..31) ao longo dos 12 meses **anteriores ao mês selecionado** (janela móvel, não fixa em "últimos 12 meses a partir de hoje") — evita que o próprio mês analisado contamine sua baseline.
- **Banda estatística**: `banda_min = max(0, média − desvio)`, `banda_max = média + desvio` — 1 desvio-padrão, não 2 (não é Bollinger Band clássico de trading).
- **Tendência**: regressão linear simples (mínimos quadrados) sobre os pares (dia, receita) dos dias já ocorridos do mês. `direcao` = "alta" se `|slope| ≥ 1`, senão "estável"/"queda".
- **Índice de aceleração**: divide os dias já ocorridos em duas metades; calcula a taxa média de crescimento dia-a-dia (%) de cada metade; `aceleração = taxa(2ª metade) − taxa(1ª metade)`. Positivo = vendas crescendo mais rápido na 2ª metade do período; negativo = desacelerando.
- **Melhor/pior semana**: blocos fixos de 7 dias corridos dentro do mês (dias 1-7, 8-14, ...) — não é semana ISO (segunda-domingo), é só um agrupamento simples pra achar o bloco de 7 dias com mais/menos receita.
- **Concentração top 5**: % da receita acumulada do mês que veio só dos 5 dias de maior faturamento — sinaliza dependência de poucos picos (ex: dias de promoção) vs. distribuição mais uniforme.
- **Acumulado**: soma corrida da receita dia a dia; compara o valor acumulado do mês atual com o acumulado do mês anterior no mesmo dia-do-mês (não o total do mês anterior).
- **Projeção de fechamento**: `receita_acumulada + Σ(dias restantes) de max(0, intercept + slope × dia)` — usa a reta de regressão do item "tendência" para projetar cada dia que falta, não uma simples extrapolação linear de "média diária × dias restantes".
- **Sugestão de reposição de estoque**: top 5 itens por unidades vendidas no mês, cruzado com `items.available_quantity` — só entra na sugestão quem tem estoque ≤ 15 (mesmo threshold "medium" já usado em `GET /api/alertas/reposicao`, ver seção "Estoque" acima — reaproveitado, não uma constante nova).
- **Sugestão de reforço de anúncios**: os 5 dias de menor faturamento do mês (`ranking_bottom10`, top 5) — heurística simples, não analisa causa (não distingue "dia fraco por sazonalidade" de "dia fraco por falta de anúncio ativo").
- **Filtro por anúncio (`item_id`)**: opcional, filtra `mes_atual`/`mes_anterior`/`mes_retrasado`/`media_historica` por `orders.item_id`. Combina com `store_id` (AND, não OR). Não filtra `dia_ideal`/`sazonalidade` de forma diferente — eles usam a mesma `media_historica` já filtrada.

## Dia Ideal — comparação do dia corrente com a média histórica

`dia_ideal` (dentro do payload de `GET /api/analises/vendas-mes`) só é calculado quando o `year`/`month` consultado é o mês corrente real (`hoje.getFullYear()`/`hoje.getMonth()+1`) — em qualquer outro mês (histórico ou futuro) o campo vem `null`, porque "dia ideal" só faz sentido comparando o dia de hoje com o esperado, não um dia de um mês já fechado.

- **Esperado**: `media_historica` do dia-do-mês atual (mesma base de 12 meses anteriores usada nos outros gráficos — **sem normalização por dia útil**, mesma decisão da seção acima, reconfirmada explicitamente pelo usuário para esta feature).
- Só calcula se houver pelo menos 1 mês de histórico para aquele dia (`meses_analisados > 0`) — evita mostrar "esperado: R$ 0" para dia 29/30/31 em meses com pouco histórico.
- **Status por `diferenca_pct`**: `≥ 20%` → `muito_acima`; `≥ 5%` → `acima`; `≥ -5%` → `dentro_da_media`; `≥ -20%` → `abaixo`; `< -20%` → `muito_abaixo`. Os mesmos limiares alimentam as 5 zonas coloridas do gauge no frontend.
- **Insight automático**: além do texto de "X% acima/abaixo da média", quando o dia atual está entre os top/bottom 20% históricos (`ranking` em `media_historica`), acrescenta contexto — "este é um dos dias mais fortes/fracos do mês historicamente".
- **`esperado` é o dia INTEIRO, `atual` é só o PARCIAL de hoje até agora** — comparação estruturalmente desbalanceada (um total fechado contra um total ainda em andamento), então o card deixa isso explícito em vez de deixar parecer "abaixo da meta": badge no topo com `pct_dia_decorrido`/`hora_atual` ("Dia em andamento — X% decorrido, faltam Yh"), labels dos campos anotados ("dia inteiro" vs. "parcial, até HH:MM") e o texto do insight menciona que o dia ainda não fechou, apontando pro Termômetro por Horário (comparação já normalizada pelo mesmo ponto do dia) logo abaixo como leitura mais justa de "como estou indo agora". Pedido explícito do usuário, depois de ver o card e achar que dava a entender que já estava perdendo a meta do dia.

## Termômetro por Horário — duas comparações complementares ao Dia Ideal

`termometro_horario` (mesmo payload de `GET /api/analises/vendas-mes`, mesma condição de só existir no mês corrente real) responde uma pergunta diferente do Dia Ideal: não "como fechou o dia comparado à média histórica" (só sabido no fim do dia), mas "como estou indo **agora**, neste exato horário, comparado ao mesmo ponto do dia em outras referências". Pedido explícito do usuário — duas comparações lado a lado, mesmo padrão visual de gauge/termômetro do Dia Ideal:

- **Média dos últimos 30 dias, até o mesmo horário**: para cada um dos últimos 30 dias (hoje excluído), soma a receita daquele dia até o mesmo horário:minuto de agora, depois tira a média dessas 30 somas. Não é "vendas feitas *dentro* desta hora" (métrica muito ruidosa, hora a hora varia demais) — é receita **acumulada desde 00:00** até o horário atual, a mesma lógica de "pacing" do dia.
- **Ontem, até o mesmo horário**: mesma soma acumulada de 00:00 até o horário atual, só que o dia de referência é ontem (1 dia), não uma média de 30.
- **Corte por horário:minuto exato** (`EXTRACT(HOUR...)*60 + EXTRACT(MINUTE...)`), não por hora cheia arredondada — comparação apples-to-apples com o instante exato de "agora", sem viés de arredondar pra cima ou pra baixo.
- **Status e limiares idênticos ao Dia Ideal** (`≥20%`→`muito_acima`, `≥5%`→`acima`, `≥-5%`→`dentro_da_media`, `≥-20%`→`abaixo`, `<-20%`→`muito_abaixo` — função `statusDeDiferenca()` compartilhada entre as duas features, ver `decisions.md`).
- Diferente do Dia Ideal, não exige histórico de 12 meses — só 30 dias corridos, então fica disponível bem antes do Dia Ideal ter dado histórico suficiente pra um dia-do-mês específico.

## Calendário de Sazonalidade — estrelas, ranking e participação

Calculado em cima da mesma `media_historica` (12 meses anteriores, por dia-do-mês) já usada pelo resto da página — não é uma nova consulta, é uma segunda leitura dos mesmos dados agregados.

- **Estrelas por percentil** (não por valor absoluto): os dias são ordenados por receita média histórica e divididos em quintis — top 20% = 5 estrelas, próximos 20% = 4, ..., bottom 20% = 1 estrela. Dinâmico por loja/item filtrado — os mesmos 5 pontos de corte não são reaproveitados entre filtros diferentes.
- **Participação %**: `media do dia / soma das médias de todos os dias do mês × 100` — "quanto desse dia representa dentro de um mês histórico médio", não participação no mês real selecionado.
- **Lucro médio por dia histórico**: usa a mesma fórmula de margem de `finance.md` (`total_amount − custo − imposto − ml_fee − shipping_cost − shipping_seller_cost`), agregada por dia-do-mês nos mesmos 12 meses — não é recalculada com fórmula diferente da usada em `GET /api/vendas/detalhado`/relatório semanal por e-mail.
- **Escopo deliberadamente reduzido**: a Calendário de Sazonalidade **não inclui Conversão nem ROAS** por dia — Conversão exigiria profundidade histórica de `item_visits` que o sync só passou a coletar de forma confiável nesta mesma sessão (sem 12 meses de histórico ainda); ROAS exigiria gasto de anúncio por dia, que o sistema não rastreia granularmente. Decisão consciente de não mostrar um número que pareça preciso mas seja baseado em dado insuficiente (ver `decisions.md`).
- **Sem filtro de marketplace/categoria**: a página é ML-only (Amazon tem páginas isoladas, ver `decisions.md`/`amazon.md`) e não existe campo "categoria" sincronizado nos itens — os únicos filtros são loja (`store_id`) e anúncio (`item_id`).
- **Drawer de drill-down** (`GET /api/analises/vendas-mes/dia-historico`): ao clicar num dia do calendário, mostra a evolução desse dia-do-mês ano a ano (últimos 12 meses) e os produtos mais vendidos nesse dia-do-mês — granularidade "esse dia do mês ao longo do tempo", diferente do modal do heatmap principal (`GET /api/analises/vendas-mes/dia`), que mostra os pedidos de uma data específica (`YYYY-MM-DD`) só do mês selecionado.

## Alerta de outlier estatístico (`checkOutlierEstatistico`)

Job diário (06:20, ver `workers.md`) que compara a receita de **ontem** de cada loja ML com a média histórica do mesmo dia-do-mês (mesma janela de 12 meses da página BI, recalculada em JS dentro do worker, sem chamar a própria API HTTP).

- **Limiar de disparo**: `±1.5 desvio-padrão` da média histórica — mais rígido que a banda visual do Chart 2 da página BI (`±1` desvio, ver acima), porque o alerta de Telegram precisa de menos ruído/falsos positivos do que um gráfico exploratório.
- Só dispara se houver `≥ 3` meses de histórico para aquele dia-do-mês (`n < 3` → ignora, sem alertar) — evita alertar com base estatística fraca.
- Respeita janela de silêncio e pode ser desligado por tópico (`tg_outlier`) — **não** usa `tgNotifyForce`, é tratado como alerta, não como relatório operacional (mesma categoria de `tg_topvendas`).

## Alerta do Dia (`GET /api/dashboard/alertas-dia`, `pages/top-vendas-online.html`)

Card que consolida dois sinais já calculados em outro lugar (nenhuma fórmula nova):
- **Outliers de loja**: reaproveita `getOutliersOntem()` — mesmo cálculo/limiar (±1.5 desvio-padrão) do alerta Telegram `tg_outlier` (ver seção "Alerta de outlier estatístico" acima).
- **Estoque crítico entre os mais vendidos**: cruza os itens mais vendidos (unidades) nas últimas 24h com `available_quantity <= 15` — mesmo threshold "medium" já usado em `GET /api/alertas/reposicao` (ver seção "Estoque" acima), reaproveitado, não uma constante nova. Objetivo: destacar item que "vendeu bem e pode faltar", não estoque baixo em geral (isso já existe na página de Reposição).
- Se nenhum dos dois disparar, mostra estado vazio positivo ("nenhum alerta hoje") — nunca mostra "sem dados" como se fosse erro.

## Agenda Trello — regras de geração automática de cartão

Ver `task-engine.md` para a arquitetura do `TaskEngine`. Regras de negócio das duas geradas hoje (só Mercado Livre):

- **Estoque crítico** (`rule_key='estoque_critico'`): mesmo limiar `available_quantity <= 5` já usado no alerta Telegram `tg_reposicao` (`handleItem`, ver "Estoque — thresholds diferentes por contexto" acima) — não é um 4º threshold novo, é o mesmo sinal virando cartão. Prioridade `alta`.
- **Score de qualidade baixo** (`rule_key='score_baixo'`): dispara quando `score < 50` no resultado de `/item/:id/performance` (mesmo dado gravado em `item_performance` pelo job `syncScores`, 01:00 diário — ver `workers.md`). Prioridade `media`.
- **Dedup**: nenhuma das duas regras cria um 2º cartão aberto para o mesmo `item_id`+`rule_key` — só atualiza `updated_at` do cartão existente enquanto ele não for movido para `finalizado`/`excluido`.

**Cartão atrasado** (`due_date` vencido): um cartão com `due_date < now()` fora das colunas `finalizado`/`excluido` é considerado atrasado — mostra badge vermelho no próprio card (já existia antes desta regra ser documentada) e conta no KPI "Atrasadas" no topo do quadro (`GET /api/tasks/summary`). Uma vez por dia (job `checkTarefasAtrasadas`, 08:15 — ver `workers.md`), todo cartão atrasado ainda não notificado (`overdue_notified_at IS NULL`) dispara um alerta agregado único no Telegram (`tg_tarefas`, não um por cartão) e é marcado como notificado — não repete o alerta todo dia pro mesmo cartão. Editar o `due_date` do cartão (`PATCH /api/tasks/:id`) reseta `overdue_notified_at` pra `NULL`, permitindo notificar de novo se ele voltar a vencer.

**Exclusão permanente de cartão**: `DELETE /api/tasks/:id` (hard delete — sem soft-delete/lixeira) envia ao Telegram (`tg_tarefas`) todos os detalhes do cartão (título, descrição, prioridade, tags, responsável, loja/marketplace de origem, coluna, datas) **antes** de apagar a linha — única forma de auditoria depois da exclusão, já que o registro deixa de existir no banco.

## SEO Score — pesos e thresholds (`server/src/seoScore.js`, tabela `item_seo_score`)

**Não confundir com o score de `item_performance`** ("Score de qualidade baixo" acima) — são dois scores diferentes: `item_performance.score` vem pronto da API do ML (`/item/:id/performance`); o SEO Score é calculado inteiramente pelo sistema, fórmula própria, nunca chama esse endpoint. Calculado 1x/dia pelo job `sync-seo-score` (ver `workers.md`).

**Pesos** (somam 100 — normalizados proporcionalmente a partir da lista original do usuário, que somava 115; ver `decisions.md`):

| Indicador | Peso |
|---|---|
| Fotos | 13,04 |
| Vídeo | 8,70 |
| Título | 13,04 |
| Descrição | 8,70 |
| GTIN | 4,35 |
| Marca | 4,35 |
| Modelo | 4,35 |
| FULL | 6,96 |
| Catálogo | 8,70 |
| Atributos | 10,43 |
| Conversão | 13,04 |
| Visitas | 4,35 |

**Thresholds pra nota máxima em cada subscore** (constantes nomeadas em `THRESHOLDS`, ajustáveis sem precisar reler o código): `pictures_count >= 6` fotos, `title_length` até 60 caracteres (limite real do ML), `description_word_count >= 200` palavras, `conversion_rate >= 5%` (vendas/visitas 30d), `visits_30d >= 500`. GTIN/Marca/Modelo/FULL/Catálogo são binários (tem ou não tem, sem gradação). `attributes_score` é `1 − (required_attrs_missing / required_attrs_total)`, com nota máxima quando a categoria não tem nenhum atributo obrigatório (`required_attrs_total = 0`).

## Monitor de Buy-Box — "ganhando"/"perdendo" (`catalog_competition`, ver `decisions.md`)

Escopo: itens com `item_seo_score.catalog_listing = true` **ou** alocados no estágio Catálogo do Rankeamento (`ranking_ads.fase='catalogo'`, v88 — ver `rankeamento.md`). "Ganhando" é decidido comparando `catalog_competition.winner_item_id` ao próprio `item_id` — **não** pela string `catalog_competition.status` (só o valor `"competing"` foi confirmado ao vivo contra a API real; outros valores possíveis não foram documentados, então a UI/summary do módulo Qualidade de Anúncio nunca dependem do texto exato). `summary.perdendo_buybox` (rota `GET /api/qualidade-anuncio`) conta itens `catalog_listing=true` com `winner_item_id` preenchido e diferente do próprio item — itens ainda sem sync (`winner_item_id IS NULL`) não entram nem como "ganhando" nem como "perdendo".

**Regra em código: `js/buyboxStatus.js` (v119)** — usada pelo card do Rankeamento e pelo Buy Box no Telegram.

**Exceção (v88, card do estágio Catálogo apenas):** o usuário forneceu, nesta tarefa, o enum oficial documentado pela API (`status`: `winning`/`competing`/`sharing_first_place`/`listed`) — informação que o projeto não tinha confirmado ao vivo antes. Com base nisso, o card do estágio Catálogo (só ali, não no módulo Qualidade de Anúncio) também confia em `buybox_status === 'sharing_first_place'` pra distinguir "compartilhando o 1º lugar" de "perdendo" — a ÚNICA string além da comparação por `winner_item_id` em que se confia. Qualquer outro valor de status continua tratado como texto informativo, nunca como base de decisão.

## Devoluções — prejuízo lançado manualmente (`returns.prejuizo`)

`returns.amount`/`order_amount` é o **valor do pedido** (quanto o comprador pagou), não necessariamente o que o vendedor efetivamente perdeu com a devolução — frete de volta, produto danificado, taxa não estornada etc. variam caso a caso e a API do ML não devolve esse número. Por isso o prejuízo é um campo **livre, digitado manualmente** pelo usuário por devolução (`pages/devolucoes.html`, coluna "Prejuízo (R$)", input numérico + botão Salvar, mesmo padrão da coluna "Observação").

- **`NULL` ≠ zero**: uma devolução sem prejuízo lançado ainda não foi avaliada — não conta como "prejuízo zero" em nenhum agregado. O card "Prejuízo Total" mostra também a quantidade de devoluções **com** prejuízo lançado (`prejuizo_qtd`), pra deixar claro que a soma é parcial enquanto nem toda linha foi preenchida.
- **Respeita o filtro de data já existente na página** (botões Hoje/Ontem/7/15/30 dias/Tudo, mais loja/busca, mais o filtro livre "De/Até" abaixo) — não é um filtro novo: o card de prejuízo é calculado em cima do mesmo `summary` que já respeita `date_from`/`date_to`, então trocar o período já atualiza o card automaticamente.
- **Filtro de data livre "De/Até"** (dois `<input type="date">`, `setPeriodoCustom()`): pedido explícito do usuário pra cobrir faixas que os botões de atalho não cobrem, ex. "01/07/2026 até 31/07/2026" (um mês inteiro específico). Escolher uma data desativa visualmente os botões de atalho (evita a impressão de que os dois filtros estão combinados); escolher um botão de atalho limpa os campos De/Até. Os dois preenchem o mesmo estado `periodoAtual`, então o resto da página (KPIs, tabela, card de prejuízo) não precisa saber qual dos dois foi usado.
- Salvar um prejuízo recarrega a listagem (`load()`) pra o card de KPI refletir o novo total na hora — diferente da Observação, que não afeta nenhum agregado e por isso não precisa recarregar.

## Devoluções — Taxa de Devolução e análises derivadas

**Fórmula única, usada em todo lugar que fala de "taxa"**: `Taxa de Devolução (%) = (Quantidade de Devoluções ÷ Quantidade de Pedidos) × 100`. "Pedidos" é sempre `orders`/`vw_ml_orders` com `status != 'cancelled'`, nunca o total bruto de pedidos (cancelado não é uma venda de verdade, não faz sentido nem no numerador nem no denominador).

- **Card "Taxa de Devolução"** (`GET /api/alertas/devolucoes`, campo `taxa_devolucao_pct`): devoluções = `rows.length` (já filtrado por período/loja/busca da tela), pedidos = contagem de `vw_ml_orders` no **mesmo período e loja**, mas **sem aplicar a busca livre `q`** — `q` filtra devoluções por texto (pedido/comprador/produto), e não faz sentido restringir "quantidade total de pedidos" por um termo de busca pensado pra achar uma devolução específica.
- **Ranking de Motivos**: contagem de `reason_detail` (ou `reason` cru se não houver tradução) entre as devoluções carregadas — 100% calculado no frontend, já que a tabela principal já traz esse campo por linha, sem chamada nova ao backend. Top 8, ordenado por quantidade.
- **Ranking de Produtos**: top 10 itens por nº de devoluções no período — só busca a contagem de `pedidos` dos `item_id` que aparecem nas devoluções (não itera o catálogo inteiro, que seria caro e desnecessário pra essa análise). `taxa_pct` do item é `null` quando não há nenhum pedido do item no mesmo filtro (caso raro: pedido antigo fora da janela, item com `item_id` nulo no `orders`, etc.) — mostrado como "—", não como 0%.
- **Taxa por Loja**: só é renderizada quando (a) nenhuma loja específica está selecionada (`store_id` vazio — com uma loja só, seria uma linha redundante com o KPI principal) e (b) há pedidos em mais de 1 loja no período. Ordenado da taxa mais alta pra mais baixa — a pior loja aparece primeiro, de propósito.
- **Correlação com Logística**: bucket Flex/Mercado Envios/Full feito pela mesma função `logLabel()` já usada na tabela principal e em `top-vendas-online.html`/`embalagem.html` — não duplica a classificação. Backend só devolve a contagem crua por `shipping_type` (`pedidos_por_logistica`); devoluções por logística vêm de `rows` já carregadas.
- **Tempo Médio de Resolução**: só conta devoluções com status final (`approved`/`resolved`/`rejected`/`closed`) e com `date` e `last_updated` presentes — uma devolução ainda "em análise" não tem prazo de resolução conhecido, não entra na média. Fórmula é soma total de horas ÷ nº de devoluções encerradas (não "média das médias"), mesmo raciocínio já usado no "Tempo médio / pedido" da Embalagem (ver `embalagem.md`).
- **Gráfico de Evolução da Taxa** (`GET /api/alertas/devolucoes/evolucao`): série diária dos últimos 30/60/90 dias, **independente do filtro de período da tabela principal** — só respeita a loja selecionada. É proposital: o card/tabela respondem "como está o período que eu escolhi agora", o gráfico responde "isso está piorando ou melhorando ao longo do tempo", perguntas diferentes que não deveriam compartilhar o mesmo range de datas.
- **Alerta Telegram de taxa alta** (`checkTaxaDevolucaoAlta`, worker, 06:30 diário — ver `workers.md`): por loja ML, últimas 24h, `TAXA_DEVOLUCAO_ALERTA_PCT = 5` (5%) e `TAXA_DEVOLUCAO_AMOSTRA_MIN = 10` pedidos — lojas com menos de 10 pedidos no dia são ignoradas, porque com amostra pequena 1 devolução já vira uma taxa de 10%+ sem significar nada estatisticamente. Reaproveita o tópico Telegram `tg_devolucoes` já existente (mesmo usado por "Nova devolução solicitada" e pelo sync retroativo) — não criou um tópico novo. Os dois limiares são constantes fixas no topo de `worker.js`, ajustáveis se a operação real mostrar que os valores não fazem sentido.
- **Alerta por SKU/comprador na hora do bipe (v100 — Embalagem)**: mesma fórmula de taxa acima, só que por `item_id` (não por loja/dia) e numa janela de 90 dias (`DEVOLUCAO_JANELA_DIAS`, `routes/embalagem.js`), com amostra mínima **5 pedidos** (`DEVOLUCAO_SKU_AMOSTRA_MIN`) e limiar **10%** (`DEVOLUCAO_SKU_ALERTA_PCT`) — mais alto que o 5% do alerta diário porque é um recorte mais granular (por item, não por loja inteira), naturalmente mais ruidoso. Cobre ML (`returns`) e Shopee (`shopee_returns`, tabela separada). Alerta irmão por comprador: 2+ devoluções do mesmo `buyer_nickname` na mesma janela (`DEVOLUCAO_COMPRADOR_ALERTA_MIN`) — **só ML**, Shopee não libera o comprador pro app. Detalhes de onde aparece em `embalagem.md`.

## Fechamento financeiro diário — lucro real + alerta de MC% baixa (`fechamentoDiario`, 06:05)

Relatório operacional matinal (`tg_fechamento`, `tgNotifyForce` — não respeita silêncio, é fechamento e não alerta) com o **lucro real** (Margem de Contribuição) do dia anterior por loja, via `getMargemPorLoja` (mesma fonte da tela Vendas por Loja, ver `finance.md`). Cada loja mostra Aprovadas, Custos (custo+imposto+tarifa+frete vendedor), Margem e MC%. Roda **depois** do `mp-reports` (05:40) pra usar a conciliação fresca do dia. Lojas com **MC% abaixo do limite** (`app_config.mc_pct_min`, fallback env `MC_PCT_MIN`, default **8%**) são marcadas com ⚠️ e resumidas no rodapé — é o "alerta quando a margem cai". Lojas sem venda aprovada não entram; loja sem taxa real no período é marcada "taxa estimada".

## "Nova venda!" — quando notificar

Uma notificação Telegram de nova venda só dispara na **transição real** de status para `paid` (`previousStatus !== 'paid' && order.status === 'paid'`). Um webhook tardio de `shipments`/`payments` que reprocessa um pedido já pago não gera notificação duplicada. Syncs agendados (`syncVendas`) chamam `handleOrder` com `silent: true` para nunca notificar em reconciliação retroativa.

**v132 — trava contra aviso duplicado:** o ML pode mandar mais de um webhook do mesmo pedido e, processados ao mesmo tempo, os dois viam `previousStatus !== 'paid'` (saíam 2 "Nova venda!"). Agora o processamento em tempo real pega uma trava atômica no Redis (`venda:aviso:<order_id>`, `SET NX`, 3 dias) antes do rankeamento e do aviso; o duplicado pula os dois (e o WS `nova_venda`). Sync/silent não usa a trava. Redis indisponível → segue sem trava.

**v126 — UMA mensagem por venda de anúncio em rankeamento (pedido do usuário, eram 2 duplicadas):** em tempo real, o "🛒 Nova venda!" (`tg_vendas`) leva o bloco `📈 RANKEAMENTO · <estágio>` + `🔢 Venda nº N · 🎯 faltam X p/ o próximo marco` + link (e o "🎉 DESTRAVOU!" da 1ª venda pós-recuperação), via `ranking.blocoVendaRankeamento()`; a antiga mensagem "🏆 Venda de produto em rankeamento" (`tg_rankeamento`) não vai mais pro Telegram — o evento `venda` continua na linha do tempo do card (WS). Venda com anúncio em rankeamento sai **forçada** (`tgNotifyForce`, ignora silêncio/intervalo — como a mensagem do rankeamento já saía); venda comum segue no `tgNotify`. O **marco** (a cada N vendas) continua mensagem própria e sai **depois** do "Nova venda!". 

**Estágio do Rankeamento na venda (pedido do usuário):** se o anúncio vendido está no Rankeamento (qualquer estágio), o "Nova venda!" ganha a linha **`📍 <estágio> · Venda nº N`** (🚀 Em rankeamento / 🛡️ Ranqueado / 👁️ Monitoramento / ❤️‍🩹 Recuperação / 🏆 Catálogo (Buy Box)). Fora do Rankeamento, a mensagem diz **"📈 Rankeamento: ➖ não está no rankeamento"** (v128, pedido do usuário — antes não mostrava nada); junto vem **💡 Sugestão de estágio** (`ranking.sugerirEstagio`, regra em `task-engine.md` regra 6), o MLB pra adicionar e um **cartão na Agenda Trello** (1 por anúncio); anúncio com card **pausado** mostra o estágio com "(acompanhamento pausado — venda não contada)". O nº é o `ranking_ads.sales_count` — **cumulativo do início ao fim, nunca zera ao trocar de estágio nem de ciclo** (só some se o anúncio for *excluído* do Rankeamento). Por isso `ranking.onSale` roda **antes** do "Nova venda!" (`handleOrder`) e devolve `{ fase, count }`; venda já contada (reprocesso) devolve o nº gravado no evento, sem contar de novo. A mensagem própria do Rankeamento (`tg_rankeamento`) e o marco também mostram o estágio.

## Pedidos cancelados do dia — revisão de 3 em 3 h e faturamento (v171)

- **"Do dia"** = cancelado criado hoje **ou** que mudou hoje (`updated_at`, fuso SP) — pega o pedido de ontem cancelado hoje. ML + Shopee, sem Amazon.
- **Faturamento**: nada é subtraído "à mão" — todo faturamento (placar, Vendas hoje, meta do mês, KPIs) é sempre recalculado com `status != 'cancelled'`. Quando o ML/Shopee avisa o cancelamento, o pedido vira `cancelled` e sai sozinho do faturamento **do dia em que foi vendido** (cancelado hoje de venda de ontem sai do faturamento de ontem, não do de hoje — por isso a mensagem/tela separa `valor_fat_hoje`).
- **v191 — bug corrigido + aviso na hora** (pedido do usuário: vendas canceladas no dia continuavam no faturamento do dashboard): o `handleOrder` pulava o webhook de um pedido `paid` atualizado havia < 30 min, e a reconciliação financeira mexe no `updated_at` das vendas de hoje a cada 10 min — o webhook do cancelamento era engolido e o pedido ficava `paid`. Agora: (1) janela do dedup caiu pra **2 min**; (2) a reconciliação (`financeService.reconciliarPedido`) **grava o status** que vem do ML; (3) rede de segurança **a cada 15 min** (`checkCancelamentosML`): 1 busca por loja ML dos pedidos cancelados atualizados nas últimas 36h — os que ainda estão `paid` no banco passam pelo `handleOrder`. Cancelamento detectado → **aviso NA HORA** em `tg_vendas` (`canceladosDia.avisarCanceladaNaHora`): loja, produto, valor, hora da venda, motivo, "JÁ BIPADO — NÃO ENVIAR" e o faturamento de hoje já sem a venda; ML e Shopee. Usa o mesmo set Redis da revisão de 3 h (`cancelados:avisados:<dia>`), então a revisão não repete como novo. **v191.2**: motivo traduzido (`canceladosDia.motivoPt`: "Comprador cancelou a compra", "Envio não foi entregue", "Pacote dividido pelo ML — não é perda de venda"…; desconhecido fica o original) e o alerta "JÁ BIPADO — NÃO ENVIAR" só quando o pacote ainda não saiu (`shipping_status` fora de shipped/delivered/not_delivered) — vale pro aviso na hora, a revisão de 3 h e a Tela Telegram. Pedido que já chega cancelado na 1ª vez (sem status anterior) não gera aviso na hora (a revisão de 3 h lista). Cancelamentos de dias antigos (> 36h) que ficaram `paid` antes desta correção não são corrigidos sozinhos.
- **Notifica só cancelamento novo** desde a última revisão (sem repetição; dia sem cancelado novo = silêncio). Respeita on/off de `tg_vendas`, silêncio e intervalo.
- **Já bipado** (está num vídeo de embalagem) → alerta pra tirar o pacote do envio.

## "Nova venda!" — ritmo, cobertura, conversão e promoção (v173)

Fórmulas das linhas extras do aviso (código em `server/src/vendaInfo.js`, consulta em `handleOrder`):
- **Ritmo do anúncio**: pedidos não cancelados do `item_id` hoje (fuso SP, já contando esta venda) e nos últimos 7 dias.
- **Cobertura do estoque** = estoque restante ÷ (unidades vendidas nos últimos 30 dias ÷ dias da janela). Janela = dias desde a 1ª venda dentro dos 30 dias (mín. 1, máx. 30) — anúncio novo não fica com velocidade diluída. Compra de variação → estoque **e** unidades da variação (`raw_data.order_items[0].item.variation_id`). < 1 dia → "acaba hoje no ritmo atual"; > 90 → "mais de 90 dias"; sem venda/estoque 0 → não mostra.
- **Conversão** = pedidos do anúncio em 30 dias ÷ `item_seo_score.visits_30d` (visitas atualizadas pelo sync diário do SEO Score — pode estar até 1 dia atrás). Mesma ideia de `conversion_rate` do SEO Score, mas com os pedidos na hora.
- **Promoção** = `full_unit_price` > `unit_price` no item do pedido; desconto arredondado, < 1% não mostra.
- **Buy Box (v174)**: mesma regra do "Monitor de Buy-Box" (`js/buyboxStatus.js`). Perdendo mostra preço do vencedor (`winner_price`), o seu (`current_price`) e o preço pra ganhar (`price_to_win`). Mostra a idade do dado quando a última conferência tem mais de 1 h (o sync de Buy Box não roda a cada venda).
- **Sugestão de preço (v175)** — constantes em `server/src/vendaInfo.js`:
  - **Perdendo o Buy Box** e `price_to_win` > 0 e menor que o preço pago: simula a margem da venda no preço pra ganhar. Margem < 0 → "daria prejuízo — não compensa".
  - ~~Subir o preço~~ ("💡 Vende rápido e o estoque acaba em ~N dias: dá para subir o preço…") — **retirada em v197.50** (pedido do usuário). Só fica a sugestão do Buy Box.
  - **Simulação**: custo e fretes fixos; tarifa e imposto escalam na proporção do faturamento — aproximação (não recalcula a tarifa fixa do ML abaixo de R$ 79 nem a faixa de frete grátis), por isso "~". Na hora da venda o frete do vendedor quase sempre ainda não foi confirmado (`financeReconciliationJob`), então a margem é estimativa. Margem = da venda inteira (todas as unidades do pedido).
  - Sem custo cadastrado (`custo_ausente`) → mostra só o preço e pede pra cadastrar o custo (margem com custo 0 enganaria).
- Só ML por enquanto (Shopee/TikTok têm handler próprio).

## Expedição — Mercado Envios da UNIFULL é coleta no local (v187)

A partir de **24/11/2026**, os pedidos **Mercado Envios** das lojas da empresa **UNIFULL** são **coletados todo dia no galpão** pelo caminhão do Mercado Livre — não vão mais na Montana pra agência. As outras empresas seguem levando na Montana. Na Embalagem isso muda o veículo que passa na tela, o selo de logística e a frase de "pra onde separar" (detalhes em `embalagem.md`, "v187"). O aviso na Embalagem foi ligado já em 19/11, a pedido do usuário, pra equipe se acostumar antes da coleta começar. **"Nova venda!" (Telegram + Tela Telegram, v187.5):** a linha de envio dessas vendas vira `🚚 🚛📦📮 COLETA MERCADO LIVRE 📮📦🚛 — separar para coleta do Mercado Livre` (em vez de "separar para a Montana") — `vendaInfo.ehColetaUnifull({label, loja, storeId})` + `linhaEnvio(label, { coletaCaminhao })` em `server/src/vendaInfo.js` (mesma regra e mesma data de início da Embalagem, `COLETA_UNIFULL_DESDE`, testado em `test/vendaInfo.test.js`); na Tela Telegram o veículo da venda é o caminhão amarelo (`tipo 'coleta'`, `Veiculos.SVG_CAMINHAO`) com a bandeira "🚛 Coleta Mercado Livre".

## Raio-X do anúncio — contas (`server/src/raioX.js`, v189)

- **Janelas** 3/5/7/15/21/30 dias: vendas, unidades e visitas **incluem hoje**; conversão (pedidos ÷ visitas) e média/dia usam **só dias fechados** (até ontem) — as visitas de hoje só chegam no sync do dia seguinte.
- **Tendência**: unidades dos últimos 7 (e 15) dias fechados × os 7 (15) imediatamente anteriores; |variação| < 10% = estável; antes zero e agora > 0 = "voltou a vender". Visitas 7×7 também, pra dizer se a queda é de tráfego ("visitas também caíram") ou de conversão ("quem entra está comprando menos").
- **Previsão**: por dia = 60% média 7 dias + 40% média 30 dias (pesa o recente sem ficar refém de uma semana atípica); 7/15/30 dias = por dia × N. Sem IA.
- **Dias para repor** = estoque ÷ previsão por dia; < 7 dias vermelho ("repor já"), < 15 amarelo, senão verde; estoque 0 = "sem estoque"; sem vendas = "parado". Diferente do "dá para ~N dias" da mensagem de venda (`vendaInfo.diasCobertura`, só a média da janela) porque aqui o peso do recente importa.

- **Blocos extras (v189.1)**: **Devoluções** dos últimos 90 dias (`returns` × `orders.item_id`): total, taxa = devoluções ÷ vendas não canceladas no mesmo período (cor: ≥5% vermelho, ≥2% amarelo), 3 motivos mais comuns. **Buy box** (`catalog_competition`): ganhando = `winner_item_id` é o próprio anúncio; mostra preço do vencedor, `price_to_win` e boosts faltando; anúncio fora de catálogo = "não disputa buy box". **Qualidade** (`item_seo_score`): nota + o que falta, com os MESMOS limiares de `seoScore.js` (fotos < 6, sem vídeo, descrição < 200 palavras, título < 70% de 60, sem GTIN/marca/modelo, atributos obrigatórios faltando).
- **Custo no Raio-X**: o campo grava `items.cost` + `cost_updated_at` (`PATCH /items/:id/custo`) e chama `regravarMargemItem` — exatamente o que o Recebíveis faz; o **Resumo por Venda** (Inteligência de Negócio) lê `items.cost`, então reflete na hora. Só ML: na Shopee o custo é por variação (`salvarShopeeCusto`), fica na página de custos da Shopee.
- **Shopee no Raio-X**: `orders` não tem `item_id` na Shopee — vendas por dia saem do `item_list` do pedido (`shopee_order_data.raw_data`). Sem visitas diárias (não chegam ao sistema) → conversão e visitas "—"; sem buy box/qualidade/devoluções (ML-only).

- **v189.2 — mês passado, marcadores, quando vende e faixa de queda** (série passou a 61 dias = 60 fechados + hoje; o gráfico continua com 30+hoje):
  - **Mês passado**: últimos 30 dias fechados × os 30 anteriores (vendas, unidades, visitas, conversão em p.p.).
  - **Marcadores no gráfico** (◆): mudanças de preço (`price_history`, subiu 🔴 / baixou 🟢) e entrada/saída de promoção (`promotions`, mesma regra de transição do `handleOffer`: passou a `active` = entrou, deixou de `active` = saiu) dos últimos 30 dias, com lista "O que mudou no período".
  - **Quando vende**: unidades por dia da semana e por hora (fuso SP) dos últimos 90 dias; destaca o melhor dia e a melhor faixa de 3 horas seguidas.
  - **Faixa vermelha de queda** (pedido do usuário: o aviso fica **na aba**, não no Telegram — o aviso das 06:25 `tg_queda_produtos` continua igual): unidades 7d × 7d anteriores ≤ **−30%** e vendia bem (≥ **7 un.** na semana anterior). Motivos, nesta ordem: visitas caíram ≥ 20% → "menos visitas"; buy box perdendo → "perdeu o buy box" (preço do vencedor); estoque urgente/zerado → "estoque acabando"; nenhum dos três → "as visitas se mantiveram — quem entra está comprando menos". Constantes em `raioX.js` (`QUEDA_ALERTA_PCT`, `QUEDA_MIN_UNIDADES`, `QUEDA_VISITAS_PCT`).

- **v189.3 — Margem de contribuição no Raio-X**: vendas do anúncio nos últimos 30 dias passam pela **mesma** consulta e fórmula do **Resumo por Venda** (`VENDA_DETALHE_SELECT` + `calcularMargemLinha`, `vendaMargem.js` — nunca uma 2ª fórmula): custo do anúncio (`items.cost`), **imposto % de cada loja/empresa** (`stores.imposto_pct`, com a regra do Flex sem imposto), tarifa e frete do vendedor já gravados de cada venda (precedência manual > Conciliação > pagamento > pedido). Mostra total de 7 e 30 dias e as 10 últimas vendas com as colunas do card do Resumo por Venda (Venda, Frete vend., Tarifa, Custo, Imposto, Margem e MC%). Venda com tarifa/frete ainda vindos só do pedido (`fonte_taxa='pedido'`) leva o selo "estimado". Nada é buscado no ML na hora — os valores vêm do que o worker (`financeReconciliationJob`) já gravou. Salvar o custo no Raio-X redesenha a margem na hora. Só ML.

## Monitor do Full (v190, `server/src/fullMonitor.js`)

Pedido do usuário: avisar no Telegram quando um anúncio **sai do Full** ou fica **com estoque zero no Full**.
- **Saiu do Full**: a logística gravada (`items.logistic_type`) era `fulfillment` e o ML passou a informar outra (Flex, Mercado Envios…). Logística desconhecida (vazia) não conta.
- **Zerou no Full**: logística `fulfillment` e `available_quantity` chegou a 0 **vindo de > 0** (ou sem valor anterior) — não repete a cada webhook enquanto continua zerado.
- **Aviso na hora** (webhook do anúncio, e o sync das 05:00 como rede pra saída do Full) em `tg_full`, com loja, título, nova logística, "vendia ~N/dia" (unidades de 30 dias ÷ 30) e link; dedup 12h por anúncio+evento.
- **Resumo diário 08:40**: todos os Full zerados que venderam nos últimos 60 dias (os parados há mais tempo ficam de fora pra não poluir) + saídas do Full nas últimas 24h; máximo 20 linhas por grupo.
- Liga/desliga na página Monitor ("Monitor do Full", padrão ligado — migration grava `tg_full='true'` pra o Salvar da página não desligar sem querer). Aparece na Tela Telegram como 🏭 Full.
- **Entrou no Full** (logística passou de outra para `fulfillment`): só registrado em `item_changes` (sem aviso na hora) — aparece no resumo das 08:40 e na Tela Telegram.
- **Tela Telegram**: o bloco "🚦 Rankeamento hoje" **alterna a cada 5 min** com "🏭 Monitor do Full" (pedido do usuário): total de anúncios no Full (`active`/`paused`), quantos por loja, entrou/saiu nas 24h (com nomes) e **estoque em risco** (até 4: 🔴 zerados que venderam em 60 dias, 🟠 estoque para < 7 dias no ritmo de 30 dias, ordenados pelo que acaba antes).
- Limite conhecido: `handleItem` ignora webhooks do mesmo anúncio dentro de 30 min (guarda anti-rajada existente), então um zeramento logo depois de outra mudança pode só aparecer no resumo das 08:40.

## Monitor de Promoções (v193, `server/src/promoMonitor.js`)

Pedido do usuário: "a maior demanda é ver se o anúncio está ou não na promoção — eles sempre estão saindo, aí fica com preço cheio e não vende". O webhook `public_offers` (aba Histórico) é irregular, por isso o estado passa a ser **conferido ativamente**:
- **Quem**: anúncios ML `active` que **venderam nos últimos 30 dias** (os que perdem venda com preço cheio), até 600, a cada **30 min**.
- **Em promoção** = `/items/:id/sale_price` traz `regular_amount` maior que `amount` (preço "de" > preço pago). Plano B se a chamada falhar: `/items/:id` com `sale_price.type='promotion'` ou `original_price > price` (mesmos sinais de `GET /api/items/:id/promotion`).
- **Saiu** = estava em promoção na conferência anterior e agora não está → evento + **aviso na hora** (`tg_promocoes`). 1ª conferência de um anúncio só registra (sem aviso). **Entrou (v193.4, pedido do usuário — "log na Tela Telegram que algo mudou")** = estava sem promoção e agora está → evento + aviso **🟢 ENTROU NA PROMOÇÃO** (`tg_promocoes`): preço agora, desconto, preço cheio, tipo, ritmo de venda e comparação com o preço desejado (✅ igual / ⚠️ R$ X acima/abaixo); se o anúncio está marcado 🚫 sem promoção, o aviso traz "⚠️ marcado SEM promoção — conferir se era pra entrar" (entrar é o inesperado nesse caso, por isso avisa sempre).
- **🔄 Conferir agora (v193.4)**: botão por anúncio — confere aquele anúncio no ML na hora (mesma regra/aviso do job, `promoMonitorDados.conferirItem`), sem esperar os 30 min. Vale também pra anúncio que ainda não vendeu em 30 dias.
- **Preço desejado (v193.2, pedido do usuário)**: o dono digita o preço em que quer cada anúncio (salvo no banco, `preco_desejado`, com quem e quando) pro analista ver e replicar no ML. Comparação com o preço que o comprador paga agora (`preco_atual`, a cada 30 min): diferença < R$ 0,01 = igual; senão "acima"/"abaixo". Não muda nada no ML sozinho. **v193.3 — 🚫 Sem promoção**: caixa por anúncio pra marcar que ele é ranqueado SEM promoção (o preço desejado é o preço cheio). Marcado: sair da promoção **não gera aviso** no Telegram (é o esperado) e, se o anúncio estiver EM promoção, a tela mostra "⚠️ está EM promoção — deveria ficar sem" (entra no filtro "Fora do preço desejado").
- Página: aba **🔎 Monitor (agora)** em Promoções (padrão) — "saíram" (até 3 dias) sempre no topo, depois por vendas; filtros Todos/Saíram/Em promoção/Sem promoção, loja e busca.

## Ruptura iminente — dias restantes por velocidade real (`getRupturaEstoque`, alerta 07:30)

Diferente do alerta de estoque fixo (`≤5`/`≤15`): mede **quando** o item acaba, não só quanto tem. `dias_restantes = available_quantity ÷ (unidades vendidas na janela ÷ dias da janela)`, com a **velocidade real** de `vw_ml_orders` (não `sold_quantity` histórico). Entra na lista só quem **vende bem** (`venda_dia ≥ min_venda_dia`, default 0.2 = ≥1 venda a cada 5 dias) **e** tem `dias_restantes < dias` (default 7, janela 30d). `sugestao_compra = ceil(venda_dia × janela) − estoque` (repor pra cobrir 1 janela). Job `checkRupturaEstoque` (07:30) manda os 12 mais urgentes no Telegram (`tg_reposicao`, respeita silêncio). Objetivo: reagir antes de perder venda por ruptura — complementa a página Reposição (que olha estoque baixo em geral) com "vende bem E vai acabar".

## Estoque — thresholds diferentes por contexto

- **Alerta em tempo real** (worker, tópico `stock_alert`, notificação Telegram `tg_reposicao`): dispara quando `available_quantity <= 5`.
- **Página de Reposição** (`GET /api/alertas/reposicao`): threshold configurável via query param, padrão `15`; classificado em faixas: `zero` (0), `critical` (1–3), `low` (4–10), `medium` (>10).
- **Dashboard/alertas gerais** (`GET /api/dashboard/alerts`): lista itens com `available_quantity <= 5`, top 10 por menor estoque.

Esses três valores não são a mesma constante em três lugares — são decisões independentes por tela. Não unificar sem avaliar o impacto em cada uma.

## "Estoque parado"

Um item é considerado parado (`GET /api/analises/estoque-parado?modo=parado`) quando está `status='active'`, tem `available_quantity > 0` e teve **zero vendas** no período selecionado (padrão 30 dias). Não olha para tempo desde o cadastro nem para tendência — é uma contagem binária de vendas no período.

## Curva ABC

Classificação por % acumulado de faturamento dentro do período filtrado, ordenado do item de maior para o de menor receita:
- **A**: até 80% acumulado
- **B**: de 80% a 95% acumulado
- **C**: acima de 95% acumulado

## Clientes novos vs. recorrentes

Em `GET /api/clientes`: "novo do mês" = primeiro pedido (`MIN(date_created)`) dentro do mês corrente; "recorrente" = `total_orders > 1` no período consultado (`days`, padrão 365). Pedidos cancelados nunca contam para esses agregados.

## Promoções — transições de status notificadas

O worker (`handleOffer`) compara o `status` anterior salvo em `promotions` com o novo:
- Estava `active` e deixou de estar → "🔴 Saiu da promoção!" (`tg_promocoes`).
- Não tinha registro anterior, ou não estava `active` e passou a estar → "🟢 Entrou em promoção!".
- Qualquer outra mudança de status → "🏷️ Promoção alterada" (genérico).

## Top Vendas — alerta periódico de itens mais vendidos

`syncTopVendas` (a cada 4h — 00h/04h/08h/12h/16h/20h) envia ao Telegram o top 5 itens (por unidades vendidas, não receita) das **últimas 4h**, não do dia acumulado — é uma janela deslizante para dar visibilidade do que está vendendo "agora" e permitir reação rápida de reposição de estoque, não um relatório histórico. Cada linha inclui o nome da loja (`stores.nickname`). Pedidos cancelados não contam. **Não notifica se não houve nenhuma venda no período** (evita 6 mensagens/dia de "nada vendeu"). Não usa `tgNotifyForce` — respeita a janela de silêncio e pode ser desligado individualmente (`tg_topvendas`), diferente do resumo diário e dos relatórios de sync (que são "operacionais", não "alertas").

## Relatórios por e-mail (Resend) — o que difere do alerta de Telegram

Mesmo dado, propósito diferente: os relatórios por e-mail (`emailDailyReports`, `emailRelatorioSemanal`) são **digest**, não alerta em tempo real — por isso rodam bem menos vezes que os equivalentes de Telegram:

- **Top vendas por e-mail é janela de 24h** (top 10), não 4h (top 5) como o alerta de Telegram — faz mais sentido como "os melhores do dia" num resumo diário do que como snapshot frequente.
- **Resumo diário por e-mail** reaproveita a mesma consulta do `resumoDiario` do Telegram (`getResumoDiarioData()`) — mesmo conteúdo, dois formatos/canais.
- **Relatório semanal** é exclusivo do e-mail (não existe versão Telegram) — toda 2ª-feira, cobre pedidos/receita/margem dos últimos 7 dias comparados aos 7 dias anteriores, por loja, e curva ABC top 10. Margem usa a mesma fórmula de `GET /api/vendas/detalhado` (ver `finance.md`) — não recalcular com fórmula diferente.
- Cada um dos 3 relatórios tem seu próprio toggle (`email_resumo`/`email_topvendas`/`email_semanal`, `app_config`) — desligado por padrão, o usuário liga pelo Monitor.
- **Não notifica se não há dado no período** (mesma regra do `syncTopVendas`) — evita e-mail vazio.
- Credencial do Resend (`RESEND_API_KEY`/`RESEND_FROM_EMAIL`/`RESEND_TO_EMAIL`) só via `.env` do servidor, nunca pela UI — só os 3 toggles são editáveis pelo Monitor (ver `decisions.md`).

## Notificações Telegram — regras de silêncio e throttle

Cada tópico (`tg_vendas`, `tg_perguntas`, etc.) pode ser individualmente desativado em `app_config`. Além disso, globalmente:
- **Janela de silêncio**: nenhuma notificação via `tgNotify` (não `tgNotifyForce`) é enviada entre `silence_start` e `silence_end` (padrão 22:00–07:00, horário local do processo).
- **Intervalo mínimo por tópico**: `tg_interval` (minutos) — se >0, um mesmo tópico não pode notificar de novo antes desse intervalo, mesmo com múltiplos eventos.
- **Notificações que ignoram tudo isso** (`tgNotifyForce`): resultado dos syncs agendados (`tg_infra`) e o resumo diário (`tg_resumo`) — são consideradas relatórios operacionais, não alertas em tempo real.
- **Rate limit de alertas de rate limit**: `track429` só notifica `tg_429` depois de 3 cooldowns de 429 na mesma loja em uma janela de 10 min, e depois espera outros 10 min antes de notificar de novo — evita spam de alerta quando a API do ML está instável.

## Projeção de faturamento do mês (`GET /api/vendas/hoje`)

`projecao_mes` é um **run-rate simples**, não regressão linear (diferente da "projeção de fechamento" da página BI `analise-vendas-mes.html`, que usa reta de regressão — ver acima): `receita acumulada do mês corrente ÷ dias já decorridos × total de dias do mês`. Recalculado a cada carregamento, sempre para o mês corrente real (não aceita filtro de mês/ano) — por isso não tenta reaproveitar a query de `/api/analises/vendas-mes`, que é filtrável e mais pesada (múltiplas agregações de 12 meses). Não filtra por loja (mesmo comportamento do resto de `/vendas/hoje`, que sempre soma todas as lojas ML).

## Vendas ML Turbo é a fonte financeira "oficial"

A tabela `orders` (webhook-driven) é usada para tudo que é operacional em tempo real (dashboard, pedidos, análises temporais). Mas o **cálculo financeiro definitivo** (margem, ROI, custos completos) é feito a partir da planilha importada em `ml_turbo_sales`, não a partir de `orders` — porque a planilha do Mercado Turbo já vem com tarifas, impostos e fretes exatos calculados pelo próprio ML, enquanto `orders` reconstrói esses valores a partir de campos parciais do payload do webhook (ver `finance.md` para as duas fórmulas lado a lado).

## Detecção de coluna "conta" (loja) na planilha Turbo

O campo `account` no upload da planilha (`ml_turbo_sales.account`) é texto livre, sem chave estrangeira para `stores.id` — é o nome da conta como aparece na coluna "Conta"/"Loja"/"Vendedor" da planilha exportada pelo Mercado Turbo. Isso significa que corrigir o nome de uma loja depois de importar não atualiza vendas já importadas — é preciso reimportar a planilha. Mapeamento de aliases de coluna documentado em `finance.md`.

## Conciliação Bancária — limiares do alerta de divergência (`checkConciliacaoDivergencias`, 05:25)

Dois limiares fixos, sem base estatística histórica ainda (feature recém-lançada, sem volume suficiente pra calcular algo como o desvio-padrão usado no outlier de vendas):
- **Diferença bruto/líquido ≥ 50%** (`CONCILIACAO_DIFERENCA_ALERTA_PCT`, `worker.js`) — diferenças normais observadas ao vivo ficam na faixa de 20–31% (comissão + parcelamento); 50% é uma margem de segurança generosa pra não gerar alerta em toda venda parcelada, só em casos realmente fora do padrão.
- **Liberação atrasada em +2 dias** (`CONCILIACAO_LIBERACAO_ATRASO_DIAS`) — pagamento passou de `money_release_date` e continua `released != 'yes'`; 2 dias de folga absorve variação normal de horário/fuso sem gerar alerta prematuro.

Ambos ajustáveis por constante no topo da função — revisar quando houver volume/histórico suficiente pra um limiar estatístico de verdade. Dedup 1x por pagamento via `ml_payments.alert_notified_at` (v32), tópico Telegram `tg_conciliacao`. Ver `conciliacao-bancaria.md`.

## Conciliação Bancária — mapeamento de Status de Entrega (v33)

Status cru de `/shipments/:id` (campo `status` — confirmado ao vivo pra `pending`/`ready_to_ship`; os demais vêm do vocabulário documentado da API, ainda não observados em produção) → bucket de UI exibido na coluna "Entrega":

| Status cru ML | Bucket | Label | Emoji/cor |
|---|---|---|---|
| `pending` | `aguardando` | Aguardando envio | ⚪ (sem cor) |
| `handling`, `ready_to_ship` | `preparando` | Preparando | 🔵 azul |
| `shipped` | `transito` | Em trânsito | 🟡 amarelo |
| `delivered` | `entregue` | Entregue | 🟢 verde |
| `cancelled` | `cancelado` | Cancelado | 🔴 vermelho |
| `not_delivered` | `nao_entregue` | Não entregue | 🟠 (tag amarela) |

`not_delivered` é um bucket extra, não fazia parte do pedido original — adicionado porque é um status real do vocabulário da API do ML que não se encaixava nos outros 5 (tentativa de entrega falhou, sem ser necessariamente cancelamento). Tabela replicada em dois lugares por não haver runtime compartilhado entre a página estática e o Node: `SHIPPING_STATUS_MAP` (`pages/conciliacao-bancaria.html`, pra badge/tooltip) e `SHIPPING_STATUS_BUCKETS` (`routes/api.js`, pra traduzir o filtro `entrega` em lista de status crus no `WHERE`). Ver `conciliacao-bancaria.md`.

## Alertas de monitoramento de concorrente — limiares (v60)

Quando um snapshot de concorrente (Análise de Produtos) muda em relação ao último estado conhecido, dispara alerta (Telegram + relatório no card). Limiares, todos ajustáveis por env sem deploy (`server/src/analise/monitor.js`):

| Gatilho | Condição | Env (padrão) |
|---|---|---|
| Preço subiu/caiu | variação `|Δ%|` ≥ limiar | `ANALISE_ALERT_PRICE_PCT` (**3**) |
| Estoque zerou | `available_quantity`: era > 0 → 0 | — |
| Estoque voltou | era 0 → > 0 | — |
| Pausou | `status` → `paused` | — |
| Encerrou | `status` → `closed`/`under_review` | — |
| Disparada de vendas | `sold_delta` do dia ≥ limiar | `ANALISE_SALES_SPIKE_MIN` (**15**) |

Regras: **só transição real** dispara (nunca a cada snapshot idêntico); **dedup** por `(ml_id, tipo, novo valor)` nas últimas **20h** evita o job diário e o "Monitorar agora" avisarem a mesma mudança duas vezes; o Telegram usa `tgNotifyForce` (ignora throttle/silêncio — o dedup já contém o volume) e pode ser desligado com `app_config.tg_monitor_analise='false'`. Ver `analise-produtos.md`.

## Vendas por Loja — Bruto vs. Líquido de devoluções (`/vendas/por-loja`)

A "Receita" da página é **bruta**: `SUM(total_amount)` de pedidos **não cancelados** (cancelado sai; devolução **não** sai sozinha, pois vive em `returns`, tabela separada, e o pedido continua pago). Para dar o **líquido**, a rota devolve `devolucoes` por loja e a página mostra **Bruto − Devoluções = Líquido**. Regras da devolução abatida:
- **Valor** = `COALESCE(NULLIF(returns.amount,0), orders.total_amount)` — valor da reclamação do ML quando > 0, senão o pedido cheio (decisão do usuário).
- **Casada com a VENDA** (data do pedido no período), não com a data da devolução — pra o líquido bater com as vendas daquele range. Consequência aceita: uma devolução que chega depois muda retroativamente o líquido do período da venda.
- **Só pedidos não cancelados** (o cancelado já saiu do bruto — evita dupla baixa).
- Segue sendo **bruto de tarifa/frete/imposto/custo** — líquido aqui é só "menos devoluções", não é lucro. Lucro real fica em Conciliação / Análise de Vendas do Mês (`finance.md`).

## Rankeamento — fase Recuperação: diagnóstico e prazos (v80)

Anúncio parado (`fase = 'recuperacao'`, ver `rankeamento.md`). Os números abaixo são a régua do card; são **chute inicial calibrável**, não vêm do ML.

**Diagnóstico** — cruza tráfego × conversão pra dizer *o que* mexer (`diagnosticar()` em `routes/ranking.js`); visitas/dia = `last_visits` (fallback: média 7d de `item_visits`), conversão = `item_seo_score.conversion_rate` (razão 0..1, janela de 30 dias):

| Condição | Veredito | Ação sugerida no card |
|---|---|---|
| visitas/dia = 0 | `INVISIVEL` | status, estoque, categoria errada |
| visitas/dia < **10** | `EXPOSICAO` | ADS, título/palavras-chave, categoria, preço de entrada |
| visitas ≥ 10 e conversão < **1%** (ou sem histórico) | `OFERTA` | preço, fotos, descrição, frete, atributos |
| visitas ≥ 10 e conversão ≥ 1% | `VOLUME` | falta tráfego: ADS e posicionamento |
| sem `last_visits` ainda | `SEM_DADOS` | aguardar o snapshot (6/6h) |

**Semáforo do tempo parado** (dias desde `last_sale_at`, ou desde `started_at` se **nunca** vendeu): 🟡 `observando` 0–7 · 🟠 `atencao` 8–14 · 🔴 `decisao` 15+. Ao entrar em `decisao` sai **um** alerta `sem_resultado` no Telegram por passagem pela fase. O semáforo **só marca** — excluir/encerrar é sempre decisão manual no card.

**Janela de medição da intervenção: 7 dias.** Antes disso o veredito é `medindo`; depois: venda no período → `funcionou`; visitas **+20%** sem venda → `parcial`; visitas **−20%** → `piorou`; nada disso → `sem_efeito`. O baseline é carimbado no registro da intervenção e o efeito é calculado na leitura (nunca gravado, então sempre reflete o dado mais recente).

**Checklist do card** (o que o ML já nos diz, via `item_seo_score`): fotos < 6 ❌ · sem vídeo ❌ · atributos obrigatórios faltando ❌ · título < 55 caracteres ⚠️ · descrição < 100 palavras ⚠️. Ordem de exibição: ❌ → ⚠️ → ✅ (pendência primeiro).

## Inteligência de Margem — motor determinístico (`GET /api/bi/margem`)

> Fonte de verdade dos limiares usados por `pages/bi-margem.html`. Todo campo é agregação real sobre `orders`/`items`/`stores` — o motor NUNCA inventa número (pedido explícito do usuário); nada aqui passa por LLM. Fórmula de margem por pedido é a mesma de `finance.md`/`vendas/detalhado`, só agregada por anúncio (`item_id`).

- **Comparação de período**: sempre janela atual vs. janela **anterior de mesma duração** (não o mês inteiro anterior) — mesmo princípio do Painel Estratégico.
- **"Alto faturamento"** = o anúncio pertence à **Curva A** (mesma regra de `/api/comparativos/curva-abc`: ≤80% do faturamento **acumulado**, ordenado do maior pro menor, acumula-e-só-depois-confere). Por **fatia** de faturamento, não por contagem de SKUs — um corte por índice (ex.: "top 20% dos anúncios") fica frágil com poucos produtos (facilmente ninguém passa do corte). **Exceção**: se o portfólio é tão concentrado que nem o próprio líder de faturamento chega aos 80% sozinho (situação comum com poucos SKUs — o item, sozinho, já é 100% de si mesmo), o líder por faturamento sempre entra no grupo — é definicionalmente quem mais fatura, não pode ficar de fora.
- **MC% baixa = < 15%. MC% alta = ≥ 30%.** Pontos percentuais, ajustáveis — não é uma verdade universal, é o limiar desta tela (compatível com o exemplo do próprio usuário: Whiskas Kit 6 a 13,1% MC é sinalizado como baixa margem).
- **Classificação** (nessa ordem — a primeira regra que bater decide):
  1. `margem < 0` → **PREJUÍZO** (⚫), sempre, independente de volume.
  2. Alto faturamento + MC ≥ 30% → **ESTRELA** (🟢).
  3. Alto faturamento + MC < 15% → **VOLUME COM BAIXA MARGEM** (🟡) — "esse grupo é crítico" (linguagem do próprio usuário).
  4. Não-alto faturamento + MC ≥ 30% → **ALTA MARGEM / BAIXO VOLUME** (🔵).
  5. MC < 15% (fora dos casos acima, ou seja, volume médio/baixo) → **DESTRUIDOR DE MARGEM** (🔴) — gera faturamento mas contribui pouco.
  6. Resto (MC entre 15% e 30%, faturamento não classificado acima) → **NEUTRO**.
- **Estoque & ruptura** — mesma fórmula de `getRupturaEstoque` (`reports.js`): `venda/dia = unidades vendidas no período ÷ dias`; `dias de estoque = estoque atual ÷ venda/dia`; `data de ruptura = hoje + dias de estoque`. Faixas: **RUPTURA_IMINENTE** ≤7 dias (mesmo limiar já usado como "iminente" em `getRupturaEstoque`, não uma constante nova) · **SAUDÁVEL** 8–60 dias · **EXCESSO** > 60 dias · **SEM_VENDA_NO_PERIODO** (tem estoque, zero venda no período — não dá pra estimar velocidade) · **ZERADO** (estoque = 0). Sem estoque sincronizado (`estoque_atual = null`) não quebra: fica `SEM_VENDA_NO_PERIODO` sem dias/data.
- **Score 0-100**, com breakdown sempre visível (nunca um número sem explicação): percentil de MC% dentro do portfólio analisado × 35 + percentil de faturamento × 25 + percentil de margem R$ × 25 + pontos de estoque (SAUDÁVEL=15 · EXCESSO=8 · RUPTURA_IMINENTE=5 · sem dado=12, neutro — não penaliza por falta de dado). Percentil com 1 único item analisado = 1 (não penaliza por falta de comparação).
- **Ações recomendadas** — cada uma com premissa explícita, nunca uma previsão disfarçada de fato:
  - **PREJUÍZO** → pausar/renegociar; impacto = prejuízo já realizado no período (premissa: repetir o período repetiria o prejuízo).
  - **VOLUME_BAIXA_MARGEM/DESTRUIDOR_MARGEM** → reprecificar, com **3 cenários simulados** (`cenarios[]` = +3%/+5%/+10%, `CENARIOS_REPRECIFICACAO` em `routes/bi.js`); impacto de cada cenário = `(pct/100) × (faturamento − imposto − tarifa)` — premissa: volume constante em todos os cenários, tarifa/imposto escalam com o preço (são %), custo do produto e frete do vendedor ficam fixos por unidade. `impacto_estimado` do topo da ação continua sendo o cenário de +5% (compatibilidade com o ranking por impacto).
  - **ALTA_MARGEM_BAIXO_VOLUME** → aumentar exposição; impacto = margem atual do período — premissa: dobrar o volume mantém a mesma MC%.
  - **RUPTURA_IMINENTE com margem positiva** → repor estoque; impacto = `venda/dia × 7 × margem por unidade` — premissa: 7 dias de ruptura na mesma velocidade de venda do período.
  - **Frete do vendedor > 15% do faturamento do anúncio** → revisar frete; sem estimativa em R$ (depende de qual alternativa for escolhida) — mostrado como "sem estimativa em R$", nunca inventado.
  - Ranking final: as 10 de maior `impacto_estimado` (ações sem impacto em R$ ficam no fim, nunca em 1º).
  - **Exclusividade mútua ao somar impacto** (`impactoTotalSemDuplicar()`, `bi-margem-acoes.html`): um mesmo `item_id` pode ter mais de uma ação simultânea — a do bloco classificação (PAUSAR_OU_RENEGOCIAR/REPRECIFICAR/AUMENTAR_EXPOSICAO, sempre só 1 dessas 3 por item) **mais**, independentemente, REPOR_ESTOQUE e/ou REVISAR_FRETE. Somar `impacto_estimado` de todas as ações do mesmo produto infla o total (competem pela mesma oportunidade, não se somam). O KPI "Impacto total priorizado" soma só o MAIOR `impacto_estimado` por `item_id`, não todas as ações daquele produto. A lista/ranking individual de ações continua mostrando todas (não é sobre esconder ação, é sobre não dobrar a soma).
- **Amostra pequena** (`amostra_pequena`, `AMOSTRA_MINIMA = 3` em `routes/bi.js`): anúncio com menos de 3 pedidos no período recebe esse aviso — classificação/score continuam calculados normalmente (a conta não muda), só sinaliza que 1-2 vendas podem não ser representativas (ex.: 1 venda com prejuízo isolado já classifica como DESTRUIDOR_MARGEM/PREJUÍZO). Renderizado como ícone de alerta ao lado da classificação em `bi-margem-produtos.html`.
- **Decomposição da variação de margem** (`resumo.causa_variacao`, card "Por que a margem mudou" em `bi-margem.html`): identidade EXATA, não estimativa — como `margem = faturamento − custo − imposto − tarifa − frete_comprador − frete_vendedor`, a variação entre período atual e anterior se decompõe sem resto em `Δfaturamento − Δcusto − Δimposto − Δtarifa − Δfrete_comprador − Δfrete_vendedor` (a soma dos 6 componentes sempre bate com `delta_margem`, isso é garantido pela própria fórmula, não recalculado à parte). Cada componente já vem com sinal certo pro lucro (ex.: custo que subiu entra como contribuição NEGATIVA).
  - **Indicador de mix** (`causa_variacao.mix`), separado do waterfall acima pra não dividir a mesma variação duas vezes: % do faturamento do período que vem de anúncios com MC% agregada abaixo do limiar de MC baixa (15%), comparando atual vs. anterior. Sinaliza concentração crescente em produtos de margem ruim mesmo quando cada SKU individualmente não mudou de preço/custo.
- **Tendência semanal por SKU** (`tendencia_semanal[]`, sparkline em `bi-margem-produtos.html`): agregação por semana ISO (segunda-feira como chave) numa janela **fixa de 42 dias (6 semanas) terminando no FIM do período selecionado** (não necessariamente hoje — "mês anterior" mostra tendência até o fim daquele mês). SKU sem venda na janela tem `tendencia_semanal: []` (frontend mostra "sem histórico", não um gráfico vazio/quebrado).
- **Período flexível** (`days` OU `date_from`/`date_to`, `routes/bi.js`): a tela Visão Geral (`bi-margem.html`) resolve os filtros Hoje/Ontem/Mês atual/Mês anterior/personalizado em datas explícitas no CLIENTE (`resolverPeriodo()`) e manda `date_from`/`date_to` ao backend; as outras 5 páginas continuam só com `days` (7/14/30/60/90). Quando `date_from`/`date_to` vêm preenchidos, o backend ignora `days` e calcula a duração real do intervalo — o período ANTERIOR usado em toda comparação (`causa_variacao`, `mudancas`, `cresc_*_pct`) tem sempre essa MESMA duração, imediatamente antes do início do período atual. Só `days`/`store_id` sobrevivem à navegação entre as 6 páginas (contrato de `js/biMargemTabs.js`) — período explícito e categoria são filtros locais da Visão Geral (ver `decisions.md`).
- **Filtro de categoria** (`category_id`, `items.category_id`): opções do seletor vêm do próprio payload já carregado (`produtos[].category_id`, únicos), mesmo padrão já usado em `qualidade-anuncio.html` — categoria é o ID cru do Mercado Livre (ex. `MLB1234`), sem nome legível (não existe lookup de nome de categoria no projeto).

## Frete Flex — "reembolso" mostrado por ferramenta externa é subsídio ao COMPRADOR, não ao vendedor

> Investigado ao vivo em 2 vendas reais (lojas diferentes — RICOPI e UNIFULL), `GET /shipments/:id/costs`, via `server/test-billing-order.js`. Motivo: o usuário viu, numa ferramenta externa, "Reembolso do Frete: R$10,99" numa venda Flex e suspeitou que fosse dinheiro voltando pro vendedor sem o sistema capturar.

- **O que a API realmente devolve** (mesmo formato nas 2 vendas testadas):
  ```
  gross_amount: 10.99                      -- custo bruto do envio
  receiver: { cost: 0, save: 10.99,
    discounts: [{ type:"loyal", rate:1, promoted_amount:10.99 }] }   -- desconto de FIDELIDADE do COMPRADOR
  senders: [{ cost: 0, save: 0, discounts: [], charges: { charge_flex: 0 } }]   -- vendedor nunca foi cobrado, sem desconto envolvido
  ```
  `promoted_amount`/`save` estão dentro de `receiver` (comprador) — é o Mercado Livre bancando o frete grátis por fidelidade do COMPRADOR, sem relação nenhuma com o que o vendedor paga. O lado `senders` (vendedor) mostra custo **zero desde o início**, sem nenhum desconto aplicado — não é um valor que "foi cobrado e depois devolvido", nunca chegou a ser cobrado.
- **Não é reembolso pós-venda** (não é `amount_refunded`/`refunds[]` de `/collections/:id`, que continuam nunca observados preenchidos em nenhuma amostra) — é a composição normal do custo do envio, sempre presente, não um evento avulso.
- **Conferido contra o que já está salvo**: `orders.shipping_seller_cost` bateu **exato** com `senders[0].cost` da API ao vivo nas 2 vendas (ambos R$0) — o sistema já está correto pra esse cenário, não havia bug de captura.
- **A API de Billing/Provisões (`GET /billing/integration/group/ML/order/details?order_ids=`) não tem nada de frete** — só devolveu `detail_type:"CHARGE"` de comissão de venda (soma bateu exato com `orders.ml_fee` nas 2 vendas). A informação de frete/desconto só existe em `/shipments/:id/costs`. Ver `conciliacao-bancaria.md` pra detalhe completo da rota de Billing.
- **Decisão**: não há dado real de "reembolso ao vendedor" pra capturar aqui — o que existe é custo operacional REAL do vendedor que usa entregador próprio (motoboy terceirizado) em paralelo ao Flex do ML, não refletido em nenhum campo da API do ML. Ver seção seguinte.

## Custo real de motoboy terceirizado nas vendas Flex (`orders.shipping_seller_reembolso`, flag `frete_motoboy_ativo`, v85)

> Pedido explícito do usuário, na sequência da investigação acima: "vamos implantar toda venda flex ele busca o valor de reembolso e colocamos o valor de frete que a empresa de motoboy me cobra para realizar a entrega". Duas empresas terceirizadas (RR Express e Pex Entregas) cobram o mesmo valor fixo pela entrega — **não** são rastreadas individualmente por venda (resposta explícita do usuário: "QUERO UM VALOR FIXO MAS QUE EU POSSA ALTERAR EM GERAL").

- **Problema real**: no Flex, o Mercado Livre normalmente cobra `shipping_seller_cost = R$0` do vendedor (confirmado nas 2 vendas reais investigadas acima) — mas o vendedor paga um motoboy terceirizado de verdade pra fazer a entrega. Esse custo operacional real nunca aparecia na margem.
- **Fórmula, exatamente como o usuário pediu** ("o valor que Mercado Livre me reembolsa MENOS o valor da entrega do motoboy, retira da margem de contribuição" — a ordem no texto é invertida, o cálculo real é `motoboy − reembolso`, sempre não-negativo):
  ```
  freteVend = MAX(0, valor_motoboy − shipping_seller_reembolso)
  ```
  `shipping_seller_reembolso` é o que a API do ML de fato devolve ao vendedor (`senders[].save + senders[].compensation` de `/shipments/:id/costs` — ver seção anterior; **nunca** o `receiver.save`/`promoted_amount`, que é o subsídio ao comprador). Nos 2 casos reais testados esse valor é 0, mas a extração já suporta o caso não-zero.
- **Substitui, não soma**: quando a flag está ligada, `freteVend` da venda Flex passa a ser o resultado da fórmula acima — não é somado ao `frete_vendedor` normal (que no Flex já é tipicamente 0). Só afeta pedidos com `shipping_type = 'self_service'` (Flex); Full/Mercado Envios continuam com o cálculo de sempre.
- **Piso em 0** (`MAX(0, ...)`): se um dia o ML passar a reembolsar mais do que o motoboy cobra, a fórmula nunca produz frete negativo (que inflaria a margem artificialmente).
- **Configuração global, não por pedido**: `app_config` (`frete_motoboy_ativo` = `'true'`/qualquer outro = desligado, `frete_motoboy_valor` = string numérica, padrão `12.90`) — mesmo padrão de `imposto_flex_ativo`. Editável na tela (`bi-vendas.html`, toggle "custo motoboy Flex" + campo de valor), `GET`/`PATCH /api/config/frete-motoboy` (`api.md`).
- **`orders.shipping_seller_reembolso`** (nova coluna, v85): capturada junto com `shipping_seller_cost` sempre que `/shipments/:id/costs` é consultado (worker `handleShipment` e `financeService.reconciliarPedido`) — nenhuma chamada de API nova, só uma extração adicional da mesma resposta já buscada. Extração unificada em `shipmentCosts.js` (`extrairCustosVendedor`), usada pelos 2 consumidores (não duplicada).
- **Mesma disciplina de "1 fórmula, todos os consumidores"** já aplicada a `impostoFlexAtivo`/`tarifa_manual`: `calcularMargemLinha` recebe `freteMotoboy` como 3º parâmetro (junto com `impostoFlexAtivo`), e TODOS os pontos que calculam frete_vendedor agregado em SQL puro (`routes/api.js` `/vendas/detalhado` e `/pedidos/:id/detalhes`, `routes/bi.js` × 3, `reports.js` `getMargemPorLoja`) replicam a mesma expressão `CASE WHEN shipping_type='self_service' THEN GREATEST(0, valor − reembolso) ELSE <cálculo normal> END` — nunca a fórmula em só um lugar.
- **Indicador visual** (🛵) no card "Resumo por Venda" ao lado do label "Frete vend." quando a substituição foi aplicada naquela venda (`freteMotoboyAplicado`), com tooltip explicando que não é o valor cobrado pelo ML.

## Tarifa — frete do comprador vazando pra dentro da tarifa (`CONCILIACAO_TARIFA_LATERAL`, `vendaMargem.js`)

> Bug real reportado pelo usuário com print da tela nativa do Mercado Livre: um pedido Full (Organizador Porta Talheres, MLB7037761594) mostrava Tarifa = **R$9,83** na "Resumo por Venda", enquanto o próprio Mercado Livre cobrava só **R$4,83** de comissão — a diferença exata (R$5,00) era o Frete do Comprador daquele pedido.

- **Causa**: `tarifa_real = ABS(SUM(m.mp_fee_amount))` (`mp_account_movements`, `description='Payment'`) soma TODAS as linhas "Payment" da Conciliação pra aquele `order_id`. Quando o pedido tem frete pago pelo comprador (não é frete grátis completo), o relatório de liberação do Mercado Pago às vezes gera uma 2ª linha "Payment" pro repasse desse frete, com o valor caindo inteiro na coluna `MP_FEE_AMOUNT` (nada em `SHIPPING_FEE_AMOUNT`) — a soma cega junta comissão real + frete do comprador.
- **Correção**: dentro da própria LATERAL, quando (1) há **mais de 1** linha Payment pro pedido, (2) o `ABS(mp_fee_amount)` de uma delas bate **exatamente** com `orders.shipping_cost` (frete pago pelo comprador) e (3) essa linha não tem `shipping_fee_amount` próprio — essa linha é excluída da soma de tarifa. Pedido de 1 linha só (o caso comum) nunca é tocado, mesmo que por coincidência algum valor bata com o shipping_cost — evita zerar uma comissão real por coincidência numérica.
- **Validado contra um Postgres real** (não só mock de `pool.query`, que não pega bug de sintaxe/semântica SQL — foi assim que a 1ª versão da proteção passou despercebida com um bug de SINAL: `mp_fee_amount = shipping_cost` nunca batia porque `mp_fee_amount` vem negativo do relatório, precisa de `ABS()`). 4 cenários testados num Postgres 16 local com dados sintéticos: pedido com o bug (2 linhas, frete vazado) → corrige; pedido normal (1 linha) → não toca; 1 linha que bate por coincidência → não toca (exige >1 linha); 2 linhas legítimas sem coincidência (ex. split de pagamento) → soma normal.
- **Não confirmado contra o extrato real de produção** — a hipótese (frete do comprador virando uma 2ª linha "Payment" com valor em `MP_FEE_AMOUNT`) é a mais plausível dado o formato dos dados e o valor bater exato, mas não há acesso ao Postgres de produção nesta tarefa pra ver a linha crua do pedido reportado. Se depois de ir ao ar a tarifa de algum pedido continuar errada (ou passar a zerar uma comissão real por coincidência), ver `known-bugs.md`.
- **Extraída pra `CONCILIACAO_TARIFA_LATERAL`** (constante SQL exportada de `vendaMargem.js`) porque a mesma subquery vivia duplicada em 4 arquivos (`vendaMargem.js`, `routes/api.js` × 2 — `/vendas/detalhado` totais e `/pedidos/:id/detalhes` —, `reports.js` — `getMargemPorLoja`, usada por `/vendas/margem` e o fechamento diário do worker) — corrigir só 1 dos 4 teria deixado os outros 3 com o bug, gerando números diferentes de tarifa pra mesma venda em telas diferentes (mesmo risco já documentado pra `imposto_flex_ativo`, ver seção abaixo).

## Margem — faixas de cor por MC% (`margemTier()`, `bi-vendas.html`)

> Pedido explícito do usuário: o badge "Margem" do card (e o KPI "MARGEM"/"MC %" do topo) deixou de ser um binário verde/vermelho e virou 6 faixas — quanto maior a MC%, mais "quente" o verde; abaixo de 0% fica progressivamente mais vermelho.

| Faixa | Cor |
|---|---|
| ≥ 20% | Verde escuro |
| 15% – 19% | Verde (mesma cor que já existia antes desta mudança, `rgb(63,185,80)`) |
| 10% – 14% | Amarelo escuro |
| 5% – 9% | Laranja |
| 0% – 4% | Vermelho (mesma cor que já existia antes, `rgb(248,113,113)`) |
| < 0% | Vermelho escuro |

`margemTier(pct)` devolve `{min, rgb}` da 1ª faixa cuja `min` o percentual atinge (lista ordenada da maior pra menor, `Array.find`) — cor aplicada inline (`rgba(...)` pro fundo/borda do badge, `rgb(...)` pro texto), não mais via classe CSS `.neg`. Usado tanto no badge de Margem de cada card quanto nos KPIs agregados "MARGEM"/"MC %" do topo da página (mesma faixa, calculada sobre `SUMMARY.mc_pct`) — critério único em todo `bi-vendas.html`.

## Tarifa — edição manual por pedido (`orders.tarifa_manual`, v84)

> Pedido explícito do usuário: "se não resolver [a correção automática acima], coloque um botão para editar manualmente a tarifa" — escape hatch pra qualquer divergência que `CONCILIACAO_TARIFA_LATERAL` não cubra (formato de dados diferente do hipotetizado, ajuste manual do Mercado Pago, etc.).

- **Maior precedência de todas as fontes**: `tarifa_manual` vence Conciliação/`ml_payments`/`ml_fee` em TODOS os 4 lugares que calculam tarifa (`calcularMargemLinha`/`VENDA_DETALHE_SELECT`, o card de totais de `/vendas/detalhado`, `/pedidos/:id/detalhes`, `getMargemPorLoja`) — mesmo raciocínio de não deixar telas diferentes mostrarem tarifa diferente pra mesma venda (ver seção acima). `fonte_taxa`/`fonte` ganha o valor `'manual'` nos 3 lugares que já expõem essa informação.
- **Por PEDIDO, não por anúncio** — diferente do custo (`items.cost`, edita todos os cards daquele MLB de uma vez), a tarifa é específica de cada venda (frete/logística/promoção podem variar pedido a pedido), então editar um card nunca afeta outro.
- **`tarifa_manual=NULL` (padrão)** = sem edição, usa o cálculo automático de sempre (Conciliação → `ml_payments` → `ml_fee`). Botão "desfazer" (só aparece quando `fonte_taxa==='manual'`) manda `tarifa: null` explícito pro backend, que limpa `tarifa_manual`/`tarifa_manual_by`/`tarifa_manual_at` e volta pro cálculo automático — nunca precisa adivinhar o valor "de antes".
- **UI** (`bi-vendas.html`, card "Resumo por Venda"): botão ✏️ ao lado de "Tarifa" abre um input inline (mesmo padrão visual do editor de custo já existente), salva via `PATCH /api/vendas/:orderId/tarifa`, e a linha volta **recalculada pelo backend** (nunca um recálculo no cliente, ao contrário do custo — que só muda 1 termo simples; tarifa muda a `fonte_taxa` inteira). Card com tarifa manual mostra "editado manualmente" abaixo do valor.
- **Validado contra um Postgres real**: a `VENDA_DETALHE_SELECT` completa (string real do módulo, não uma reimplementação) rodou contra um schema réplica das colunas usadas, confirmando que `tarifa_manual` vence a Conciliação mesmo quando esta tem dado disponível.

## Frete do vendedor — edição manual por pedido (`orders.frete_vendedor_manual`, v86)

> Pedido explícito do usuário, mesmo escape hatch da tarifa acima: "o frete do vendedor também pode ser alterado" (referindo-se ao campo "Frete vend." do card "Resumo por Venda").

- **Precedência PRÓPRIA, independente da tarifa** — `frete_vendedor_manual` e `tarifa_manual` são colunas/edições separadas; editar o frete de um pedido não mexe na fonte da tarifa dele, e vice-versa (podem inclusive vir de fontes diferentes: tarifa automática + frete editado, ou o contrário).
- **Vence TUDO, inclusive a substituição do custo motoboy Flex** (`frete_motoboy_ativo`, v85) — é o mesmo tipo de escape hatch: se a Conciliação, o `ml_payments`, o `shipping_seller_cost` OU o valor fixo de motoboy estiverem errados pra um pedido específico, a edição manual é a fonte de verdade final. Quando aplicada numa venda Flex, o indicador 🛵 (que sinaliza "veio do motoboy") **não aparece** — o valor mostrado é o editado, não o calculado.
- **Replicada nos mesmos 4 lugares que calculam frete_vendedor** (mesma disciplina de `tarifa_manual`/`frete_motoboy`): `calcularMargemLinha`/`VENDA_DETALHE_SELECT` (`vendaMargem.js`), o card de totais de `/vendas/detalhado`, `/pedidos/:id/detalhes`, `getMargemPorLoja` (`reports.js`). Novo campo `fonte_frete` (`'manual'`\|`'conciliacao'`\|`'pagamento'`\|`'pedido'`) — espelha `fonte_taxa`, mas pro frete.
- **`frete_vendedor_manual=NULL` (padrão)** = sem edição, cálculo automático de sempre. **`=0` é uma edição válida** (frete grátis de verdade decidido pelo vendedor), nunca confundido com "sem edição" — o código sempre checa `!= null`, nunca truthiness do valor.
- **Por PEDIDO, não por anúncio** — mesmo raciocínio de `tarifa_manual`: frete varia por venda (motoboy, distância, promoção), editar um card nunca afeta outro.
- **UI** (`bi-vendas.html`): botão ✏️ ao lado de "Frete vend." (mesmo padrão visual/interação da tarifa — input inline, `PATCH /api/vendas/:orderId/frete`, linha recalculada pelo backend, "editado manualmente" abaixo do valor, botão de desfazer que manda `frete_vendedor: null`).
- **Validado contra um Postgres real**: `VENDA_DETALHE_SELECT` completa e o SQL de totais de `/vendas/detalhado`/`getMargemPorLoja` (strings reais dos módulos) rodaram contra um schema réplica, confirmando que a edição vence Conciliação/`shipping_seller_cost`/motoboy em todos os 4 pontos.

## Imposto — vendas Flex isentas por padrão (flag geral `imposto_flex_ativo`)

> Pedido explícito do usuário: vendas por **Mercado Envios Flex** (`orders.shipping_type='self_service'`) não têm nota fiscal emitida, então por padrão elas não devem entrar com imposto em nenhum cálculo de margem.

- **Flag GERAL, não por loja** — `app_config.key='imposto_flex_ativo'` (`'true'`/ausente-ou-qualquer-outro-valor = false), mesmo padrão key/value já usado por `tg_*`/`email_*`. **Padrão do sistema = desligada** (imposto NÃO cobrado em Flex) — pedido explícito ("por padrão não deve calcular"). `GET`/`PATCH /api/config/imposto-flex`.
- **Onde a flag é respeitada**: só nos consumidores de `calcularMargemLinha`/`VENDA_DETALHE_SELECT` (`server/src/vendaMargem.js`, fonte única da fórmula de margem por pedido) — `GET /api/vendas/detalhado` (Resumo por Venda, linhas E o card de totais agregados em SQL própria), `GET /api/bi/margem*` (Inteligência de Margem: Visão Geral, Produtos, Portfólio, Frete, Estoque, Ações, drill-down por SKU), `GET /api/bi/rankeamento` (Vendas por Estágio) e `POST /api/vendas/:orderId/atualizar`/`financeReconciliationJob`.
- **Fórmula**: `imposto = (shipping_type==='self_service' && !imposto_flex_ativo) ? 0 : total_amount × imposto_pct/100`. Só o termo `imposto` muda — tarifa/frete/custo continuam exatamente iguais pra Flex, a margem simplesmente fica maior por não descontar um imposto que não existe de verdade.
- **`buscarImpostoFlexAtivo()` lida 1x por request** (não por linha) e passada como 2º parâmetro pra `calcularMargemLinha(row, impostoFlexAtivo)` — evita 1 query de config por pedido.
- **NÃO estendida a outros cálculos de imposto do sistema** (`GET /api/vendas/hoje`, `/vendas/hoje-vs-ontem`, `/pedidos/:id/detalhes`, relatórios de `reports.js`, `/vendas/margem`/`lojas.html`) — essas rotas calculam imposto direto em SQL própria, sem passar por `calcularMargemLinha`. Decisão explícita do usuário de não estender a flag pra lá nesta tarefa (perguntado e confirmado) — ver `known-bugs.md` pro risco de números diferentes de imposto/lucro pra mesma venda em telas diferentes.
- **UI**: checkbox "cobrar imposto em vendas Flex" em `bi-vendas.html` (Resumo por Venda) — lida no carregamento (`GET`), grava e recarrega a lista ao mudar (`PATCH`). Não existe controle equivalente nas páginas de Inteligência de Margem (a flag é a mesma, só o ponto de edição é único).

## Priorização de reposição (`prioridade_score`, `bi-margem-estoque.html`)

> 100% client-side (`calcularPrioridade()`), não é um campo do backend — o payload de `GET /api/bi/margem` já traz `dias_estoque`/`mc_pct`/`venda_dia`/`custo_unitario` por SKU, suficiente pra calcular no cliente sem round-trip. Objetivo explícito do usuário: "um produto de margem ruim não deve furar a fila só por estar com estoque baixo" — dias restantes sozinho (ordenação padrão da tabela) não captura isso.

- **3 componentes, pesos fixos**: urgência 50% + margem 30% + velocidade de venda 20%.
- **Urgência e margem usam ESCALA ABSOLUTA** (`escalaLinear`, mesmo padrão de `scoreRentabilidade`/`scoreCrescimento` da Saúde do Negócio acima), não percentil dentro do conjunto de SKUs do período. Percentil foi a primeira tentativa e foi descartada por um teste (`bimargem-estoque-fase-e-test.js`): com poucos SKUs em ruptura no período (caso comum), o rank vira tudo-ou-nada — 2 itens = só posição 0 ou 1 — e uma diferença real de 1 dia de estoque (ex.: 2 dias vs. 3 dias) virava 50 pontos de score, o suficiente pra um produto de MC 5% furar a fila na frente de um de MC 60% só por ter 1 dia a menos de estoque. Escala absoluta não depende de quantos SKUs estão no conjunto.
  - **Urgência**: `escalaLinear(dias_estoque, 0, 100, 60, 0)` — 0 dias = 100 pontos, 60 dias = 0 pontos. O limite de 60 é o mesmo corte SAUDÁVEL/EXCESSO já usado pra `status_estoque` (não é uma constante nova). Só varia ~5–10pp entre um item de 2 dias e um de 7 dias (ambos dentro da faixa RUPTURA_IMINENTE), deixando margem decidir o desempate dentro da faixa urgente — que é exatamente o comportamento pedido.
  - **Margem**: `escalaLinear(mc_pct, MC_BAIXA=15, 0, MC_ALTA=30, 100)` — mesmos limiares de MC_BAIXA/MC_ALTA já usados na classificação de produto e na Saúde do Negócio, duplicados aqui (página estática sem import, mesma convenção já usada pra `fmtFreteLabel`/limiares de anomalia em `bi-margem-frete.html`).
  - **Velocidade**: continua por percentil dentro do conjunto — não existe threshold de negócio estabelecido pra venda/dia (varia demais por categoria/ticket), e é o componente de menor peso (20%).
- Produto sem `dias_estoque` (nunca vendeu no período, sem velocidade pra estimar) → `prioridade_score = null`, vai pro fim da lista quando ordenado por prioridade (nunca inventa um score).

## Saúde do Negócio (`saude`, `GET /api/bi/margem`)

> Card na Visão Geral (`bi-margem.html`). Score 0-100, **100% determinístico** (`calcularSaude()` em `routes/bi.js`) — 6 sub-scores de peso IGUAL (100/6 cada), nenhum passa por IA. Fórmulas/limiares abaixo são ajustáveis, não "verdade universal". Ordem de prioridade do próprio usuário — lucro > margem > eficiência > capital > crescimento > faturamento — por isso rentabilidade usa MC% (não faturamento) e crescimento usa a variação de MARGEM (não de faturamento).

- **Rentabilidade**: MC% do período, reaproveitando os limiares já existentes (MC_BAIXA=15/MC_ALTA=30). `≤0% → 0`; `0–15% → 0–50` (linear); `15–30% → 50–100` (linear); `≥30% → 100`.
- **Crescimento**: `cresc_margem_pct` (variação de LUCRO vs. período anterior, não de faturamento). `≤-20% → 0`; `-20%–0% → 0–50`; `0%–20% → 50–100`; `≥20% → 100`.
- **Eficiência logística**: `(frete do vendedor + tarifa) / faturamento` do período atual, agregado. `≤10% → 100`; `10–25% → 100–50`; `25–40% → 50–0`; `≥40% → 0`.
- **Saúde do estoque**: % dos anúncios com `dias_estoque` calculável (isto é, com venda/dia > 0 — exclui `SEM_VENDA_NO_PERIODO`/`ZERADO`, que não têm velocidade pra medir) que estão em `SAUDAVEL`. Sem nenhum anúncio aplicável → 100 (neutro, não penaliza por falta de dado).
- **Concentração de portfólio**: catálogo com ≤10 SKUs → 100 sempre (com poucos produtos, concentração alta é matematicamente inevitável, não é risco). Senão, usa `top10_pct_faturamento`: `≤50% → 100`; `50–80% → 100–40`; `>80% → 40–0` (mesmo corte de 80% da Curva ABC).
- **Eficiência comercial**: % do faturamento do período vindo de anúncios classificados ESTRELA/ALTA_MARGEM_BAIXO_VOLUME/NEUTRO (saudáveis) — o complemento é o % vindo de VOLUME_BAIXA_MARGEM/DESTRUIDOR_MARGEM/PREJUIZO (perigosos).
- **Score final** = média simples dos 6 sub-scores (arredondados). Sem peso maior pra nenhum — decisão consciente de simplicidade nesta primeira versão (ver `decisions.md`); recalibrar pesos é mudança de fórmula, não de arquitetura.
- **Explicação "Como cada score funciona"** (`bi-margem.html`, fim da página, pedido explícito do usuário): card com os 6 sub-scores listados do **pior pro melhor** (o que mais precisa de atenção primeiro), cada um com "o que mede" + faixas do score + uma dica de melhoria. As dicas são **sempre genéricas/de playbook** (ex.: "veja a aba Estoque & Ruptura", "reduza o custo do produto") — **nunca** uma causa específica inventada pra aquele período (mesmo princípio de nunca afirmar causa sem evidência já usado em toda a Inteligência de Margem); pra crescimento, a dica aponta pro card "Por que a margem mudou" (decomposição exata), em vez de adivinhar o motivo. Sub-score já em 100 mostra "✅ já está no máximo" no lugar da dica. 100% client-side (`SAUDE_SUB_EXPLICACAO`, `bi-margem.html`) — sem endpoint novo, só descreve em português o que `calcularSaude()` já calcula.

## "O que mudou" (`mudancas`, `GET /api/bi/margem`)

> Card na Visão Geral. 8 destaques determinísticos: maior alta/queda de faturamento, maior alta/queda de margem, maior alta de frete, maior alta de tarifa, maior alta/queda de pedidos — todos por SKU, comparando período atual vs. anterior (mesma duração).

- SKU que só existe num dos dois períodos entra com o lado ausente = 0 — um produto novo que começou a vender no período atual É, de fato, o "maior aumento de faturamento" válido (não é tratado como exceção).
- Se o maior delta de um campo for exatamente 0 (nada mudou), o card mostra "Sem mudança relevante" em vez de destacar um SKU aleatório com delta zero.
- Frete/tarifa só têm a direção "maior aumento" (pedido explícito do usuário) — o objetivo é alertar sobre alta de custo logístico, não comemorar queda.

## Ranking de impacto de frete/tarifa e anomalias (`bi-margem-frete.html`)

- **Ranking por produto**: 100% client-side sobre `DADOS.produtos` (já vem no payload de `/api/bi/margem`) — sem endpoint novo. `mc_antes` = MC% sem descontar tarifa/frete do vendedor (`(faturamento−custo−imposto)/faturamento`); `impacto_pp` = `mc_antes − mc_pct` (quantos pontos percentuais de margem frete+tarifa comeram, juntos). Ordenado por maior impacto (maior destruição de margem) por padrão, colunas clicáveis pra reordenar (client-side, mesmo padrão de `bi-margem-produtos.html`).
- **Anomalia de frete/tarifa**: compara o % de cada produto com a média do **próprio grupo** — frete% vs. média do mesmo tipo de logística (Full/Flex/Mercado Envios/Coleta), tarifa% vs. média da mesma conta. Nunca compara com a média GERAL (misturaria Full com Flex, que têm perfis de custo completamente diferentes, e geraria falso positivo). Flag só dispara com os dois critérios juntos: `valor > 1.5× a média do grupo` **e** `diferença > 3 pontos percentuais` — evita marcar como "anomalia" uma diferença de fração de ponto que é ruído, não sinal. Produto com faturamento 0 no período é ignorado do cálculo de médias e nunca recebe flag (divisão por zero).

## Drill-down de produto (`GET /api/bi/margem/produto/:itemId`, modal em `bi-margem-produtos.html`)

- **Série diária, não semanal** — diferente de `tendencia_semanal` (Visão Geral/tabela, 6 semanas), o modal de detalhe quer granularidade de dia pro gráfico e pra decomposição; janela padrão 60 dias (mínimo 60, mesmo que o filtro de período da tabela esteja em 7/14/30 — o drill-down sempre pede pelo menos 60 dias pra não ficar um gráfico com 2 pontos).
- **Decomposição em cascata** = a mesma fórmula de margem (`finance.md`) aplicada passo a passo: Venda → −Tarifa → −Frete do vendedor → −CMV → −Imposto → MC, somado no período inteiro (não por pedido individual).
- **Simulador de preço com % livre**: diferente das ações `REPRECIFICAR` (só 3 cenários fixos +3/+5/+10%), o modal deixa o analista digitar qualquer %. Calculado **100% no cliente** (sem round-trip) usando a mesma fórmula: `impacto = max(0, pct% × (faturamento − imposto − tarifa))` — tarifa/imposto escalam com o preço (são %), custo e frete do vendedor ficam fixos por unidade, volume constante. Precisa de `unit_price_atual`/`imposto_pct` do resumo do produto (únicos campos extras que a série de produto expõe além do que `produtos[]` já tem).
- **Ordenação de coluna na tabela de Produtos** é client-side (`SORT`/`aplicarOrdenacao`, `bi-margem-produtos.html`) — sem endpoint novo, já que os dados da página inteira (até milhares de linhas de portfólio) já vêm num único payload.
- **Modal de detalhe compartilhado** (`js/biMargemProdutoModal.js`): extraído de `bi-margem-produtos.html` na Fase C porque `bi-margem-portfolio.html` também precisava abrir o mesmo modal (clique num ponto da matriz) — nunca uma 2ª cópia da mesma lógica. O script se auto-instala (injeta HTML+CSS no `<body>`/`<head>` na primeira chamada) porque páginas estáticas sem build não têm como "incluir um componente" de outra forma; depende de `document.getElementById('imDays')`/`'imLoja'` (filtros da página que chamou) e da variável `DADOS` (`let` no topo do `<script>` de cada página — visível globalmente entre `<script>` clássicos do mesmo documento, não precisa de `window.DADOS`).

## Matriz de portfólio e cenário de mix (`bi-margem-portfolio.html`)

- **Matriz** (scatter/bubble, Chart.js): eixo X = volume (unidades vendidas, `qtd`), eixo Y = MC%, raio do ponto = `4 + sqrt(faturamento/faturamentoMáximo)×16` (proporcional à raiz do faturamento, não linear — evita que 1 produto muito maior que os outros esmague visualmente o resto). Cor por classificação (mesma paleta da tabela de Produtos). Clicar num ponto abre o modal de detalhe compartilhado (acima).
- **Cenário de mix** (`renderCenarioMix()`, 100% client-side sobre `DADOS.produtos` já carregado — sem endpoint novo): simula deslocar N pontos percentuais do faturamento TOTAL de anúncios com MC < 15% pra anúncios com MC ≥ 30%, mantendo:
  - faturamento total constante;
  - a MC% média de cada grupo (alta/baixa margem) constante — só a PARTICIPAÇÃO de cada grupo no faturamento muda;
  - o grupo "resto" (MC entre 15% e 30%) intocado.
  - **Limitado ao que hoje existe em baixa margem** — pedir 50 p.p. de deslocamento quando só há 27,8% do faturamento em baixa margem usa 27,8% (não inventa faturamento negativo) e mostra aviso explícito de que o limite foi aplicado.
  - Premissa sempre visível na tela — é simulação, não previsão (mesmo princípio de "nunca inventar número" das ações recomendadas).

## Reconciliação automática de frete/tarifa (`financeReconciliationJob`, v82)

> Fonte de verdade dos critérios de "pendente" e "confirmado". Código em `server/src/financeService.js` (serviço, compartilhado com o botão manual) e `server/src/worker.js` (job, a cada 10min). Ver `workers.md` pra cadência/circuit-breaker e `api.md` pro endpoint manual.

- **"Pendente" = `orders.finance_synced = false`**, nunca `ml_fee = 0` ou `shipping_seller_cost = 0`. As duas colunas numéricas já nascem com `DEFAULT 0` desde sempre — 0 não distingue "a API confirmou que é zero" de "ninguém perguntou pra API ainda". `finance_synced` é o marcador dedicado (v82), só vira `true` depois de uma chamada real confirmando os dois lados.
- **"Confirmado" por lado, não em bloco**:
  - **Frete do vendedor**: confirmado quando `/shipments/:id/costs` responde com sucesso (o valor de `senders[].cost` é salvo, **mesmo que seja 0** — frete grátis de verdade é um resultado válido). Pedido **sem** `shipping.id` nenhum (sem envio associado) conta como frete **não aplicável** — confirmado sem chamar a API, não fica pendente esperando um envio que talvez nunca exista.
  - **Tarifa**: confirmada quando existe `order.payments[0].id` **e** `/collections/:id` responde com sucesso (upsert em `ml_payments`). Pedido **sem** pagamento registrado ainda no `/orders/:id` fica pendente — não é erro, só significa "o pagamento ainda não chegou", tenta de novo na próxima janela.
  - `finance_synced = frete confirmado AND tarifa confirmada`. Confirmar só 1 dos 2 não marca como sincronizado.
- **Nunca usar `gross_amount` nem o custo do `receiver`** de `/shipments/:id/costs` como frete do vendedor — só `senders[].cost` (somado se vier array). `gross_amount` é o frete total da etiqueta; `receiver.cost` é o que o comprador paga.
- **Idempotência**: toda atualização é `SET valor = <confirmado pela API>`, nunca `valor = valor + <novo>`. Rodar o job (ou o botão) 2× seguidas no mesmo pedido dá o mesmo resultado final — não duplica tarifa nem frete. O upsert de `ml_payments` é `ON CONFLICT (payment_id) DO UPDATE`, mesma garantia.
- **Backoff exponencial por tentativa**: `finance_sync_attempts` reseta a `0` em todo sucesso (`finance_synced=true`) e incrementa em toda tentativa que não confirmou os dois lados (erro OU confirmação parcial). A query do job só pega pedidos com `last_finance_sync_at IS NULL OR last_finance_sync_at < now() - LEAST(2^tentativas, 1440) minutos` — 1ª tentativa imediata, depois 2min, 4min, 8min... até um teto de 24h. Evita bater sem parar num pedido que genuinamente nunca vai ter tarifa (ex.: pagamento cancelado antes de aprovar). **Exceção v172 (pedido do usuário): venda criada HOJE (fuso SP) não tem backoff** — é reconsultada a cada rodada de 10 min até confirmar (antes, depois de algumas tentativas sem envio/pagamento pronto, ficava horas sem atualizar e o usuário clicava no 🔄 de cada card). Custo: até 3 chamadas à API por venda pendente de hoje a cada 10 min, limitado pelo `LIMIT 50` e pelo circuit breaker por loja; no dia seguinte volta ao backoff normal.
- **Prioridade**: pedidos das últimas 24h antes de pedidos mais antigos (mesmo critério dentro de cada grupo: mais antigo primeiro) — o dashboard olha mais pra vendas recentes, mas o backlog antigo também é processado, só depois.
- **Lote de 50 por execução, a cada 10 min** — 300/hora de teto, suficiente pra não deixar backlog crescer sem virar uma rajada de chamadas à API.

## Vendas por Estágio — integração Rankeamento × Inteligência de Negócio (`GET /api/bi/rankeamento`, `bi-rankeamento.html`)

> Fonte de verdade dos estágios continua sendo `ranking_ads` (módulo Rankeamento, `rankeamento.md`) — esta tela só LÊ, nunca cria/edita estágio. Mesma fórmula de margem do resto do BI (`finance.md`).

- **Estágio da venda = estágio ATUAL do anúncio, sempre — nunca uma reconstrução histórica.** `ranking_ads` só guarda o timestamp de ENTRADA na fase atual (`started_at`/`ranqueado_em`/`monitoramento_started_at`/`recuperacao_started_at`); voltar pra `rankeando` **limpa** esses carimbos (`rankeamento.md`). Não existe log de "estágio em cada instante" no banco — reconstruir a partir dos 4 timestamps seria ERRADO pra qualquer anúncio que já ciclou mais de uma vez (o carimbo da fase anterior já foi apagado). Por isso: uma venda de 20 dias atrás aparece com o estágio de HOJE do anúncio, não o de quando foi vendida — decisão consciente pra não inventar histórico que o banco não tem (ver `decisions.md`).
- **Vínculo venda→estágio**: `orders.item_id` → `ranking_ads.ml_id` (direto) OU `ranking_ad_links.ml_id` → `ranking_ad_links.ranking_ad_id` → `ranking_ads.id` (vínculo de catálogo, mesma regra de `rankeamento.md` "Vínculo tradicional ↔ catálogo"). Função única `ranking.buscarFasePorItemIds()`, usada tanto pela tag em `bi-vendas.html` quanto pelo agregado desta tela — nunca 2 cópias do join.
- **`sem_rankeamento`** é um bucket próprio (não um erro nem um item descartado) — a maioria dos anúncios do catálogo nunca foi marcada no módulo Rankeamento (ele é opt-in). Fica de fora dos "4 blocos de estágio" (não é um estágio de processo) mas aparece na tabela de comparação completa, pra os totais não mentirem.
- **Comparação "hoje vs. média 7 dias"** usa os **últimos 7 dias FECHADOS** (hoje−7 até ontem), não incluindo hoje (parcial/em andamento) — evita comparar um dia incompleto com uma média que o inclui.
- **Conversão** (`conversao_pct` = pedidos ÷ visitas do bucket) usa `item_visits` (dado real, diário, por item) — **`null` quando não há visita cadastrada pro bucket, nunca `0` forçado** (0% de conversão é uma afirmação falsa quando na verdade não há dado). Frontend mostra "Dados insuficientes".
- **Fora do padrão** (`produtos_por_estagio[].fora_do_padrao`): só calculado com **≥3 anúncios no mesmo estágio** (amostra menor não dá média confiável). `'abaixo'` = pedidos ≤ 40% da média do estágio; `'acima'` = pedidos ≥ 200% da média. Limiares fixos, documentados aqui, ajustáveis.
- **Recuperação — antes × depois**: só anúncios ATUALMENTE em `fase='recuperacao'`, usando o ÚNICO carimbo confiável (`recuperacao_started_at`). "Antes" = vendas nos 14 dias fechados imediatamente anteriores à entrada, convertido em vendas/dia (÷14). "Depois" = vendas desde a entrada, convertido em vendas/dia (÷dias decorridos, mínimo 1). Janelas de tamanho diferente por design — comparar vendas/dia (taxa), não total bruto, é o que torna os dois lados comparáveis. **Linguagem sempre de efeito OBSERVADO, nunca causal** ("vendas/dia foram de X pra Y depois de entrar em recuperação" — nunca "a recuperação causou X") — mesmo princípio de `§14`/`§15` do pedido original.
- **Score por estágio** (`visao_executiva.score`): reusa as MESMAS funções de sub-score da Saúde do Negócio (`scoreRentabilidade`/`scoreCrescimento`/`percentil`, `routes/bi.js`) — nunca uma 2ª fórmula. 4 sub-scores de peso igual: volume (percentil de pedidos entre os 4 estágios), rentabilidade (MC%), crescimento (variação de faturamento vs. média 7d), estabilidade (% de dias do período com pelo menos 1 venda naquele estágio). Só os 4 estágios reais entram no ranking de score — `sem_rankeamento` não é um estágio de processo.
- **Insights automáticos são texto templated determinístico**, não LLM — mesmo princípio das ações recomendadas de margem: nunca inventar causa, só descrever o que os números já mostram (estágio líder, maior alta/queda vs. média 7d, MC acima da média geral).
- **Filtro de período: `days` (7/14/30/60/90), "Hoje" ou personalizado** (`date_from`/`date_to`) — pedido explícito do usuário. "Hoje" **não precisa** de `date_from`/`date_to`: resolve sozinho com `days=1` (`periodoIni = hoje − 0 dias = hoje`), então não é tratado como um caso especial no backend. Personalizado segue o MESMO contrato de `computarMargem`/Fase A (`date_from`/`date_to` explícitos vencem `days`, duração real calculada do intervalo). **As janelas "hoje"/"ontem"/"7 dias fechados"** (usadas nas comparações `comparacao_ontem`/`comparacao_7d`/`resumo_hoje`) ficam **sempre ancoradas no dia real atual**, independente do período principal escolhido — navegar pra um período personalizado no passado não muda o que "hoje" significa nessas comparações (são sobre "como está indo agora", não sobre o fim do intervalo navegado).
- **Relatório em PDF (v88, `GET /api/bi/rankeamento/relatorio`)**: pedido explícito do usuário — comparar o período do filtro selecionado com (1) o período **imediatamente anterior**, de mesma duração, e (2) a **mesma janela um mês atrás** (mesmos dias de início/fim, −1 mês — não "o mês calendário anterior inteiro"). Ex.: filtro "últimos 7 dias" (24-30/ago) compara com 17-23/ago (anterior) e 24-30/jul (mês passado). O período anterior é derivado da duração REAL do período atual (`periodo_atual.dias`), então funciona igual pra `days=N` e pra intervalo personalizado. A tabela de vendas por anúncio dentro de cada estágio é sempre do período ATUAL — comparar produto a produto entre 3 janelas diferentes não foi pedido e misturaria estoque/preço de datas diferentes sem contexto.

## Ações Recomendadas — feedback loop OBSERVADO, nunca causal (`business_insights.concluida_em`, v87)

> Pedido explícito do usuário. A tabela `business_insights` (v83) já persistia status/nota manuais mas ficou deliberadamente SEM feedback loop 3 vezes seguidas (Fase 2, Fase A, Fase F — ver `decisions.md`) pelo mesmo motivo: medir resultado real e atribuí-lo à ação afirmaria causalidade sobre uma variação que pode ter dezenas de outras causas (sazonalidade, concorrência, mudança de custo) — proibido pela própria especificação original. A saída (já usada em `rankeamento.md` pro antes×depois de Recuperação): mostrar o efeito OBSERVADO, com a linguagem deixando claro que não é prova de causa.

- **`concluida_em`** (nova coluna) é só um CARIMBO de quando a ação entrou em `status='concluida'` — nunca um valor calculado/congelado. Some (`NULL`) sempre que o status sai de `'concluida'` de novo — reabrir e concluir depois começa uma janela de medição NOVA, não reaproveita a antiga. Reenviar `status='concluida'` enquanto já está concluída (ex.: só editando a nota) **não reseta** o carimbo — só a transição PRA `'concluida'` grava `now()` (`CASE WHEN EXCLUDED.status='concluida' AND business_insights.status IS DISTINCT FROM 'concluida' THEN now() ...` no upsert de `PATCH /margem/acoes-status`).
- **`GET /api/bi/margem/acoes-feedback`** (1 request em lote pra tela toda, não N por ação) calcula, pra cada ação `concluida` com carimbo: "antes" = 14 dias fechados imediatamente ANTES de `concluida_em`; "depois" = desde `concluida_em` até agora. **Mesma janela/taxa-por-dia de Recuperação** (`vendas_dia_antes`/`vendas_dia_depois` em `rankeamento.md`) — antes sempre ÷14, depois ÷dias reais decorridos (mínimo 1) — janelas de tamanho diferente, comparar taxa (não total bruto) é o que torna os dois lados comparáveis. Reusa `VENDA_DETALHE_SELECT`/`calcularMargemLinha` (nunca uma 2ª fórmula de margem) — nada é recalculado/persistido como "verdade" além do carimbo em si.
- **UI** (`bi-margem-acoes.html`): bloco "Efeito observado desde a conclusão (data, há N dias)" aparece só em cards com `status='concluida'` **e** dado de feedback disponível (ação concluída há pouco tempo, sem pedido "depois" ainda, simplesmente não mostra o bloco — nunca inventa número). 3 métricas: Faturamento/dia e Margem/dia (variação relativa %, seta verde/vermelha), MC% (diferença em **pontos percentuais**, não variação relativa — 20%→30% é "+10pp", nunca "+50%", que seria a leitura errada de "quanto a % mudou em %"). Texto obrigatório "NÃO é causalidade garantida — outras coisas também mudam nesse intervalo", mesma disciplina de linguagem do antes×depois de Recuperação.

## Análise da IA — cache de 30min por filtro (`POST /api/bi/margem/narrativa`, v87)

> Pedido explícito do usuário: "hoje todo clique chama o LLM de novo mesmo sem nada ter mudado no período" — a narrativa é sobre padrão do PERÍODO (causa raiz, resumo executivo), não sensível ao segundo mais recente.

- **Chave de cache** = `days`+`store_id`+`category_id`+`date_from`+`date_to` (os mesmos parâmetros de `parseMargemParams`) — clicar de novo com o MESMO filtro dentro do TTL devolve a resposta idêntica (inclusive o `gerado_em` original) sem chamar o LLM de novo. Filtro diferente é sempre um cache MISS novo.
- **TTL 30min, só por tempo — sem invalidação por evento**, mesmo padrão já usado em `/vendas/detalhado`/`/vendas/margem` (ver `redis.md`/`decisions.md`): invalidar em todo `order_updated` seria frequente demais pro benefício, e a narrativa não precisa de frescor ao segundo.
- **Erro do LLM nunca fica em cache** — o helper `cached()` (`server/src/db/cached.js`, extraído de `routes/api.js` quando `routes/bi.js` virou o 2º consumidor) só grava no Redis depois que a função passada roda com sucesso; uma exceção propaga sem nunca chamar `redis.set`.
- **Resposta traz `cache: 'hit'|'miss'` e `gerado_em`** — a UI (`bi-margem.html`) mostra uma linha discreta "Resultado em cache — gerada há N min" ou "Análise gerada agora", só transparência visual, o botão funciona igual dos dois jeitos.

## Inteligência de Vendas — Curva ABC, Logística, Afiliado e Alerta de Queda (`biVendas.js`, v115.13)

- **Curva ABC**: mesmo limiar de `GET /api/comparativos/curva-abc` (Operacional) — produtos ordenados por faturamento desc, % acumulado `≤80% → A`, `≤95% → B`, senão `C`. Só muda a fonte (`sales_entries_detail`, todos os marketplaces) — nunca um 2º limiar.
- **Logística com melhor margem líquida**: agrupa pelo campo `logistica` cru do Metrizap (não normaliza nomes entre marketplaces — `self_service` do ML e `Shopee Xpress` aparecem como linhas separadas). Margem = soma do `lucro` já gravado por venda ÷ faturamento; `frete_vendedor` negativo (reembolso de frete maior que o custo, comum em `self_service`) é dado real, não erro.
- **Custo de afiliado**: `comissao_afiliado` já é descontado do `lucro` gravado por venda (ver `finance.md`) — a aba só expõe o valor e o `% do faturamento`; a margem mostrada já é líquida do afiliado. Só lista produtos com comissão > 0.
- **Alerta de queda por produto**: dispara quando `cresc_pct ≤ -40%` **e** `faturamento_anterior ≥ R$100` (`QUEDA_PRODUTO_ALERTA_PCT`/`QUEDA_PRODUTO_FATURAMENTO_MIN`, `biVendas.js`). 40% = mesmo limiar de "queda grande" já usado no Rankeamento (visitas −40%+); o piso de R$100 evita alertar produto que vendia 1 unidade e passou a vender 0 (mesmo racional da amostra mínima de `checkTaxaDevolucaoAlta`). Produto **sem venda no período anterior** (`cresc_pct = null`) nunca alerta. Produto que **parou de vender** (vendeu no anterior, zero no atual) **entra** com −100% — a comparação usa a união dos produtos dos dois períodos, não só os do atual. Na tela, a comparação é o filtro escolhido vs. o período anterior de mesma duração; no Telegram (06:25), é fixo 7 dias vs. 7 dias anteriores.
- **Fonte única = detalhe do Metrizap, sem canceladas** (v115.14): toda a Inteligência de Vendas lê `sales_entries_detail` (a mesma tabela da tela Vendas Detalhadas, gravada pelo import Metrizap) e **exclui vendas com "Situação" contendo "cancel"** — mesma regra `/cancel/i` que o import já usa pra montar o agregado diário de `sales_entries`. Devolução parcial continua contando (é venda com lucro próprio). Único número que não vem do detalhe: **Ads**, que não existe na planilha Metrizap — é digitado no modal do próprio import e gravado por dia+loja em `sales_entries.ads_ml`.
- **Lucro na Inteligência de Vendas = depois do Ads** (v115.15): KPI de Lucro, tabela Vendas por Loja e modal dia a dia mostram `Σ lucro por venda − Ads` (mesmo critério do painel do Metrizap e da Margem de Contribuição de Vendas & Custos, que já descontavam Ads). Por produto e por logística o lucro é **antes** do Ads, porque Ads só existe por dia+loja — rotulado "s/ Ads" na tela, nunca rateado.
- **Reimportar planilha Metrizap não zera ADS/Outros** (v115.16): no modal de confirmação do import (Vendas & Custos), dia que já existe em `sales_entries` vem com `ads_ml`/`outros` pré-preenchidos com o valor gravado — antes vinham 0 e, como o import substitui o dia, reimportar apagava o ADS/Outros digitado à mão. Dia novo continua em 0.
- **Recorrentes do Financeiro — valor ao gerar** (v115.18/19): a dívida gerada nasce com o valor do cadastro do recorrente; sem valor no cadastro, com o último valor > 0 já lançado dele; **Flex sempre R$0** ("valor a confirmar" — o valor do Flex só se sabe depois). Cadastro novo exige valor (exceto Flex).
- **Princípio de Pareto (Inteligência de Vendas, v115.23)**: conjunto Pareto = menor grupo de anúncios, em ordem decrescente de faturamento, cujo acumulado **atinge ou passa** de 80% — o anúncio que cruza 80% entra (o resultado real fica acima de 80%, sem cortar). Curva ABC é outra regra (A = acumulado ≤ 80%) e continua igual. Base = faturamento Metrizap sem canceladas, por anúncio (loja + `item_id`), só anúncios com faturamento > 0; venda duplicada entre lojas conta 1x; faturamento do Vendas & Custos sem detalhe por venda não tem anúncio e fica fora (sinalizado na tela).

## Alerta "importação Metrizap pendente" (v116, `importacaoMetrizap.js`, Telegram 19:00)

- **Janela**: últimos 30 dias até **ontem** (data de Brasília). Hoje nunca é cobrado.
- **Dia não importado** = dia **depois do último dia importado** daquela loja (resumo OU detalhe) até ontem. **Buraco no meio** do período (loja com dia sem nenhum lançamento entre dois dias importados) **não** é cobrado: loja pequena (ex.: SHOPEE R SOUZA, 1–5 vendas/dia) tem dia sem venda de verdade, e um alerta que nunca some vira ruído. Consequência aceita: se a loja não vendeu nos últimos dias, aparece até a próxima venda importada — a mensagem diz "se a loja não vendeu no dia, pode ignorar".
- **Falta detalhe** = resumo diário (`sales_entries.gross_revenue`) maior que a soma do detalhe (`sales_entries_detail.faturamento`, sem canceladas) da loja no dia, diferença ≥ R$0,05. **Detalhe maior que o resumo** = o contrário (venda duplicada entre lojas ou resumo desatualizado). Só a partir do **1º dia com detalhe importado** (o detalhe por venda começou em 01/10/2026; antes disso todo dia viraria "falta detalhe").
- Só lojas **ativas** em `stores` (Supabase). Sem pendência → nenhuma mensagem.

## Push "Dívidas do Dia" (v116, 07:00)

- Conteúdo = só o que **vence hoje** + **atrasadas** (mesmo critério da página: pendente com vencimento < hoje; fatura de cartão = parcelas pendentes do mês). Próximos dias não entram (a página mostra).
- Nada vencendo hoje e nada atrasado → **nenhuma** notificação (não manda "tudo em dia").
- Vai pra todos os aparelhos inscritos (`push_subscriptions`, tópico `dividas`) — quem ativou no sino da página.

## Aviso de pagamento e lembrete da noite — Dívidas do Dia (v116)

- **Aviso de pagamento** (Telegram, `tg_pagamentos`): sai a cada Pagar/desfazer feito **na página Dívidas do Dia** (a da responsável) — não na página Boletos (lá quem paga é o próprio dono). Inclui conta bancária escolhida, empresa, vencimento ("⚠️ estava atrasada" se venceu antes de hoje) e quanto ainda falta **de hoje** depois desse pagamento ("🎉 Todas as contas de hoje pagas!" quando zera). Sem throttle nem janela de silêncio: cada pagamento chega.
- **Lembrete das 19:00** (push + Telegram `tg_dividas_lembrete`): só quando ainda há conta que **vence hoje** pendente. Atrasadas sozinhas não disparam o lembrete (já vêm no push das 07:00); quando há conta de hoje, as atrasadas entram como complemento.

## Leitura de boleto pela câmera — como a dívida é reconhecida (v117, `js/boletoCodigo.js`)

- Ordem: (1) dívida com o **mesmo código** salvo em `codigo_barras` (exato); (2) a pagar, **sem código salvo**, com o **mesmo valor no centavo** e vencimento **até ±10 dias** do vencimento do código (sem vencimento no código — conta de consumo/imposto/PIX — vale qualquer data com o mesmo valor); (3) a pagar com **valor 0** ("valor a confirmar") vencendo **até ±3 dias**. Mais perto do vencimento primeiro. Compra-mãe de cartão (`tipo='cartao'`) nunca entra.
- **Já paga** com o mesmo código (ou mesmo valor e vencimento ±3 dias) aparece como aviso — evita pagar duas vezes.
- Vencimento do boleto bancário = fator de vencimento: base 07/10/1997; em 22/02/2025 o fator voltou a 1000 — dos dois ciclos possíveis vale a data mais perto de hoje. Fator 0 = sem vencimento.
- Código de barras lido pela câmera só é aceito com **2 leituras iguais seguidas** (o DV bancário junta os restos 0/10/11 em "1" e deixa passar erro raro); PIX vale na 1ª leitura (CRC16).

## Saldo da conta na janela de Pagar (v118, `server/src/saldoContas.js`)

- O Fluxo de Caixa **não serve** como saldo de conta: em 23/10/2026, 687 de 998 lançamentos (quase todas as entradas) estão **sem conta** — somando por conta, SICOOB daria −R$ 56 mil e SANTANDER −R$ 3,7 mil. Por isso o saldo parte do **saldo informado** por quem paga (o que aparece no app do banco).
- **Disponível = último informe − saídas + entradas** lançadas em `cash_flow_entries` **naquela conta** com `created_at` **depois** do informe (hora do lançamento, não `date` — o Pagar grava a saída com a data do vencimento). Pagamento desfeito apaga a saída → o valor volta sozinho.
- Aviso **"⚠️ Faltam R$ X nesta conta"** quando disponível − valor a pagar < 0. **Não bloqueia** (botão "Pagar mesmo assim") — pode haver limite/cheque especial ou entrada ainda não lançada.
- Informe com **mais de 24h** aparece como desatualizado ("⏰ atualize antes de pagar").

## Buy Box no Telegram — o que conta como mudança (v119, `buyboxMudancas.js` / `buyboxRelatorio.js`)

- Classificação = `js/buyboxStatus.js`, a MESMA do card do Rankeamento (regra "Monitor de Buy-Box" acima): ganhando = vencedor é o próprio anúncio; empatado = `sharing_first_place`; perdendo = há vencedor e não é você.
- **Mudança** (gera aviso): status mudou; **ou**, continuando perdendo/empatado, o **preço do vencedor** mudou (≥ R$0,01) ou **outro vendedor** virou o vencedor; **e/ou** o **seu preço** mudou. 1º sync de um anúncio **não** avisa (não há "antes").
- A detecção só acontece quando o Buy Box é consultado: 04:50, a cada 2h das 08 às 20h, webhook do ML (se chegar) e alocação no Rankeamento — mudança entre duas consultas aparece na consulta seguinte.
- Toda referência de anúncio no Telegram traz **loja + código MLB** (pedido do usuário: identificar o anúncio na hora).
- O Rankeamento continua com o próprio aviso "ganhou/perdeu o buy-box" (`tg_rankeamento`) para os anúncios alocados lá — pode duplicar com este; cada um desliga pela própria chave.

## IA Estrategista — regras do motor (`server/src/iaEstrategista.js`, v122)

> Estágio é sempre o ATUAL (mesma regra de Vendas por Estágio, acima). Período = N dias **fechados** (até ontem) vs N dias anteriores; janelas fixas 7/14/30 vs anteriores no detalhe. Margem = fórmula única (`finance.md`); **sem custo cadastrado (`items.cost_updated_at IS NULL`) a margem é `null`, nunca 0** — e o motor não emite nenhuma recomendação que dependa de margem (D, G, E, A). Conversão = pedidos ÷ visitas (`item_visits`), `null` sem visitas. ADS = campos digitados no card do Rankeamento (`ads_investido`/`roas`/`orcamento_diario`) — a margem do motor é **antes** do ADS (o custo de ADS não está por pedido).

- **Margens**: mínima/alvo do Analista Ecom (`analista_ecom_margem_minima`/`_alvo`, padrão 10%/20%; `items.margem_alvo_pct` por anúncio). "MC boa" = média das duas (15% no padrão).
- **Comparação com semelhantes**: mediana do MESMO estágio com **≥ 5 anúncios** (conversão: só anúncios com ≥ 100 visitas; MC: ≥ 3 pedidos); sem isso, mediana de todos os anúncios do Rankeamento (o grupo usado é dito no texto); sem isso, **nenhuma** comparação.
- **F Atenção ao estoque**: vende (venda/dia 30d > 0) e estoque 0 (crítico) ou cobertura < 15 dias (crítico < 7). Reposição sugerida = venda/dia × 30 − estoque. Cobertura < 30 dias **bloqueia** Escalar/Aumentar e gera "não aumentar ADS nem baixar preço até repor" (regra 3).
- **B Recuperar vendas**: pedidos do período anterior ≥ 4 e queda ≤ −30%. Causa: visitas −20%+ (exposição, comprovado); conversão −0,5 p.p.+ (oferta: comprovado + hipótese "preço/entrega"); Buy Box perdendo (comprovado, com preço p/ ganhar **e** a MC que ficaria — regra 2); sem sinal → hipótese.
- **G Reduzir investimento**: ADS ativo (investido ou orçamento > 0) e MC ≤ 0, ou ROAS informado < ROAS mínimo de equilíbrio (= 100 ÷ MC%).
- **D Melhorar rentabilidade**: ≥ 5 pedidos e MC% < mínima. Calcula preço p/ atingir a mínima (`(preço − margem/un) ÷ (1 − mínima)`, aprox., tarifa % não recalculada) e custo máximo de aquisição; frete > 12% do faturamento → revisar frete.
- **C Melhorar conversão**: ≥ 100 visitas e conversão < 60% da mediana comparável (comprovado) ou, sem referência, < 1% (hipótese; mesmo 1% do diagnóstico de Recuperação/Analista Ecom).
- **E Escalar**: MC ≥ "boa", ≥ 5 pedidos, crescimento ≥ +10% (base ≥ 3), conversão ≥ 90% da referência, sem G, e cobertura ≥ 30 dias. ADS +20% sempre com o ROAS mínimo citado (regra 1).
- **A Aumentar vendas**: MC ≥ "boa", conversão ok, sem queda, pedidos ≤ mediana comparável, estoque ok. Pouca visita vs mediana = comprovado; sem visitas = hipótese.
- **Dados insuficientes**: sem categoria e sem custo cadastrado em anúncio que vende — nunca rotulado "saudável".
- **Impacto** (R$/mês, sempre "estimativa"): B = perda de faturamento vs anterior; C = visitas × (conversão-alvo − atual) × ticket; D = faturamento × (mínima − MC); F = dias sem cobertura × venda/dia × preço (estoque 0 = faturamento 30d); E = 20% e A = 15% do faturamento; G = orçamento × 30 × (1 − ROAS/ROAS mín.). Normalizado pra 30 dias.
- **Prioridade 0–100** (separada da qualidade, cada parcela listada na tela): impacto relativo à carteira (até 35, escala log) + gravidade da categoria principal (até 30) + relevância no faturamento (até 15) + faturamento em queda ≥ 20% (até 10) + ação de baixo risco disponível (5) + custo não cadastrado em anúncio que vende (15); redutores: amostra pequena (< 3 pedidos nos 2 períodos, ×0,6) e custo ausente (×0,85). Faixas: 80–100 crítico, 60–79 alta, 40–59 oportunidade, 20–39 monitoramento, 0–19 saudável.
- **Qualidade 0–100**: média dos sub-scores disponíveis — MC (0 → alvo), tendência de pedidos (−50% → +30%), conversão vs referência (0,5× → 1,2×), cobertura de estoque (0 → 30 dias).
- **Plano**: até 6 ações, ordenadas por impacto × (1 risco baixo, 0,7 médio, 0,4 alto) — maior impacto e menor risco primeiro (regra 11).
- **Antes × depois** de ação concluída: 14 dias antes de `executada_em` × desde então, por dia — associação temporal, não causalidade (mesma regra das Ações Recomendadas).

## Tela Telegram — recorde do mês e saúde (v125)

- **Recorde do mês** = maior faturamento diário do mês corrente **antes de hoje** (fuso SP), mesma regra do placar (`orders`, sem cancelados, ML + Shopee, sem Amazon). Hoje passa esse valor → "NOVO RECORDE DO MÊS". No dia 1 não há com o que comparar (nada é mostrado).
- **Saúde**: worker ok = heartbeat < 120s (`HB_STALE_MS` de `health.js`); token vencido = loja ML com `token_expires_at` nulo ou vencido há > 5 min (o `tokenRefreshLoop` renova antes de vencer — vencido indica refresh falho/reconexão); última venda: só alerta das 8h às 22h (🟡 > 2h, 🔴 > 4h).


## Extrato Bancário (OFX)
- Saldo baixo: alerta quando o saldo no fim do dia fica < **R$ 5.000** (`SALDO_BAIXO`, `ofxAnalise.js`).
- Fora do padrão: saída > **3×** a mediana dos 3 meses anteriores da mesma contraparte (≥ 3 ocorrências).
- "Entre contas suas" e "Aplicação/resgate" não contam como entrada/saída. PIX/TED pra banco ou carteira digital vira "entre contas" automático e pede confirmação.
- Recorrente: mesma contraparte de saída em ≥ 3 dos últimos 4 meses. Detalhes em `extrato-ofx.md`.

## Clientes — o que cada número conta (v195)

- **Cliente** = `buyer_nickname` com pedido não cancelado (ML). Janela padrão 12 meses; loja do topo filtra tudo.
- **Novo este mês** = a **1ª compra da vida** do cliente (todo o histórico, na loja filtrada) caiu no mês corrente (fuso São Paulo). Com loja filtrada, quem já comprava em outra loja conta como novo NAQUELA loja.
- **Recorrente** = 2+ pedidos no período. No modal, "comprou em N dias diferentes" conta dias distintos (pacote de 3 itens no mesmo dia = 1 volta) e o intervalo é (última − 1ª) ÷ (N − 1).
- **Ticket médio** = faturamento ÷ pedidos (não média das médias).
- O ML não entrega telefone/e-mail/endereço completo do comprador — o modal fica em apelido, estado e histórico.

## Reativar clientes / Canal de transmissão do ML (v196)

Pedido do usuário: lembrar de mandar a lista de transmissão focando em quem não compra há 30+ dias. O "Canal de transmissão" é do próprio ML (comunicação pros **seguidores da loja**, feita no painel do vendedor); a API não expõe nem o canal nem a lista de seguidores (testado: `/users/:id/followers` → 404). Então o sistema **lembra e sugere**, não envia:
- **Sumido** = par (comprador, loja) cuja última compra não cancelada foi há **30+ dias** (janela de 365 dias) **e que fez pelo menos 3 compras naquela loja** (v196.3, pedido do usuário — "eliminar quem não fez no mínimo 3 compras"; configurável na aba, `transmissao_min_compras`). Faixas 30–60, 60–90, 90+. Por loja porque o canal é por loja (sumiu da A e compra na B = sumido pra A).
- **O que comunicar** = os 12 anúncios que mais clientes sumidos compravam (com status/estoque/promoção atuais) — base pra escolher produto/cupom da comunicação.
- **Lembrete** às 10:05 nos dias escolhidos (padrão seg e qui), por loja, só se houver sumidos e a loja não marcou envio hoje. Marcar "✅ Enviei hoje" grava quem/quando/o quê (`transmissao_envios`).
- O ML também tem "Cupom de recompra" automático pros seguidores que compraram nos últimos 120 dias (configurado no painel) — complementa, não substitui.

## Perfil do comprador (v197) — o que cada número significa

- **Horários/dias** no fuso de São Paulo, sobre os pedidos não cancelados. Turnos: madrugada 0–6h, manhã 6–12h, tarde 12–18h, noite 18–24h. Período do mês: início 1–10, meio 11–20, fim 21–31.
- **Ritmo** = intervalos entre **dias distintos** de compra; usa a **mediana** (não a média — uma volta muito atrasada não distorce). Regularidade pelo desvio relativo: < 0,35 regular, ≤ 0,8 variável, acima irregular (precisa de 3+ dias de compra).
- **Próxima compra esperada** = último dia de compra + mediana. **Situação**: atrasado se passou mais que max(15 dias, metade do ritmo); "quase na hora" se passou até isso; senão "no ritmo".
- **IA**: só quando o usuário pede (botão); a análise fica salva por comprador/escopo. A IA é instruída que o Canal de transmissão vai pra **todos os seguidores** (sem envio individual nem contato fora do ML) — a estratégia trata o comprador como representante de um grupo e diz quando/o que comunicar. O apelido do comprador não vai pra IA.

## Avisos de estoque depois de uma venda (v197.11)

Pedido do usuário: "muito log de rankeamento e estoque — mais resumido, e o estoque restante na venda". O "🛒 Nova venda!" já traz `📊 Estoque restante: N (⚠️ baixo / ⛔ esgotado + cobertura em dias)`. Por isso, quando o estoque de um anúncio **cai** e houve venda (não cancelada) dele nos **últimos 20 min**:
- o "📦 Estoque alterado X → Y" do Rankeamento (`ranking.onItemChange`) vai **só pra tela/linha do tempo** (`tgMode 'silent'`, `detail.por_venda=true`) — não sai no Telegram;
- o "⚠️ Estoque crítico!" (`tg_reposicao`, ≤ 5) **não** é enviado (o `stock_alert` da tela continua).
Continuam indo pro Telegram: **estoque zerado**, **reposição** (estoque subiu) e queda **sem** venda recente (ajuste manual, devolução etc.).

## Flex na reta final (v197.12)

Segunda a sábado, **11:30–12:15** (São Paulo): toda venda Flex que aparece na Tela Telegram buzina e o motoboy grita "Vendas Flex, já já tô aí!!!" — alerta sonoro pra despachar o Flex do dia. Fora dessa janela (e domingo) a venda Flex só passa a motinha com o bipe normal.

## Bloco padrão nas mensagens de estoque (v197.30)

Pedido do usuário: **toda alteração de estoque** no Telegram vem com vendas dos últimos 30/15/7 dias, quanto tempo o estoque dura e a projeção dos próximos 30 dias (`server/src/estoqueVendas.js`, testes `estoqueVendas.test.js`). Entra em: 🛒 Nova venda (logo abaixo do "📊 Estoque restante", substitui o antigo "· dá para ~N dias"), ⚠️ Estoque crítico, 🏷️ Alteração de Anúncio (só quando o campo estoque mudou), 📦 Estoque alterado do rankeamento (sempre — também na queda por venda, que só sai na Tela Telegram; v197.31) e 🔴 Estoque zerado no Full.
- **Formato** (v197.32, ajuste do usuário): linha divisória `━━━━━━━━━━━━━━` antes do bloco, uma linha por janela ("📅 Vendas 30 dias: N un" …), depois "⏳ Estoque dura" e "🔮 Próx. 30 dias" cada um na sua linha.
- **v197.50 (pedido do usuário)**: a linha "📅 Vendas 30 dias" saiu da mensagem — ficam 15 e 7 dias. O ritmo/projeção continuam usando as 3 janelas (30 d pesa 20%).
- **Vendas**: unidades (não pedidos), sem cancelados, do anúncio (venda de variação → só a variação, mesma regra do estoque restante).
- **Ritmo** = 0,5 × (7d ÷ 7) + 0,3 × (15d ÷ 15) + 0,2 × (30d ÷ 30) — pesa a tendência recente sem depender de um dia isolado. Anúncio com 1ª venda há menos de N dias divide cada janela pelos dias reais (não dilui anúncio novo).
- **Dura** = estoque ÷ ritmo (< 1 dia = "acaba hoje"; > 180 = "mais de 180 dias"). **Projeção 30 dias** = ritmo × 30; mostra "faltam ~X" quando a projeção passa do estoque, senão "estoque cobre". Sem venda em 30 dias → "estoque parado".
- 1 consulta ao Postgres por mensagem, nenhuma chamada à API do ML; erro na consulta → a mensagem sai sem o bloco.

- **📣 ADS no bloco de estoque (v197.37)**: depois da projeção, a linha do Product Ads do anúncio — campanha (ativa/⏸️ pausada), **gasto dos 7 dias fechados**, **média/dia = gasto ÷ 7**, ACOS, vendas atribuídas ao ADS e orçamento diário da campanha (`server/src/adsItem.js`). Loja sincronizada e anúncio fora do ADS → "📣 ADS: fora de campanha"; loja ainda não sincronizada → linha omitida.


## ADS Campanha ML — classificação, destaques e alertas (v197.38, `server/src/adsAnalise.js`, testado)

**Metas padrão** (editáveis na página, `app_config.ads_metas`): **ROAS meta 20** (pedido do usuário: "ROAS abaixo de 20 deve ter alerta") → **ACOS máximo 5%**; gasto mínimo p/ "sem resultado" R$ 20; alerta de CPC +30%; alerta de conversão −40%.
**Margem** = `margem_vendas_memoria` (custo, imposto, tarifa, frete reais por venda): MC% do anúncio no período; sem venda na memória → MC% dos últimos 60 dias; sem custo cadastrado → sem margem. **Lucro após ADS** (produto) = faturamento TOTAL do anúncio × MC% − investimento. **Lucro estimado da campanha** = Σ (faturamento ATRIBUÍDO de cada anúncio × MC% dele) − investimento (anúncio sem margem: o gasto conta inteiro contra). **ACOS de equilíbrio = MC%**.
**Classes** (nessa ordem): sem gasto → **SEM_GASTO**; gasto ≥ mínimo e 0 venda → **SEM RESULTADO**; com margem (cobertura ≥ 50% do faturamento atribuído) e (ACOS > MC% ou lucro < 0) → **PREJUÍZO** (mesmo com ROAS alto); ROAS ≥ meta, ACOS ≤ min(ACOS máx., 60% da MC%), vendas ≥ max(3, dias/3) e lucro > 0 → **ESCALA**; investimento ≥ 10% do total ou ≥ R$ 100 e (ROAS < meta ou ACOS > máx.) → **OTIMIZAR**; resto → **MANTER**.
**Destaques de produto**: eficiente (≥ 3 vendas e ROAS ≥ 2× meta) · gasta muito/vende pouco (investimento ≥ max(mínimo, p75) e ≤ 1 venda) · muita impressão/pouco clique (≥ 1.000 impressões, CTR < 0,3%) · muito clique/pouca venda (≥ 50 cliques, conversão < 1%) · ROAS bom/margem ruim (ROAS ≥ meta e ACOS > MC% ou lucro < 0) · prejuízo após ADS.
**Alertas** (7 dias fechados × 7 anteriores): acima do orçamento (gasto de ontem > 110% do diário) · sem vendas (gasto ≥ mínimo, 0 venda) · **ROAS abaixo da meta** (um alerta só, com o ACOS no texto — ROAS 20 = ACOS 5%; "ACOS acima do limite" só aparece sozinho se as metas não baterem) · CPC subiu > 30% (≥ 30 cliques) · conversão caiu > 40% (≥ 50 cliques) · produto com lucro após ADS negativo (gasto ≥ mínimo). Telegram 08:55 (`tg_ads`, até 15 por mensagem).

## Tela Telegram — cor do fundo (v197.48/v197.49)

- **Vermelho**: algum chip vermelho de saúde (worker sem sinal, token ML vencido, sem venda > 4 h no horário comercial, servidor no limite) **ou** pergunta do ML sem resposta há **mais de 25 min** **ou** sem venda há **mais de 35 min** das **6h às 23h** (v197.56, pedido do usuário; era 8h–22h) (pedidos do usuário, 07/12/2026; o chip "Última venda" segue 🟡 2 h / 🔴 4 h).
- **Âmbar**: chip amarelo ou pergunta/chat esperando há mais de 15 min.
- **Azul**: tudo em dia. Recalcula a cada atualização do painel (1 min). Detalhes em `frontend.md` (Tela Telegram).

## Devoluções → Provas / Recuperação (v197.57)

Regras completas em `devolucao-provas.md`. Resumo:
- Um pedido tem uma ocorrência ativa.
- Início do controle das Provas (11/12/2026): reclamações antes de `provas_inicio_controle` não são cobradas (sem prova/pendências), não geram ocorrência automática e não entram nos indicadores; seguem no histórico.
- Etapas das provas (08/12/2026): **Pendências e prazos** = atendimento robô / fazer as provas (status em análise). Prova pronta (prova finalizada) → aba **Prova / abrir chamado** = atendimento humano para tentar reverter (contestação). Depois: Finalizar → Finalizados ou Aguardando devolução.
- Checklist de 7 itens: 5 obrigatórios para entrar em "Prova finalizada" ou "Contestação aberta" (pedido, produto, descrição, contraprova, valor). Vídeo e evidência anexada (qualquer arquivo) são opcionais — decisão do usuário em 08/12/2026.
- Prazo: o manual, senão o da reclamação no ML. Urgente ≤ 2 dias, atenção ≤ 5 dias.
- Prejuízo confirmado é copiado para `returns.prejuizo`.
- Índice de recuperação = recuperado ÷ (recuperado + prejuízo).
- Exclusão sempre lógica.
- Vídeo enviado é apagado após 3 meses (o oficial fica no Google Drive).
- Lembrete toda sexta às 9h.

## Comprador reincidente em devolução (regra única, 08/12/2026)

**Regra**: 2 ou mais devoluções (`returns.buyer_nickname`) nos últimos 90 dias, definida em `server/src/compradorReincidente.js`. Vale só para o ML; a Shopee não traz o comprador.

Onde aparece:
- **Aviso de venda** no Telegram (`tg_vendas`): linha 🚨 "Comprador reincidente: N devoluções em 90 dias — embalar e filmar com cuidado redobrado". A mensagem fura o silêncio.
- **Embalagem**: no 1º bipe, faixa vermelha + 4 bipes graves + voz "Atenção! Comprador com N devoluções…". No 2º bipe, a cobrança "confirme que filmou o produto, a embalagem fechada e a etiqueta". O pedido do usuário foi "deve ser falado para o embalador, não deixar passar".

## Ritmo da embalagem (Tela Telegram, 08/12/2026)

- Pacotes/hora = pacotes (vídeos de conferência) ÷ horas de trabalho.
- Horas de trabalho = intervalos entre bipes, sem contar pausas de mais de 30 min.
- Antes das 11h a tela usa o último dia com bipagem; a partir das 11h usa hoje.
- Projeção da jornada = média × 8 h.
- Constantes em `server/src/ritmoEmbalagem.js` (`PAUSA_MIN`, `HORA_CORTE`, `JORNADA_H`).

## Central do Assistente — quando avisar (v162)
Parou de vender = ≥ 4 un. nos 30 dias anteriores (8–37 dias atrás), 0 nos últimos 7 e com estoque. Voltou a vender = vendeu nos últimos 7, nada nos 30 anteriores e vendeu entre 38 e 120 dias atrás. Muita visita e pouca venda = ≥ 100 visitas/30d e conversão < 1% (limites do Analista Ecom). Pedido ao fornecedor usa a ruptura de 10 dias (a lista do card de estoque é de 7) para dar tempo do prazo de entrega. Detalhes em `assistente.md`.

## Central do Assistente — "funcionou?" e pedido (v163)
Ação medida 7 dias antes × 7 dias depois do "Feito": vendas +10% ou mais = melhorou, −10% ou menos = piorou, entre = igual (conversão em p.p. só quando há visitas nas duas janelas). Pedido: estoque "entrou" quando todo item tem estoque ≥ estoque no pedido + metade da quantidade pedida; atraso = previsão de chegada passou sem status "chegou"; "acaba antes de chegar" = dias de estoque no ritmo atual < dias até a previsão.

## Produtividade da embalagem (Central do Assistente)
Dia analisado: segunda e domingo → sábado; terça a sábado → ontem. Pausa = mais de 15 min sem embalar entre dois envios do mesmo embalador. Ritmo por hora só com ≥ 30 min de trabalho no dia. Capacidade teórica (480 min ÷ tempo médio) é teto e nunca é mostrada como produtividade real; a realista é pedidos/hora observados × 8. Fórmulas completas em `assistente.md`.


## Vendas por Estado — frete médio por UF

Frete médio = custo de envio pago pelo vendedor **por envio** (um pacote com vários pedidos conta uma vez; edição manual `frete_vendedor_manual` vence `shipping_seller_cost`), só Mercado Livre (a Shopee grava 0, não é frete real). No Flex o ML cobra R$ 0 do vendedor — o custo do motoboy não entra, então SP tende a aparecer mais barato. `frete_pct` = frete ÷ faturamento desses mesmos envios.

## Vendas por Estado — cobertura dos dados de destino

O Mercado Livre só passou a gravar o **estado** do comprador em set/2026 (out/2026 é o 1º mês completo) e a **cidade** no fim de nov/2026 (dez/2026 completo). O painel nunca estima o que falta: meses/pedidos sem estado aparecem como "sem estado", e os % de cidade são só sobre pedidos com cidade, com a cobertura exibida.
