# Devoluções → Provas / Recuperação (v197.57)

Centro de controle de perdas com devoluções. O pedido do usuário (07/12/2026) foi: "estamos perdendo muito dinheiro em devolução". Objetivos:
- reduzir prejuízos;
- melhorar as contestações;
- identificar os anúncios que mais geram devolução.

Não é só um arquivo de fotos.

**Implementação em fases** (sequência do usuário):

| Fase | Conteúdo | Situação |
|---|---|---|
| 1 | Cadastro + armazenamento seguro | **feito** |
| 2 | PDF com fotos + filtros por período | **feito** |
| 3 | Status e prejuízos | **feito** |
| 4 | Painel financeiro e relatórios | **feito**: sub-aba Relatórios com comparativo, mês a mês, reincidência e Excel |
| 5 | IA para análise e contraprova | **feito**: sub-aba Análise IA + bloco no painel (`provasIa.js`, migrate-v145) |
| 6 | Integração com pedidos do ML | feito via banco (autopreenchimento + prazo da reclamação) |
| 7 | Alertas e automações | parcial: sexta 9h, retenção de vídeos, **ocorrência automática de toda reclamação aberta + alerta de prazo 48 h/12 h** (08/12). Falta rotina de sexta completa no Telegram, backup fora do servidor e tela de Configurações |

## Onde fica

| Parte | Arquivo |
|---|---|
| Tela | `pages/devolucoes.html`: abas **Devoluções \| Provas / Recuperação** (`trocarAbaDev`, hash `#provas[/subaba]`) |
| Front | `js/devolucaoProvas.js` (`window.ProvasDev`), que só usa `DB.*` |
| Rotas | `server/src/routes/devolucaoProvas.js`: `/api/devolucao-provas` (login) e `/api/publico/prova` (link do QR) |
| Regras puras | `server/src/provasRegras.js` (testado em `test/provas.test.js`) |
| PDF | `server/src/provaPdf.js` (pdfkit + qrcode) |
| Jobs | `server/src/provasAlerta.js`: sexta 9h e limpeza de vídeos 03:40, agendados no `worker.js` |
| Tabelas | `devolucao_provas`, `devolucao_prova_anexos`, `devolucao_prova_historico` (`migrate-v144.sql`) e `devolucao_prova_ia` (`migrate-v145.sql`), ver `database.md` |
| IA | `server/src/provasIa.js`: fatos, esquema, prompt e conferência da resposta |

Nada chama a API do ML. O prazo da reclamação é lido de `returns.raw_data`, que o sync de claims já grava.

## Sub-abas

| Sub-aba | O que mostra |
|---|---|
| **Visão geral** | Rotina de sexta (5 passos clicáveis), Central de pendências (4 cartões), 7 KPIs, prejuízo por loja e por produto, evolução de 12 meses, anúncios que mais geram devolução (taxa = devoluções ÷ vendas do período), devoluções sem prova (botão "Documentar") |
| **Prova / abrir chamado** (era "Provas", renomeada 08/12/2026) | **Atendimento humano**: por padrão só provas prontas (prova finalizada / contestação aberta, `fase=atendimento`); com filtro de status/pendência mostra todas as abertas. Lista com checkbox (PDF em lote), filtros de status/motivo/pendência e busca (pedido, SKU, anúncio, comprador, reclamação). Colunas: prazo (dias restantes), checklist x/7, R$, evidências e PDF por linha |
| **Prejuízos** | Prejuízo, recuperado, saldo e **índice de recuperação** (geral, por loja e por produto) + prejuízo por motivo |
| **Pendências e prazos** | **Etapa do robô / fazer as provas**: os 4 cartões, lista "Em análise — fazer as provas" (só em análise, com ou sem prazo, da mais urgente; salvar como Prova finalizada leva para "Prova / abrir chamado") e reclamações abertas com prazo **sem prova**. Busca no topo filtra as duas listas na hora (pedido, reclamação, anúncio, loja, status, motivo; sem acento) |
| **Relatórios** | Comparativo mês atual × anterior (6 cartões com ▲/▼ em verde ou vermelho conforme o lado bom); mês a mês de 12 meses (devoluções ML, ocorrências, % documentado, contestações, prejuízo, recuperado, saldo, índice); compradores reincidentes (2+ devoluções no período); anúncios com devolução repetida; botão **Excel** |
| **Análise IA** | Ocorrências abertas do período (a mais urgente primeiro), com a última % e o botão Analisar/Ver análise, que abre o painel no bloco da IA |
| Configurações | Marcada "fase 7". Explica o que vem |

O cadastro abre num painel lateral com estes blocos:
- checklist ao vivo;
- pedido (autopreenche loja, título, SKU, comprador, reclamação e prazo; avisa duplicidade e reincidência);
- descrição (motivo padronizado, o que houve, contraprova com 3 modelos, link do vídeo no Google Drive);
- evidências;
- financeiro/situação;
- histórico e chamados.

## Análise IA (fase 5)

`POST /:id/ia` lê a ocorrência gravada e devolve 5 coisas:
- argumentação para a contestação;
- evidências que faltam;
- inconsistências no relato do comprador, cada uma com a base (o fato que mostra a contradição);
- texto profissional para o ML;
- % de a **documentação** estar completa.

**Como a resposta é montada** (`server/src/provasIa.js`)
- **Modelo**: `claude-opus-5-5`, trocável por `PROVAS_IA_MODEL`, com `effort: medium`.
- **JSON garantido** por structured outputs (`output_config.format` com o `SCHEMA`).
- **Chamada** pelo cliente compartilhado `ai/llm.js`. O custo vai para `ai_usage_log` com `feature = 'devolucao_provas'`. Sem `ANTHROPIC_API_KEY` → 503 e aviso no painel.
- **O que a IA recebe**:
  - os campos da ocorrência e o motivo/situação da reclamação no ML (`returns` + `claim_reasons`);
  - o `claim_history` da reclamação;
  - a reincidência do comprador;
  - as evidências (tipo e legenda) e o checklist;
  - até **4 fotos** JPEG/PNG de até 3,5 MB.

**Regra do usuário: "não inventar fatos nem garantir vitória"**
1. O prompt (`SISTEMA`) proíbe inventar e prometer. Inconsistência só vale com base citada. A % é de documentação, não de ganhar.
2. O código confere a resposta (`posProcessar`):
   - % entre 0 e 100;
   - **teto = fração dos obrigatórios do checklist cumprida** quando falta algo, e mostra o alerta "limitado a X%";
   - os itens que faltam no checklist sempre entram em "evidências que faltam";
   - regex `PROMESSA` (garantir, com certeza, vamos ganhar…) gera o alerta vermelho "Revise antes de enviar".

**Onde fica guardada**
- Cada análise vai para `devolucao_prova_ia`; não sobrescreve as anteriores.
- O histórico ganha uma linha do tipo `ia`.
- A lista mostra a última % (`ia_prob`/`ia_em`).

**No painel**
- Um medidor com a %.
- "Copiar texto" e "Usar como contraprova", que preenche o campo; a pessoa revisa e salva.
- A IA lê o que está **gravado**: com evidências na fila, pede para salvar antes.

## Excel (fase 4)

`GET /excel` gera uma planilha com 7 abas:
- **Ocorrências**: todos os campos, incluindo checklist, prazo, links e textos;
- **Por loja**, **Por produto** e **Por motivo**: com o índice de recuperação, calculados sobre as mesmas ocorrências exportadas;
- **Mês a mês**;
- **Compradores reincidentes**;
- **Anúncios reincidentes**.

Na sub-aba Provas o Excel leva os filtros da lista. Nas outras, leva só período e loja. Arquivo: `provas_devolucao_<de>_a_<ate>.xlsx`.

Comparativo mensal:
- O dinheiro entra no mês da conclusão, igual aos indicadores.
- As contagens entram no mês do fato: ocorrência pela data, contestação por `contestacao_em`, devolução por `returns.date`.
- A variação % sobre base zero mostra "novo" (`provasRegras.variacao`).

## Regras (detalhe em `business-rules.md`)

**Duplicidade**
- Um pedido tem uma ocorrência ativa: índice único parcial `order_id WHERE apagado_em IS NULL`.
- POST de pedido já documentado → 409 com `prova_existente`. A tela abre a existente.

**Checklist de evidências** (7 itens): pedido, produto, descrição, fotos, vídeo, contraprova e valor financeiro. **Desde 08/12/2026** o item de evidência vale para **qualquer arquivo** (foto, vídeo ou documento) e é **opcional**, como o vídeo: sem evidência também salva/finaliza. Obrigatórios: pedido, produto, descrição, contraprova e valor (5). Imagem salva pode trocar foto ↔ documento (botão 📷 foto / 📄 doc no cartão; `PATCH /anexos/:aid { tipo }`, vai para o histórico) — só foto entra dentro do PDF.
- O vídeo é "quando disponível" e não bloqueia.
- Entrar em `prova_finalizada` ou `contestacao_aberta` com item obrigatório faltando → 400 "Antes de finalizar, falta: …".
- A trava vale só na transição. Editar uma prova já finalizada não trava.
- Prova nova já marcada como finalizada: o front grava como "em análise", sobe as fotos e depois finaliza.

**Prazo**
- Vale o `prazo_contestacao` informado à mão (só data → 23:59 de São Paulo).
- Sem ele, vale o prazo do ML: menor `due_date` das ações do vendedor (`role = respondent`) numa reclamação `opened` de `returns.raw_data`.
- Níveis: vencido, urgente (≤ 2 dias), atenção (≤ 5 dias), ok.
- Só conta para caso aberto (status não fechado).

**Quem analisou**
- `analisado_por` = quem levou a prova para finalizada ou contestação.
- `criado_por` e `atualizado_por` também ficam gravados.

**Auditoria**
- Todo POST/PATCH, envio/remoção de evidência e troca de legenda grava em `devolucao_prova_historico`, com `{campo: [antes, depois]}`.
- Texto longo fica cortado em 120 caracteres.
- Chamados (nº + anotação) e notas entram por `POST /:id/historico`.

**Nada some**
- Excluir ocorrência ou evidência é **exclusão lógica** (`apagado_em`/`apagado_por`).
- Some da tela, do PDF e o link para de abrir, mas a linha, o histórico e o arquivo ficam.

**Vídeo no PDF**
- Com **link do Google Drive** preenchido, o PDF usa **só ele** como vídeo; os vídeos enviados ao sistema ficam de fora (pedido do usuário, 08/12).
- Sem link do Drive, os vídeos enviados entram com link temporário e QR Code.

**Baixar evidência**: cada foto, vídeo ou documento tem o botão **baixar** (arquivo original, `?download=1`), para enviar ao atendente.

**Retenção de vídeo**
- Vídeo **enviado** é apagado do disco 3 meses após o envio (`limparVideosProvas`, 03:40).
- A linha fica marcada com `expurgado_em` e `apagado_por='retencao-3-meses'`, e o histórico registra a exclusão.
- O vídeo "oficial" fica no **Google Drive**, pelo link do campo (decisão do usuário).
- Fotos e documentos não expiram.

**Prejuízo**
- `prejuizo_confirmado` exige R$ > 0 e copia o valor para `returns.prejuizo` (os relatórios antigos continuam batendo).
- `recuperado` exige o valor recuperado.
- Prejuízo 0 é "registrado" (sem perda), diferente de vazio.

**Índice de recuperação** = recuperado ÷ (recuperado + prejuízo confirmado).

**Motivos padronizados**: tabela `devolucao_motivos` (v146), com FK em `devolucao_provas.motivo`.
- Quando nenhum serve, o usuário cadastra um novo no próprio formulário ("+ Adicionar outro motivo…" → `POST /motivos`).
- A chave é um slug sem acento (`provasRegras.novoMotivo`). Nome repetido reaproveita o que já existe.
- A lista fica em cache de 60 s, limpo ao cadastrar.
- A base é a lista `MOTIVOS`, usada também como fallback se a migration não rodou:
- avaria_transporte, embalagem_violada, produto_diferente, defeito, faltando_peca;
- arrependimento, nao_recebido, devolvido_errado, uso_indevido, outro.

## Armazenamento e links (decisão do usuário: VPS privado + link temporário)

**Onde ficam os arquivos**
- Em `server/storage/devolucao-provas/AAAA-MM-DD/`, fora da pasta pública.
- `servirAnexo` recusa caminho fora dessa raiz.
- Cada arquivo grava `sha256` (integridade) e `enviado_por`.

**Link interno** (`/api/devolucao-provas/anexos/:id/arquivo`)
- Exige login e sempre funciona enquanto o arquivo existir.
- É o "link interno para buscar o vídeo" pedido pelo usuário.

**Link temporário** (QR Code do PDF e "copiar link"): `/api/publico/prova/<token>?e=<validade>&s=<HMAC>`.
- Vale `LINK_DIAS` = 60 dias a partir de quando o PDF ou o link foi gerado.
- Expirado → 410. Assinatura errada → 404.
- A chave HMAC vem de `PROVAS_LINK_SECRET`. Na falta dela, usa `STAFF_JWT_SECRET` ou `ML_CLIENT_SECRET`.
- Sem nenhum segredo, o PDF mostra só o nome do arquivo, sem QR.

## Alertas

- **Sexta 9h** (`tg_devolucoes`): provas finalizadas esperando chamado, contestações abertas e casos em análise.
- **Na tela**: a Rotina de sexta fica âmbar na sexta. O badge da aba conta incompletas + urgentes (com e sem prova).
- **Falta (fase 7)**: alerta de prazo vencendo no Telegram e rotina de sexta completa no Telegram.

## Automações de 08/12/2026 (pedido do usuário)

**"Nenhuma reclamação esquecida"** (`provasAlerta.garantirOcorrencias`, worker a cada 15 min, 1ª rodada 2 min após subir)
- Toda reclamação `opened` em `returns` sem ocorrência vira ocorrência **Em análise** com `criado_por = 'sistema'`.
- Já vem com pedido, loja, anúncio, SKU, comprador, título, data e "Motivo informado pelo comprador…". O prazo vem da reclamação.
- O histórico registra "Criada automaticamente pela reclamação X".
- Pedido que **já teve** ocorrência (mesmo excluída) **não** é recriado: respeita a exclusão do usuário.

**Alerta de prazo** (`provasAlerta.alertaPrazos`, mesmo ciclo, tópico `tg_devolucoes`)
- Ocorrência aberta com prazo efetivo em menos de 48 h → 1 mensagem agrupada. Cada linha traz loja, pedido, título, quanto falta e os itens do checklist que faltam.
- Menos de 12 h → "Última chamada", que **fura o silêncio** (`tgNotifyForce`).
- Dedup por `alerta_48h_em` e `alerta_12h_em` (v147). A coluna só é marcada se a mensagem saiu de verdade. `tgNotifyForce` passou a devolver o id da mensagem, como o `tgNotify`.
- Prazo vencido há mais de 24 h não alerta mais.

**Contraprovas que funcionaram** (`GET /modelos`)
- Os textos de ocorrências **Recuperado** (com mais de 40 caracteres) aparecem no "Usar modelo…" do painel, no grupo "✅ Já recuperaram dinheiro".
- Ordem: os do mesmo motivo primeiro (★), depois os de maior valor recuperado.
- A **IA** recebe até 3 deles, do mesmo motivo, como referência de argumento e tom. O prompt (regra 8) e o texto deixam claro que os fatos são de outros pedidos e não podem ser trazidos.

**Comprador reincidente na venda e na Embalagem**: regra única em `server/src/compradorReincidente.js`, ver `business-rules.md` e `embalagem.md`.

## Rotina de sexta completa + resultado e reputação do ML (08/12/2026)

**Sexta 9h** (`alertaSextaProvas`, `tg_devolucoes`). Uma mensagem com:
1. **Abrir chamado**: provas prontas, com link do **PDF do lote** (`/api/devolucao-provas/pdf?ids=…`; abre com login).
2. **Prazos da semana**: casos abertos com prazo em até 7 dias, do mais urgente ao menos; 🔴 menos de 48 h, 🟡 o resto.
3. **Sem evidência suficiente**: casos abertos com checklist incompleto e o que falta em cada um.
4. **Encerradas no ML — confirmar resultado**: só aparece quando houver.

No fim vem a contagem de contestações aguardando e de casos em análise, mais o link da central. Até 10 linhas por bloco ("… e mais N"). Links usam `DASH_URL`, com o mesmo padrão de outros avisos do worker.

**Resultado do ML** (`sincronizarResultadoMl`, no vigia de 15 min)
- Reclamação de ocorrência **aberta** que fechou no ML (`returns.status='closed'` e `raw_data.resolution`) ganha uma **sugestão** em `ml_resultado` (v148), via `provasRegras.sugestaoResultadoMl`:
  - vendedor em `benefited` **ou** `applied_coverage = true` (garantia do ML pagou) → **Recuperado**;
  - senão → **Prejuízo confirmado**.
- A sugestão também traz explicação, motivo traduzido e o valor da reclamação.
- O histórico registra e o Telegram avisa ("🏁 Reclamações encerradas no ML — confirme o resultado").
- **Não muda o status sozinho**: no painel aparece o bloco "Reclamação encerrada no Mercado Livre" com **Aplicar sugestão**, que preenche status e valor; a pessoa confere e salva.
- Na central há o 5º cartão "Encerradas no ML — confirmar" (filtro `pendencia=encerradas_ml`) e o selo "ML encerrou" na lista.

**Reputação do ML** (mesmo job)
- Chama `GET /post-purchase/v1/claims/:id/affects-reputation` (`mlClient`, só no worker), no máximo 15 por rodada.
- Reclamação aberta é reconsultada a cada 6 h.
- Preenche `afetou_reputacao` **só quando está em branco** e registra no histórico.
- A resposta crua fica em `ml_reputacao_bruto`.
- ⚠️ **O formato da resposta ainda não foi confirmado contra a API real**: a leitura é tolerante (booleano ou "affected"/"not_affected"), e o que ela não entender fica em branco. Conferir `ml_reputacao_bruto` em produção na primeira semana.

## Sub-aba Anúncios + feedback de erros para o Claude Code (v149, 08/12/2026)

O pedido do usuário foi "tabela para dar feedbacks de erros de anúncio — pedidos, vendas, devolução — para o Claude Code; relatórios completos de devolução, cancelamentos e prejuízos". Ele escolheu **os dois juntos** (relatório automático + anotações da equipe), numa **sub-aba em Devoluções**.

**Fonte única**: a função SQL `relatorio_anuncios(de, ate, loja)`. Ela é usada pela tela (`GET /anuncios`, `/anuncios/excel`) e pelo Claude via MCP (`anuncios_com_problema`). A visão `vw_anuncio_problemas` dá os últimos 90 dias, só com problema. Por anúncio:
- vendas, unidades e faturamento;
- cancelados por `orders.raw_data.cancel_detail.group`: comprador (`buyer`), mediação, envio (`shipment`) e outros; mais valor e %;
- devoluções por `returns.date`, **sem** `cancel_purchase`/`cancel_sale` (essas já contam como cancelamento); mais abertas, %, motivo mais comum e valor devolvido;
- prejuízo (`returns.prejuizo`), recuperado (Provas concluídas no período) e provas abertas;
- erros anotados e pendentes;
- `pontos` = devoluções×3 + cancel. comprador + (mediação+envio)×2 + pendentes×5;
- `diagnostico`: devolução ≥ 10% com 2 ou mais; comprador cancela ≥ 15% com 3 ou mais; 2 ou mais mediações; 2 ou mais falhas de envio; erro anotado pendente.

**Tela**: busca por MLB/SKU/título e "mostrar anúncios sem problema". Seis KPIs: anúncios com problema, cancelamentos (comprador·mediação·envio), valor cancelado, devoluções, prejuízo/recuperado e erros pendentes. Também:
- tabela por anúncio com diagnóstico e o botão 🐞;
- lista "Erros anotados", com status trocado na linha (corrigido pede o que foi feito);
- Excel com 2 abas: Anúncios e Erros anotados.

O painel "Anotar erro de anúncio" tem categoria, descrição e pedido, e mostra o histórico das anotações daquele anúncio. Também abre pelo botão **"Erro no anúncio"** da ocorrência; aí a origem fica `devolucao`, liga `prova_id` e registra no histórico da prova.

**Anotações** (`anuncio_feedbacks`, regras em `server/src/anuncioFeedback.js`):
- **Categorias**: foto, descrição, medida, cor/variação, título, preço, estoque, embalagem, envio, qualidade, outro.
- **Origem**: equipe, devolução, claude, sistema.
- **Status**: pendente → em correção → corrigido (exige a correção) ou descartado.
- Nunca é apagada.

**Claude Code** (MCP v1.4.0):
- Ferramentas `anuncios_com_problema` e `anuncio_feedbacks`.
- Para **registrar** um erro: `db_write_preview` com INSERT em `anuncio_feedbacks` (`origem = 'claude'`), aplicado só após aprovação. A tabela entrou em `MCP_WRITE_TABLES` e `tabelas_escrita`.

Primeiro retrato da produção (90 dias, 08/12): Jogo 12 Xícaras Porcelana MLB7624610344 teve 36 devoluções (12%) e 21 cancelamentos por mediação; Torneira Gourmet MLB5244850583 teve 25 devoluções. O prejuízo em `returns.prejuizo` está quase todo zerado: a tela mostra o dinheiro real conforme as Provas forem fechadas.

**Copiar nº do pedido** (08/12/2026, pedido do usuário)
- Ícone 📋 ao lado de todo nº de pedido: lista de Provas, Prazos, Reclamações sem prova, Devoluções sem prova, Análise IA e o título do painel da ocorrência.
- O clique copia para a área de transferência (com fallback para navegador antigo), mostra ✓ verde por 1,4 s e um toast.
- O clique não abre a linha (`btnCopiar`, `ProvasDev.copiarPedido`).

**Ocorrência do sistema só "entra" depois que alguém intervém** (v150, pedido do usuário 08/12/2026)
- Uma ocorrência criada pelo sistema (`criado_por='sistema'`) com `intervencao_em` nulo fica em **"Reclamações com prazo e sem prova"** (e em "Devoluções sem prova" da Visão geral). Lá, o botão **Documentar abre a ocorrência que já existe**, em vez de criar outra.
- Ela **não** entra em "Prazos das ocorrências abertas" nem nos cartões incompletas/urgentes da central. Na lista de Provas aparece com o selo "🤖 aguardando você"; o filtro de pendência "Criadas pelo sistema — sem prova" mostra só essas.
- **Intervir** = qualquer ação de pessoa: salvar (PATCH, mesmo sem mudança), enviar ou remover evidência, trocar legenda, chamado/nota, IA, erro de anúncio ligado à prova. Tudo passa por `registrar()` na rota, que marca `intervencao_em`.
- Os jobs do sistema gravam o histórico direto e **não** contam como intervenção.
- Ocorrência criada à mão já nasce com `intervencao_em`.
- Retroativo na v150: criada por pessoa recebe a data de criação; criada pelo sistema recebe a 1ª ação de pessoa no histórico.
- Alertas de prazo no Telegram e a rotina de sexta continuam incluindo essas ocorrências, porque são urgentes do mesmo jeito.

**Anotações internas** (v151, pedido do usuário 08/12/2026)
- Campo `anotacoes_internas`, no bloco tracejado 🔒 do painel. É texto livre da equipe.
- **Hover da linha** (Provas, Análise IA, Aguardando devolução, Finalizados, Prazos das ocorrências abertas — `/pendencias` traz `anotacoes_internas` em `prazos`): mostra as anotações internas num balão que segue o mouse; a linha com anotação tem um cadeado âmbar ao lado do pedido.
- **Não vai para o PDF nem para a IA.** Entra na auditoria do histórico (cortado em 120 caracteres) e na aba Ocorrências do Excel.

**Status personalizados — "situações"** (v152, pedido do usuário 08/12/2026)
- Tabela `devolucao_situacoes`: nome de 3 a 30 caracteres e `status_base`, um dos 6 status base. É o status base que guia **todas as regras**: checklist, prejuízo/recuperado obrigatório, data de conclusão, contestação, relatórios e cópia para `returns.prejuizo`. A ocorrência guarda `situacao` (FK) e `status` (o base).
- Vêm prontas as 6 base + as 4 do usuário: "Em análise aguardando" (→ em análise), "Abrir chamado para reverter" (→ prova finalizada), "Revertido, valor retomado" (→ recuperado; o texto original tinha 38 caracteres) e "Finalizado assumido prejuízo" (→ prejuízo confirmado).
- **No painel**: o select de status vem agrupado pelo status base; "+ Adicionar status…" abre nome (contador 0/30) + "funciona como" (`POST /situacoes`, slug sem acento; nome repetido reaproveita o existente; cache de 60 s).
- O histórico registra "nome antigo → nome novo". O PDF mostra "Nome (status base)".
- **Selo de status** menor (máx. 150 px, com "…"); o hover mostra o nome completo e "funciona como" (dica acima do selo, `data-dica`).

**Aba Finalizados** (08/12/2026, pedido do usuário)
- Encerradas (devolução concluída, recuperado, prejuízo confirmado e os status próprios ligados a eles) **saem da aba Provas** (`fase=abertas`) e vão para a sub-aba **Finalizados** (`fase=finalizadas`).
- Finalizados mostra o status final (nome personalizado), a data de conclusão, prejuízo/recuperado com totais, PDF por linha e "PDF dos finalizados".
- O filtro de status da aba Provas, quando escolhe um status de encerramento, ainda mostra os encerrados.
- Ao salvar como encerrada (status final definido naquele clique), o painel fecha, a linha sai da lista (`ss-sai`) e a tela vai **sozinha** para a aba Finalizados com a ocorrência destacada; o toast avisa "foi para a aba Finalizados". Daí em diante ela conta no relatório "Por status".

**Botão Finalizar + aba Aguardando devolução** (v153, pedido do usuário 08/12/2026)
- Rodapé do painel: botão verde **Finalizar** (some quando já está encerrada). Abre "Como terminou este chamado?" com 4 desfechos:
  - **Prejuízo assumido** → prejuízo confirmado (pede o valor; status final "Finalizado assumido prejuízo" ou outro do mesmo grupo).
  - **Revertido — valor retomado** → recuperado (pede o valor recuperado).
  - **Devolução do produto** → novo status base **Aguardando devolução**.
  - **Abrir chamado — tentar reverter** → contestação aberta (exige o checklist completo, como sempre). Nº do chamado e anotação opcionais vão para o histórico; a tela vai para Provas filtrada em "Aguardando resultado".
- Confirmar preenche status + valor e salva pelo fluxo normal; a ocorrência vai sozinha para Finalizados ou para Aguardando devolução.
- Finalizados tem abas por desfecho (Todos / Prejuízo / Revertido — valor retomado / Devolução recebida, com contagem). Ao finalizar, a tela cai direto na aba do desfecho escolhido.
- **Aguardando devolução** não é encerrado, mas sai da aba Provas, das pendências, dos prazos e dos alertas do Telegram (`SEM_PENDENCIA`). A sincronização do resultado do ML continua valendo para ele.
- Sub-aba **Aguardando devolução**: todas (sem filtro de período), as mais antigas primeiro, "aguardando há N dias" (âmbar ≥ 7, vermelho ≥ 15, a partir de `aguardando_desde`).
  - **Recebi o produto** → pergunta na linha "Teve prejuízo?" (v154):
    - **Não teve prejuízo** → "Produto recebido" (devolução concluída, prejuízo 0) → Finalizados / Devolução recebida.
    - **Teve prejuízo** + valor → "Recebido com prejuízo" (prejuízo confirmado) → Finalizados / Prejuízo; entra no prejuízo da devolução.
  - **Não chegou** → abre o Finalizar já em Prejuízo assumido.

**"Antes de finalizar, falta: Fotos anexadas" com fotos na tela** (corrigido 08/12/2026): as fotos novas ("novo", ainda na fila) só subiam depois do PATCH de status, e o servidor confere o checklist pelo que já foi enviado. Agora, em ocorrência existente, a fila sobe **antes** do PATCH; em ocorrência nova continua: cria em análise → sobe → finaliza.

**Erro "Cannot read properties of null (reading 'id')" ao salvar** (corrigido 08/12/2026): `DB._post/_patch` devolviam `null` quando o servidor recusava, e o salvar quebrava sem dizer o motivo. `criarProva`/`atualizarProva` agora usam `DB._send`, que devolve `{ error, ...detalhes }` — a tela mostra o motivo real (pedido já documentado → abre a existente; valor faltando; checklist).

**Modelos de frases para a disputa com a IA do ML** (v157, pedido do usuário 10/12/2026: "essa frase funcionou com a IA do Mercado Livre")
- Bloco **"Mensagem para o atendimento / IA do ML"** no painel: campo `mensagem_ml` (salvo na ocorrência, auditado; **não vai para o PDF nem para a IA**), select "Usar modelo de frase…", **Copiar** (para colar no chat da reclamação) e **Salvar como modelo**.
- Biblioteca `devolucao_modelos_texto` (tipo `mensagem_ml` ou `contraprova`, `funcionou` ⭐, `usos`, excluir = desativar). Os de tipo contraprova aparecem em "⭐ Meus modelos" no "Usar modelo" da contraprova, que também ganhou "＋ Salvar este texto como modelo".
- Marcadores trocados ao usar: `{pedido}`, `{video}` (link do Drive), `{produto}` e `{embalagem}` = data e horário da bipagem do pedido (`packing_videos`, início = fim − duração; vídeos ficam 30 dias). Ao salvar um texto como modelo, os dados do pedido voltam a ser marcadores.
- **✎ Editar / excluir modelos** (nos dois selects): painel com a lista, nome, texto cru (com os marcadores), ⭐ já funcionou, Salvar e Excluir (`PATCH /modelos-texto/:id { titulo, texto, funcionou }`).
- Modelo inicial (⭐): "Pedir analista humano — vídeo da embalagem", a frase que funcionou, com os trechos do caso entre [colchetes].

**Início do controle** (v158, pedido do usuário 11/12/2026: "estou zerando os abertos e vou começar de hoje em diante")
- `app_config.provas_inicio_controle` (padrão 2026-12-11), mudável em **Provas → Configurações** (`GET/PUT /config`; "Sem data (tudo)" volta a contar todo o histórico). `server/src/provasConfig.js` (cache 60 s).
- A partir dessa data contam: indicadores de `/indicadores` (Visão geral e Prejuízos — o período começa no maior entre o filtro e o início; a resposta traz `inicio_controle` e a tela mostra "Contando a partir de…"), "Reclamações abertas sem prova", a lista sem prova das Pendências e a criação automática de ocorrências (`garantirOcorrencias`).
- **Não muda**: Relatórios, Finalizados, Excel, histórico e ocorrências já existentes (continuam nas abas até serem finalizadas).

**Visão geral → "Reclamações abertas sem prova"** (11/12/2026, pedido do usuário): a lista só mostra reclamações **abertas** no ML sem ocorrência; as encerradas saíram (não há mais o que contestar).

**Datas para o analista: reclamação e chamado** (11/12/2026, pedido do usuário)
- Coluna **"Reclamação / chamado"** em **todas as abas** (Visão geral sem ocorrência, Prova / abrir chamado, Análise IA, Aguardando devolução, Finalizados, Pendências — em análise e sem prova; `datasChamado()`): `Recl. dd/mm/aa` (quando o comprador abriu a reclamação — `returns.date` pela `claim_id`, senão pelo pedido) e `Chamado dd/mm/aa` (1º registro "chamado" no histórico; sem ele, o dia em que foi para Contestação aberta). Hover mostra data e hora.
- No painel do pedido, logo abaixo do nº da reclamação: "Reclamação aberta em dd/mm/aaaa, hh:mm" e "Chamado aberto em …" (só a data quando não há hora registrada).
- Excel: colunas "Data da reclamação" e "Chamado aberto em". Vem do `SELECT_LISTA` (`data_reclamacao`, `chamado_em`) com índice (claim_id único em `returns`; histórico por `prova_id`).

**Buscar venda pelo nº do pedido** (10/12/2026, pedido do usuário)
- Campo no topo das Provas (ao lado de "Todas as lojas", aparece em todas as abas com filtro). Aceita nº do pedido, do pacote, do envio ou da reclamação; Enter busca.
- Achou ocorrência → vai para a aba onde ela está (Pendências / Prova-abrir chamado / Aguardando devolução / Finalizados) e abre o painel. Venda sem ocorrência → abre "Nova ocorrência" com o pedido preenchido. Não achou → avisa.
- Tudo por índice (`GET /localizar/:num`): `uidx_devprovas_order`, PK de `orders`, `idx_orders_pack_id` (v156) e `idx_orders_shipping_id`.
- O índice v156 também tirou a varredura de ~4 s de `orders` (por `raw_data->>'pack_id'`) da lupa do pedido e da criação de ocorrência.

**Venda Full** (v155, pedido do usuário 08/12/2026)
- Rótulo verde **FULL** ao lado do pedido em todas as listas: Prova / abrir chamado, Análise IA, Aguardando devolução, Finalizados, Pendências (em análise e sem prova), Visão geral e no topo do painel.
- Vem **sozinho** da logística do pedido (`orders.shipping_type` = fulfillment). No painel, o campo "Venda Full?" fica em "Automático"; pode marcar **Sim** ou **Não** à mão (`full_manual`, vai para a auditoria).
- Relatórios: cartão **Full × não Full** no período (ocorrências, %, prejuízo, recuperado; `por_full` em `/relatorios`). Excel: coluna "Full" nas Ocorrências e aba "Full".

**Filtro e relatório por status** (08/12/2026, pedido do usuário: "levantamento final do mês")
- Filtro de status nas abas **Provas** e **Finalizados** (este só com status finais). Um grupo por status base: "X — todos" (manda `status`) + cada status personalizado (`situacao=<chave>`). Ao criar um status novo o filtro se atualiza.
- **Relatórios → "Por status"**: no período escolhido (ex.: "Este mês"), cada status (inclusive os personalizados) com "funciona como", ocorrências, % do total, prejuízo confirmado e recuperado, mais a linha Total. Clicar na linha abre a lista filtrada (Provas ou Finalizados).
- Excel: aba nova **"Por status"** e coluna "Status base" na aba Ocorrências (a coluna Status mostra o nome personalizado).
