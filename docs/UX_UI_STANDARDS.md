# Padrão obrigatório de UX/UI — Design System, interações e microanimações

> Diretriz **permanente** do projeto (pedido do usuário em 10/12/2026). Vale para **toda** tela, componente ou melhoria de
> interface nova ou alterada — sem precisar repetir a cada pedido. Integra (não substitui) o que já existia desde
> 06/12/2026 em `.claude/frontend.md` → "Os 20 princípios do front", "Animação" e "Leis de UX". Onde este documento e o
> `frontend.md` falarem da mesma coisa, **as classes/tokens são os mesmos** (nada de padrão paralelo).

**Objetivo:** interfaces modernas, sofisticadas, intuitivas e **muito rápidas**, com acabamento de SaaS premium. Nada de
tela genérica, componente ultrapassado, animação exagerada ou efeito que atrapalhe a produtividade.
**A interface tem de parecer rápida, não só bonita.** Cada implementação eleva a qualidade do produto, nunca reduz.

---

## 1. Os 20 princípios obrigatórios — e como aplicar aqui

O que já está pronto no projeto fica indicado (classe, token ou função). "Quando fizer sentido": se um princípio
atrapalhar naquele contexto, **não aplicar artificialmente**.

### Animação e movimento (1–12)

| # | Princípio | Regra | Já implementado |
|---|---|---|---|
| 1 | **Squash & Stretch** | Elasticidade sutil (6–18 %), volume conservado | `.ss-pop` `.ss-press` `.ss-bounce` `.ss-drop` `.ss-hover` |
| 2 | **Anticipation** | Recuo curto antes da ação (clique, saída, avanço) | `.ss-press`, `.ss-salto`, `.ss-sai`, `.ss-avanca` |
| 3 | **Staging** | Uma coisa animando por vez, no ponto de atenção; resultado da ação em destaque | regra de uso (não animar a página inteira ao carregar) |
| 4 | **Pose to Pose** | Estados definidos: repouso → antecipação → ação → assentamento | `@keyframes` com poses; `js/motion.js` (`Motion.poses`) |
| 5 | **Follow Through** | Continuidade: o que para ainda assenta; partes chegam em tempos diferentes | overshoot das `.ss-*`; `.ss-sec` com atraso |
| 6 | **Slow In & Slow Out** | Nunca `linear` em interação | `--ux-saida` (ease-out), `--ux-suave` (ease-in-out), `--ss-chega`, `--ss-parte`, `--ss-mola` |
| 7 | **Moving in Arcs** | Deslocamento A→B em curva quando houver trajeto | `Motion.arco(el, dx, dy, {altura})` |
| 8 | **Secondary Action** | Gesto de apoio depois da ação principal (ícone do botão) | filho `.ss-sec` |
| 9 | **Snappy Timing** | Rápido e responsivo — ver tabela de tempos (seção 2) | tokens `--ux-t-*` / `--ss-t-*` |
| 10 | **Exaggerated Feedback** | Feedback claro em ação importante; exagero grande só em comemoração (meta, venda) | toasts `js/toast.js`, `.ss-pop` no resultado |
| 11 | **Solid Drawing in 3D** | Profundidade consistente: camadas, sombras, base no chão | `.ss-solido`, sombras dos tokens do `style.css` |
| 12 | **Overall Appeal** | Identidade moderna e profissional; tokens de cor/raio/sombra; sem logos/personagens de terceiros | variáveis do `css/style.css` |

### Usabilidade e experiência (13–20)

| # | Princípio | Regra | Já implementado |
|---|---|---|---|
| 13 | **Fitts's Law** | Ação principal grande e perto; destrutiva longe da principal | `.alvo-fitts` |
| 14 | **Bigger Hit Areas** | Alvo ≥ 44 px no toque / ≥ 32 px no desktop, mesmo em ícones pequenos | `.alvo-amplo` (+8 px de área sem mudar o desenho) |
| 15 | **Hick's Law** | ≤ 5–7 ações visíveis por bloco; recomendada em destaque; resto em "mais ▾"; filtros avançados recolhidos | regra de layout |
| 16 | **Miller's Law** | Grupos de 7±2; números longos quebrados; listas longas agrupadas/paginadas | regra de layout |
| 17 | **Doherty Threshold** | Retorno < 400 ms; girando só depois de 400 ms; skeleton em vez de tela vazia; carregamento progressivo | `UX.aguardar(btn, promessa)` (`js/ux.js`), `.ux-esperando`, **`.ux-skel`** |
| 18 | **Postel's Law** | Aceita como a pessoa digita, grava canônico; erro diz o formato esperado | `UX.numero`, `UX.data` |
| 19 | **Jakob's Law** | Padrões conhecidos: Esc/clique fora fecha, Enter confirma, × no canto, busca no topo, voltar do navegador funciona; confirmação em toast, nunca `alert()` | `js/toast.js` |
| 20 | **Frequency of Use** | Quanto mais usado, **menos** animação e mais à mão (topo, atalho, 1 clique). Tela de operação contínua (Embalagem, listas de trabalho) = movimento mínimo | regra de decisão |
| + | Hover de linha (pedido do usuário) | Linha de tabela/lista desliza 4 px com barrinha de cor | `.ss-linhas` + `--ss-linha-cor` |

---

## 2. Padrão de animações

| Interação | Tempo | Token |
|---|---|---|
| Hover | 120–180 ms | `--ux-t-hover` (150 ms) |
| Feedback de botão | 100–180 ms | `--ux-t-botao` (140 ms) |
| Abrir menu/dropdown | 150–200 ms | `--ux-t-menu` (180 ms) |
| Modal e drawer | 180–250 ms | `--ux-t-modal` (220 ms) |
| Transição de elemento | 150–250 ms | `--ux-t-transicao` (200 ms) |
| Destaque/comemoração (raro) | até 450 ms | `--ss-t-lento` |

Curvas: **ease-out** (`--ux-saida`) para entrar/abrir; **ease-in-out** (`--ux-suave`) para trocar de estado; mola
(`--ss-mola`) só onde há squash.

Regras:
- Não animar tudo. Movimentos curtos. Nada chamativo sem motivo.
- **Nunca atrasar ou bloquear clique** durante transição (`pointer-events` liberado; a ação roda na hora).
- Respeitar `prefers-reduced-motion` (bloco no fim do `style.css`; componente novo com animação própria inclui a regra).
- Sem animação contínua em elemento operacional (exceção: indicador de carregamento enquanto carrega).

---

## 3. Padrão de interação — estados obrigatórios

Todo componente interativo tem: **default · hover · active · focus (visível, `:focus-visible`) · disabled · loading ·
success · error**.

- Nada parece clicável sem fazer algo de verdade.
- Ação importante → feedback **imediato**:
  - **Salvar**: botão afunda e desabilita na hora, girando após 400 ms (`UX.aguardar`), toast de confirmação.
  - **Excluir**: confirmação quando apaga algo que não volta; preferir exclusão lógica.
  - **Atualizar**: indicador de carregamento/skeleton; a tela não "pula".
  - **Filtrar**: resultado atualiza no lugar, sem piscar nem perder o scroll.
  - **Abrir detalhes**: drawer/modal com transição rápida e consistente (`--ux-t-modal`).
  - **Erro**: diz **o que aconteceu e como corrigir** (ex.: "ffmpeg não está instalado — sudo apt install -y ffmpeg"),
    nunca só "erro" e nunca baixar JSON de erro como arquivo.

---

## 4. Padrão de componentes

Sidebar, header, dashboard, cards, tabelas, gráficos, dropdowns, selects, modais, drawers, calendários, tooltips, toasts,
formulários, filtros e paginação **iguais em todo o sistema**. Não criar componente visualmente diferente para resolver
o mesmo problema — reutilizar o que existe (`css/style.css`, `js/layout.js`, `js/toast.js`, `js/ux.js`, `js/motion.js`)
e centralizar padrão novo no `style.css` (não em `<style>` solto de página, salvo o que é só daquela tela).

---

## 5. Qualidade visual (referência: SaaS modernos)

Hierarquia clara (título > número > rótulo) · tipografia definida · espaçamento consistente · alinhamento preciso ·
bordas discretas · sombras sutis · ícones do mesmo estilo (Font Awesome) · contraste adequado · gráficos modernos ·
**estados vazios projetados** (mensagem útil + próxima ação, não tabela vazia) · feedback refinado.
Transmitir profissionalismo, confiança e precisão.

---

## 6. Performance e produtividade

Velocidade é prioridade (alinhado a `.claude/workflow.md`: performance > escalabilidade > simplicidade…).
- Sem re-render desnecessário; sem cálculo pesado durante interação.
- Microanimação em **CSS** (transform/opacity), não em JS por quadro.
- Sem biblioteca nova sem necessidade real.
- Skeleton (`.ux-skel`) quando o carregamento passar de ~400 ms.
- Operação assíncrona nunca trava a tela (botão ocupado, resto da página utilizável).
- Preservar dados e funcionalidades existentes.
- **Nunca sacrificar performance por efeito visual.**

---

## 7. Checklist antes de toda implementação de interface

1. Analisar o padrão visual existente.
2. Verificar componentes disponíveis.
3. Reutilizar o que der.
4. Aplicar os 20 princípios conforme o contexto.
5. Garantir consistência com as outras telas.
6. Verificar responsividade (celular/TV quando a tela for usada lá).
7. Testar os estados (seção 3).
8. Verificar performance e acessibilidade (`prefers-reduced-motion`, foco visível, alvos ≥ 44/32 px).
9. Mandar **print/prévia** ao usuário antes do "aprovado" (regra do projeto).

Não redesenhar tela existente sem necessidade. Pedido **só visual** não altera regra de negócio, banco ou integração.
Não trocar componente funcional por versão pior.

---

## 8. Autonomia

Em todo pedido de criar/alterar/melhorar interface: aplicar este padrão automaticamente, decidir UX/UI com autonomia,
apontar problemas de usabilidade, propor melhoria quando houver ganho real (perguntando antes de implementar o que não
foi pedido — regra do `workflow.md`), manter o Design System, priorizar simplicidade, velocidade e produtividade.

---

## 9. Padrões aprovados para as PRÓXIMAS telas (pedido do usuário, 10/12/2026)

Aplicar **em toda tela nova ou tela alterada a partir de agora** — telas existentes só ganham isso quando forem mexidas
(nada de implementar retroativamente). Quem implementar primeiro cria o recurso compartilhado indicado (no `style.css`
ou em `js/ux.js`) e as telas seguintes reutilizam — nunca uma versão própria por página.

### 9.1 Skeleton no carregamento (telas pesadas: Vendas, ADS, BI, Relatórios e similares)
- No lugar de "Carregando…" ou tela vazia: **blocos cinza com brilho** no formato do conteúdo que vai chegar
  (KPI = retângulo do tamanho do número; tabela = 5–8 linhas de barras; gráfico = área retangular).
- Usar a classe pronta **`.ux-skel`** (`css/style.css`). O esqueleto ocupa o mesmo espaço do conteúdo final (a tela não
  "pula" quando os dados chegam) e é trocado pelo conteúdo com fade de 150 ms.
- Só aparece se a carga passar de ~300–400 ms (Doherty); carga rápida mostra direto o conteúdo.
- `prefers-reduced-motion`: bloco cinza sem o brilho (já tratado no CSS).

### 9.2 KPIs com número que sobe + minigráfico de tendência (7 dias)
- **Contagem animada** ao carregar/atualizar: o número sobe do valor anterior (ou 0) até o novo em **~600 ms** com
  ease-out, já formatado (R$, milhar, %). Criar `UX.contar(el, valor, {formato})` em `js/ux.js` na primeira tela que usar.
  Sem animação em atualização muito frequente (< 10 s) nem com reduced-motion (mostra o valor direto). Frequência de uso:
  em tela de operação contínua, só na primeira carga.
- **Minigráfico (sparkline) dos últimos 7 dias** dentro do card, embaixo do número: **SVG inline** (sem biblioteca),
  linha fina 1,5 px na cor do KPI, área com degradê suave, ponto no último dia; `title`/tooltip com o valor do dia.
  Criar `UX.sparkline(valores, {cor})` → string SVG. Variação vs. período anterior ao lado (▲ verde / ▼ vermelho, %).
- O backend devolve a série de 7 dias junto com o KPI (uma consulta agregada, com índice; nunca 7 chamadas).

### 9.3 Tabelas longas: cabeçalho fixo + densidade compacta/confortável
- **Cabeçalho fixo** ao rolar: `position: sticky; top: 0` no `<thead th>` com fundo sólido e sombra sutil quando
  rolado. Criar a classe `.ux-tabela-fixa` (no contêiner com rolagem) no `style.css`.
- **Densidade**: botão de alternância "Compacta / Confortável" no cabeçalho da tabela (ícone + rótulo, alvo ≥ 32 px).
  Compacta = padding vertical da célula ~6 px e fonte .82rem; confortável = padrão atual. Atributo `data-densidade` na
  tabela; a escolha é lembrada por tela em `localStorage` (com try/catch).
- Continua valendo o hover de linha (`.ss-linhas`).

### 9.4 Transição suave ao trocar de aba / sub-aba
- O conteúdo da aba que entra aparece com **fade de 150 ms** (opacidade 0→1 + deslocamento de 4 px, ease-out
  `--ux-saida`); a que sai some sem animação (troca imediata, não atrasa o clique). Criar `.ux-fade-in` no `style.css`.
- Sem animar a página inteira; só o painel da aba. Reduced-motion: troca seca.

### 9.5 Hover e confirmação (já usados nas Provas — padrão para todas as telas)
- **Hover de linha**: toda linha de tabela/lista desliza 4 px com barrinha de cor à esquerda (`.ss-linhas`, cor em
  `--ss-linha-cor`).
- **Hover que mostra o texto completo**: todo texto cortado com "…" (selo de status, título longo, anotação) mostra o
  conteúdo inteiro num balão ao passar o mouse — balão escuro, acima do elemento, sem cortar na borda da tabela
  (referências: selo de status com `data-dica` e o balão das anotações internas que segue o mouse em
  `js/devolucaoProvas.js`). Nunca depender só do `title` nativo para informação importante.
- **Toast de confirmação**: toda ação concluída (salvar, copiar, excluir, mover de aba, baixar) confirma com toast curto
  dizendo **o que** aconteceu e **para onde foi** (ex.: "Pedido copiado", "foi para a aba Finalizados") —
  `js/toast.js`, nunca `alert()`. Erro também em toast, dizendo como corrigir.

## 10. Fluidez e modernidade — aplicar em toda tela nova/alterada sempre que couber (pedido do usuário, 10/12/2026)

"Tudo que traga fluidez e modernidade" — escolher o que faz sentido para a tela (Hick/Frequência: não empilhar tudo).
Sempre leve: CSS/JS puro, sem biblioteca nova, respeitando `prefers-reduced-motion`.

**Resposta e velocidade percebida**
- **Atualização otimista**: ações simples e reversíveis (marcar, mover, renomear) mudam na tela na hora e confirmam em
  segundo plano; se o servidor recusar, volta ao estado anterior com toast explicando.
- **Desfazer em vez de confirmar**: exclusão lógica/arquivar mostra toast "Excluído · Desfazer" por ~6 s em vez de
  janela "Tem certeza?" (confirmação só para o que não tem volta).
- **Busca instantânea**: filtra enquanto digita (espera ~200 ms), sem botão "buscar" quando a lista já está na tela;
  destaca o termo encontrado.
- **Pré-carregar** o que provavelmente será aberto (detalhe ao passar o mouse/foco na linha) quando for barato.
- **Progresso real** em tarefa longa (envio de arquivo, gerar vídeo/PDF): barra ou "Na fila (Nº)…/Preparando…", nunca
  só um girando eterno.
- **Carregamento progressivo**: mostrar primeiro o essencial (KPIs), depois tabelas/gráficos; listas grandes em páginas
  ou "carregar mais", nunca milhares de linhas de uma vez.

**Navegação e continuidade**
- **Estado preservado**: filtros, aba, ordenação e densidade lembrados (URL/hash quando for compartilhável;
  `localStorage` para preferência). Voltar do navegador volta para onde estava.
- **Transição entre telas/abas** com fade de 150 ms (9.4); painel/drawer entra deslizando do lado (220 ms, ease-out).
- **Rolagem suave** para âncoras e para o item recém-criado/encontrado, que ganha destaque breve (pulso de cor 1,5 s).
- **Barra de ação fixa** no rodapé de formulários longos e painéis (Salvar sempre visível — Fitts).
- **Atalhos de teclado** nas telas de trabalho (`/` buscar, `N` novo, `Esc` fechar, `Ctrl+Enter` salvar), com dica
  discreta no `title` dos botões. Busca global `Ctrl+K` quando for implementada.

**Microinterações**
- Checkbox, toggle e seleção com transição curta (≤ 150 ms) e o efeito `.ss-press`.
- Botões de copiar com troca de ícone por ✓ por 1,5 s + toast.
- Contadores e badges que mudam de valor "pulam" levemente (`.ss-pop`) — só quando mudam.
- Hover em cards: elevação sutil (sombra + 2 px), não aumentar de tamanho.
- Foco visível bonito (anel na cor primária com 2–3 px de folga) em todo elemento navegável por teclado.

**Visual moderno**
- Hierarquia por **tamanho e peso** de fonte (número grande, rótulo pequeno em caixa-alta espaçada), não por excesso de cor.
- Cores com propósito: verde = bom/recuperado, vermelho = perda/erro, âmbar = atenção, azul/roxo = informação/processo.
- Cantos arredondados e sombras dos tokens do `style.css`; bordas finas e discretas; muito espaço em branco.
- Ícones da mesma família (Font Awesome) e mesmo tamanho por contexto.
- **Tempo relativo** onde ajuda ("há 5 min", "amanhã 23:59") com a data exata no hover.
- Estados vazios com ilustração leve (ícone grande suave) + frase útil + próxima ação.
- Celular: botões de ação grandes ao alcance do polegar (barra inferior em telas usadas pela equipe no celular), tabelas
  viram cartões quando não cabem.

**Nunca**: parallax, blur pesado (`backdrop-filter` em área grande), animação em loop em tela de trabalho, efeito que
atrase o clique, ou mudar o que já funciona só por estética.

## Onde está cada coisa

| Item | Arquivo |
|---|---|
| Classes de animação, tokens de tempo/curva, skeleton, reduced-motion | `css/style.css` (seções "squash & stretch", "Padrão UX/UI") |
| `UX.aguardar` / `UX.numero` / `UX.data` | `js/ux.js` |
| `Motion.poses` / `Motion.arco` | `js/motion.js` |
| Toasts | `js/toast.js` |
| Número que sobe / minigráfico (9.2) | `UX.contar(el, valor, {formato})`, `UX.sparkline(valores, {cor})` — `js/ux.js` (criados em 11/12/2026, painel da campanha ADS) |
| A criar no primeiro uso (seção 9) | `.ux-tabela-fixa`, `[data-densidade]`, `.ux-fade-in` (`style.css`) |
| Checklist detalhado e histórico | `.claude/frontend.md` |
