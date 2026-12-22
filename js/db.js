// Data layer — reads exclusively from the internal REST API backed by PostgreSQL.
// NO direct Mercado Livre API calls allowed here.
// Data flow: ML Webhook → Gateway → BullMQ Worker → PostgreSQL → Redis → this layer
//
// Configure the backend URL in localStorage: ml_backend_url
const DB = {
  BASE: localStorage.getItem('ml_backend_url') || '/api',

  // Última mensagem de erro de uma escrita (_post/_patch/_delete). Essas três
  // devolvem `null` em qualquer falha — dezenas de telas já dependem disso
  // (`if (!r)`), então mudar o retorno pra objeto quebraria todas. O efeito
  // colateral era a tela só conseguir dizer "erro desconhecido" enquanto a
  // causa real (ex.: coluna faltando no Supabase) ficava só no console.
  // Guardar aqui é aditivo: quem quiser mostrar o motivo lê `DB.lastError`.
  lastError: null,

  async _get(path, params = {}) {
    const url = new URL(`${this.BASE}${path}`, location.origin);
    Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
    try {
      const res = await fetch(url.toString(), {
        headers: { 'Content-Type': 'application/json' }
      });
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) return { error: body?.error || `HTTP ${res.status}` };
      return body;
    } catch (e) {
      console.error('[DB] GET error', path, e);
      return { error: e.message };
    }
  },

  // POST/PATCH que devolve o corpo do erro ({ error, ...detalhes }) em vez de null — a tela mostra o motivo real
  // (ex.: 409 "pedido já documentado" com prova_existente). Usado no salvar das Provas (08/12/2026).
  async _send(method, path, body) {
    try {
      const res = await fetch(new URL(`${this.BASE}${path}`, location.origin).toString(), {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      const corpo = await res.json().catch(() => ({}));
      if (!res.ok) return { ...corpo, error: corpo?.error || `HTTP ${res.status}` };
      return corpo;
    } catch (e) {
      console.error(`[DB] ${method} error`, path, e);
      return { error: e.message || 'sem conexão com o servidor' };
    }
  },

  async _patch(path, body) {
    try {
      const res = await fetch(new URL(`${this.BASE}${path}`, location.origin).toString(), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `HTTP ${res.status}`);
      }
      return await res.json();
    } catch (e) {
      console.error('[DB] PATCH error', path, e);
      this.lastError = e.message;
      return null;
    }
  },

  async _post(path, body) {
    try {
      const res = await fetch(`${this.BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `HTTP ${res.status}`);
      }
      return await res.json();
    } catch (e) {
      console.error('[DB] POST error', path, e);
      this.lastError = e.message; // ver comentário em lastError
      return null;
    }
  },

  // Upload multipart (FormData) — sem Content-Type manual, o navegador
  // define o boundary certo sozinho. Timeout próprio (AbortController):
  // sem isso, se a rede/servidor travar no meio do upload, o fetch nunca
  // resolve e a tela fica presa pra sempre — com o timeout, cai no catch
  // e devolve null como qualquer outra falha, liberando a UI.
  async _postForm(path, formData, timeoutMs = 60000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.BASE}${path}`, { method: 'POST', body: formData, signal: controller.signal });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `HTTP ${res.status}`);
      }
      return await res.json();
    } catch (e) {
      console.error('[DB] POST(form) error', path, e);
      this.lastError = e.name === 'AbortError' ? 'tempo esgotado no envio' : e.message;
      return null;
    } finally {
      clearTimeout(timer);
    }
  },

  async _delete(path) {
    try {
      const res = await fetch(`${this.BASE}${path}`, { method: 'DELETE' });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `HTTP ${res.status}`);
      }
      return await res.json();
    } catch (e) {
      console.error('[DB] DELETE error', path, e);
      this.lastError = e.message;
      return null;
    }
  },

  // ── Dashboard ──────────────────────────────────────────────
  async getDashboardKPIs()    { return this._get('/dashboard/kpis'); },
  async getDashboardPorMarketplace() { return this._get('/dashboard/por-marketplace'); },
  async getDashboardChart(period = 7) { return this._get('/dashboard/chart', { period }); },
  async getTopProducts(limit = 10)    { return this._get('/dashboard/top-products', { limit }); },
  async getAlerts()           { return this._get('/dashboard/alerts'); },

  // ── Anúncios ───────────────────────────────────────────────
  async getAnuncios(params = {})  { return this._get('/anuncios', params); },
  async getAnuncio(id)            { return this._get(`/anuncios/${id}`); },

  // ── Pedidos ────────────────────────────────────────────────
  async getPedidos(params = {})   { return this._get('/pedidos', params); },
  async getPedido(id)             { return this._get(`/pedidos/${id}`); },

  // ── Vendas ─────────────────────────────────────────────────
  async getVendas(params = {})         { return this._get('/vendas', params); },
  async getVendasDiarias(days=30)      { return this._get('/vendas/diarias', { days }); },
  async getVendasDetalhado(params={})  { return this._get('/vendas/detalhado', params); },
  // Reconsulta 1 pedido na API do ML na hora (tarifa/frete vendedor/ml_fee) —
  // usado no card "Resumo por Venda" (BI) quando a venda é recente demais
  // pra Conciliação/webhook já terem chegado. Ver modules.md.
  async atualizarVendaDetalhe(orderId) { return this._post(`/vendas/${orderId}/atualizar`, {}); },
  async setTarifaManual(orderId, tarifa) { return this._patch(`/vendas/${orderId}/tarifa`, { tarifa }); },
  async setFreteManual(orderId, frete_vendedor) { return this._patch(`/vendas/${orderId}/frete`, { frete_vendedor }); },
  async getProdutoDetalhe(id)          { return this._get(`/produtos/${id}/detalhe`); },
  async getVendasHoje()                { return this._get('/vendas/hoje'); },
  async getVendasHojeVsOntem(store_id='') { return this._get(`/vendas/hoje-vs-ontem${store_id ? '?store_id='+store_id : ''}`); },
  async getVendasPorLoja(params = {})  { return this._get('/vendas/por-loja', params); },
  async getMargemContribuicao(params = {}) { return this._get('/vendas/margem', params); },
  async updateLojaConfig(id, body)     { return this._patch(`/lojas/${id}`, body); },
  async updateLojaCredentials(id, ml_client_id, ml_client_secret) { return this._patch(`/lojas/${id}/credentials`, { ml_client_id, ml_client_secret }); },
  async updateItemCusto(id, cost)      { return this._patch(`/items/${id}/custo`, { cost }); },
  async saveObservacaoEmbalagem(id, observacao) { return this._patch(`/items/${id}/observacao-embalagem`, { observacao }); },
  async getPedidoDetalhes(id)          { return this._get(`/pedidos/${id}/detalhes`); },
  async getSkuCost(sku)                { return this._get(`/custos/${sku}`); },
  async saveSkuCost(sku, cost)         { return this._patch(`/custos/${sku}`, { cost }); },
  async saveFreteVendedor(orderId, cost) { return this._patch(`/pedidos/${orderId}/frete-vendedor`, { cost }); },

  // ── Perguntas ──────────────────────────────────────────────
  async getPerguntas(params = {}) { return this._get('/perguntas', params); },
  async responderPergunta(id, text) { return this._post(`/perguntas/${id}/responder`, { text }); },
  async excluirPergunta(id) { return this._delete(`/perguntas/${id}`); },

  // ── Mensagens ──────────────────────────────────────────────
  async getMensagens(params = {}) { return this._get('/mensagens', params); },

  // ── Clientes ───────────────────────────────────────────────
  async getClientes(params = {})  { return this._get('/clientes', params); },
  async getReativar(params = {})          { return this._get('/transmissao/reativar', params); },   // v196
  async marcarTransmissaoEnviada(storeId, obs) { return this._post('/transmissao/enviado', { store_id: storeId, obs }); },
  async salvarLembreteTransmissao(dias)   { return this._patch('/transmissao/lembrete', { dias }); },
  async salvarMinComprasTransmissao(n)    { return this._patch('/transmissao/lembrete', { min_compras: n }); },   // v196.3
  async getCliente(id, params = {}) { return this._get(`/clientes/${encodeURIComponent(id)}`, params); },   // v195: modal do cliente
  async analisarPerfilCliente(id, storeId) { return this._post(`/clientes/${encodeURIComponent(id)}/perfil-ia${storeId ? '?store_id=' + encodeURIComponent(storeId) : ''}`, {}); },   // v197: IA

  // ── Lojas ──────────────────────────────────────────────────
  async getLojas()                { return this._get('/lojas'); },
  async getAlteracoes(days=7, store_id='') { return this._get(`/alteracoes?days=${days}&store_id=${encodeURIComponent(store_id)}`); },

  // ── Lojas — Amazon ─────────────────────────────────────────
  // Ao contrário de _post/_patch (que descartam o corpo do erro e retornam
  // null), estes preservam { error: "..." } do backend em caso de falha,
  // para exibir a mensagem exata dentro do modal em vez de um erro genérico.
  async getLojasAmazon()           { return this._get('/lojas/amazon'); },
  async addLojaAmazon(data) {
    try {
      const res = await fetch(new URL(`${this.BASE}/lojas/amazon`, location.origin).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) return { error: body?.error || `HTTP ${res.status}` };
      return body;
    } catch (e) {
      console.error('[DB] POST error', '/lojas/amazon', e);
      return { error: e.message };
    }
  },
  async deleteLojaAmazon(id) {
    try {
      const res = await fetch(new URL(`${this.BASE}/lojas/amazon/${id}`, location.origin).toString(), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' }
      });
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) return { error: body?.error || `HTTP ${res.status}` };
      return body;
    } catch (e) {
      console.error('[DB] DELETE error', `/lojas/amazon/${id}`, e);
      return { error: e.message };
    }
  },

  // ── Dashboard Amazon (isolado — não reutiliza rotas do ML) ──
  async getAmazonKpis()     { return this._get('/amazon/kpis'); },
  async getAmazonPedidos()  { return this._get('/amazon/pedidos'); },
  async getAmazonProdutos(params = {}) { return this._get('/amazon/produtos', params); },
  async getAmazonStatus()   { return this._get('/amazon/status'); },

  // ── Dashboard Shopee (isolado — não reutiliza rotas do ML) ──
  async getShopeeKpis()     { return this._get('/shopee/kpis'); },
  async getShopeePedidos()  { return this._get('/shopee/pedidos'); },
  async getShopeeProdutos(params = {}) { return this._get('/shopee/produtos', params); },
  async getShopeeStatus()   { return this._get('/shopee/status'); },
  async getShopeeLojas()    { return this._get('/shopee/lojas'); },
  async renomearShopeeLoja(id, nickname) { return this._patch(`/shopee/lojas/${id}`, { nickname }); },
  async getShopeeEstoquePreco(params = {}) { return this._get('/shopee/estoque-preco', params); },
  async aplicarShopeeEstoquePreco(changes) { return this._post('/shopee/anuncios/aplicar', { changes }); },
  async getShopeePrecificador(params = {}) { return this._get('/shopee/precificador', params); },
  async getShopeeSimulacaoPrecificador(params = {}) { return this._get('/shopee/precificador/simular', params); },
  async salvarShopeeCusto(item_id, model_id, cost) { return this._post('/shopee/custo', { item_id, model_id, cost }); },
  async getShopeePromocoes(params = {}) { return this._get('/shopee/promocoes', params); },
  async getShopeePromocaoItens(tipo, promoId) { return this._get(`/shopee/promocoes/${tipo}/${encodeURIComponent(promoId)}/itens`); },
  async getShopeePromocaoRelampagoLoja(storeId) { return this._get(`/shopee/promocoes/relampago/${encodeURIComponent(storeId)}`); },
  async getShopeeProblemas(params = {}) { return this._get('/shopee/problemas', params); },
  async getShopeeDevolucoes(params = {}) { return this._get('/shopee/devolucoes', params); },
  async getShopeeExecutivo(params = {}) { return this._get('/shopee/executivo', params); },
  async getShopeePerformance(params = {}) { return this._get('/shopee/performance', params); },
  async getShopeeIaSocio(store_id) { return this._post('/shopee/ia-socio', { store_id }); },
  async getShopeeScore(params = {}) { return this._get('/shopee/score', params); },
  async getShopeeVendas(params = {})   { return this._get('/shopee/vendas', params); },
  async getShopeeAnuncios(params = {}) { return this._get('/shopee/anuncios', params); },
  async getShopeeFinanceiro(params = {}) { return this._get('/shopee/financeiro', params); },
  async getShopeeChat(params = {}) { return this._get('/shopee/chat', params); },
  async getShopeeChatMensagens(conversationId) { return this._get(`/shopee/chat/${encodeURIComponent(conversationId)}/mensagens`); },
  async responderShopeeChat(conversation_id, text) { return this._post('/shopee/chat/responder', { conversation_id, text }); },

  // ── Dashboard TikTok Shop (isolado — Fase 1: só vendas, ver .claude/tiktok.md) ──
  async getTiktokKpis()    { return this._get('/tiktok/kpis'); },
  async getTiktokPedidos() { return this._get('/tiktok/pedidos'); },
  async getTiktokStatus()  { return this._get('/tiktok/status'); },
  async getTiktokVendas(params = {})   { return this._get('/tiktok/vendas', params); },
  async getTiktokProdutos(params = {}) { return this._get('/tiktok/produtos', params); },

  // ── Análise de Produtos (Fase 1 — ver .claude/analise-produtos.md) ──
  async getProdutosAnalise() { return this._get('/analise/produtos'); },
  async getProdutoAnalise(id) { return this._get(`/analise/produtos/${id}`); },
  async criarProdutoAnalise(data) { return this._post('/analise/produtos', data); },
  async editarProdutoAnalise(id, data) { return this._post(`/analise/produtos/${id}/editar`, data); },
  async excluirProdutoAnalise(id) { return this._post(`/analise/produtos/${id}/excluir`, {}); },
  async ativarColetaProduto(id) { return this._post(`/analise/produtos/${id}/ativar`, {}); },
  async finalizarColetaProduto(id) { return this._post(`/analise/produtos/${id}/finalizar`, {}); },
  async analisarProduto(id) { return this._post(`/analise/produtos/${id}/analisar`, {}); },
  async addAnuncioManual(id, data) { return this._post(`/analise/produtos/${id}/anuncio`, data); },
  async editarAnuncio(adId, data) { return this._post(`/analise/anuncios/${adId}/editar`, data); },
  async excluirAnuncio(adId) { return this._post(`/analise/anuncios/${adId}/excluir`, {}); },
  async toggleMonitorarAnuncio(adId, on) { return this._post(`/analise/anuncios/${adId}/monitorar`, { monitorar: on }); },

  // ── Horários & Dias ────────────────────────────────────────
  async getHorarios(period='7', store_id='') { return this._get(`/analises/horarios?period=${period}&store_id=${encodeURIComponent(store_id)}`); },
  async getDiasSemana(days=90)    { return this._get(`/analises/dias-semana?days=${days}`); },

  // ── Produtos ───────────────────────────────────────────────
  async getEstoqueParado(params = {})        { return this._get('/analises/estoque-parado', params); },
  async getProdutos(params = {})             { return this._get('/produtos', params); },
  async getPerformance(params={})            { return this._get('/produtos/performance', params); },
  async getProdutosPerformance(params={})    { return this._get('/produtos/performance', params); },
  async getProdutoHistoricoDiario(id, params={}) { return this._get(`/produtos/${id}/historico-diario`, params); },
  async getVisitasAnuncio(id, days=30) { return this._get(`/anuncios/${id}/visitas`, { days }); },

  // ── Vendas ML Turbo (fonte financeira oficial) ─────────────
  async getTurboKpis(params={})      { return this._get('/turbo/kpis', params); },
  async getTurboSales(params={})     { return this._get('/turbo/sales', params); },
  async getTurboCharts(params={})    { return this._get('/turbo/charts', params); },
  async getTurboFiltersMeta()        { return this._get('/turbo/filters-meta'); },

  // ── Metrizap (fonte de "Vendas e Custos" — pages/vendas.html) ──
  async getMetrizapResumo(params={})  { return this._get('/metrizap/resumo', params); },
  async getMetrizapVendas(params={})  { return this._get('/metrizap/vendas', params); },
  async getMetrizapContas()           { return this._get('/metrizap/contas'); },
  async addMetrizapConta(body)        { return this._post('/metrizap/contas', body); },
  async getMetrizapAds(params={})     { return this._get('/metrizap/ads', params); },
  async saveMetrizapAds(body)         { return this._post('/metrizap/ads', body); },
  async uploadMetrizap(conta, file) {
    const fd = new FormData();
    fd.append('conta', conta);
    fd.append('file', file);
    try {
      const res = await fetch(`${this.BASE}/metrizap/upload`, { method: 'POST', body: fd });
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) { this.lastError = body?.error || `HTTP ${res.status}`; return null; }
      return body;
    } catch (e) {
      console.error('[DB] uploadMetrizap error', e);
      this.lastError = e.message;
      return null;
    }
  },

  // ── Publicidade & Concorrentes ─────────────────────────────
  async getPublicidade()          { return this._get('/publicidade'); },
  async getConcorrentes(itemId)   { return this._get('/concorrentes', { itemId }); },

  // ── Comparativos ───────────────────────────────────────────
  async getPeriodoVsPeriodo(p1, p2) { return this._get('/comparativos/periodos', { p1, p2 }); },
  async getEvolucaoDiaria(days=30)  { return this._get('/comparativos/evolucao', { days }); },
  async getCurvaABC(params = {})    { return this._get('/comparativos/curva-abc', params); },

  // ── Análise de Vendas do Mês (BI) ────────────────────────────
  async getAnaliseVendasMes(params = {}) { return this._get('/analises/vendas-mes', params); },
  async getVendasDoDia(date, store_id='') { return this._get('/analises/vendas-mes/dia', { date, store_id }); },
  async getDiaHistorico(params = {}) { return this._get('/analises/vendas-mes/dia-historico', params); },

  // ── Rankeamento de anúncios ──────────────────────────────────
  async getRankingAds(marketplace = '', fase = '', store_id = '', ciclo = '') { return this._get('/ranking/ads', { marketplace, fase, store_id, ciclo }); },
  async buscarRankingItems(q = '', marketplace = '', store_id = '') { return this._get('/ranking/buscar', { q, marketplace, store_id }); },
  // `fase` opcional (v88) — permite adicionar direto no estágio Catálogo
  // (Buy Box), sem passar por 'rankeando' primeiro. Omitido = 'rankeando'.
  async addRankingAd(ml_id, milestone_every, fase) { return this._post('/ranking/ads', { ml_id, milestone_every, fase }); },
  async patchRankingAd(id, body)     { return this._patch(`/ranking/ads/${id}`, body); },
  async removeRankingAd(id)          { return this._delete(`/ranking/ads/${id}`); },
  async getRankingEventos(id, limit = 100) { return this._get(`/ranking/ads/${id}/eventos`, { limit }); },
  async novoCicloRankingAd(id)       { return this._post(`/ranking/ads/${id}/ciclo`, {}); },
  async getRankingCiclos(id)         { return this._get(`/ranking/ads/${id}/ciclos`); },
  // Série diária (30 dias, zero-preenchida) + totais 15d/30d — botão "Ver
  // vendas" do card Catálogo (v88.2).
  async getRankingVendasPeriodo(id)  { return this._get(`/ranking/ads/${id}/vendas-periodo`); },
  async getRankingPrecos(id)         { return this._get(`/ranking/ads/${id}/precos`); },
  // Lança manualmente uma entrada no histórico de preço (botão "Lançar no
  // histórico" do bloco de campanha) — mesmo formato dos eventos automáticos
  // do webhook de item (de→para), sem WS/Telegram (é o usuário documentando o
  // preço da campanha, não uma mudança real detectada). Ver rankeamento.md.
  async registrarRankingPreco(id, de, para) { return this._post(`/ranking/ads/${id}/precos`, { de, para }); },
  async vincularRankingAd(id, ml_id, tipo = 'catalogo') { return this._post(`/ranking/ads/${id}/links`, { ml_id, tipo }); },
  async desvincularRankingLink(id, linkId)              { return this._delete(`/ranking/ads/${id}/links/${linkId}`); },
  async getRankingNotas(id)          { return this._get(`/ranking/ads/${id}/notas`); },
  // tipo (v80) transforma a nota em INTERVENÇÃO medida: carimba baseline e o
  // efeito volta calculado no GET. Sem tipo = anotação livre, como antes.
  async addRankingNota(id, texto, tipo) { return this._post(`/ranking/ads/${id}/notas`, { texto, tipo }); },
  async delRankingNota(id, notaId)   { return this._delete(`/ranking/ads/${id}/notas/${notaId}`); },
  async getRankingAlerts(id)         { return this._get(`/ranking/ads/${id}/alerts`); },
  async agendarRankingAlert(id, scheduled_at, message) { return this._post(`/ranking/ads/${id}/alerts`, { scheduled_at, message }); },

  // ── Usuários de acesso restrito (staff) — só admin, ver auth-staff.md ──
  async getUsuarios()                    { return this._get('/usuarios'); },
  async addUsuario(username, password, role) { return this._post('/usuarios', { username, password, role }); },
  async updateUsuario(id, body)          { return this._patch(`/usuarios/${id}`, body); },
  async removeUsuario(id)                { return this._delete(`/usuarios/${id}`); },

  // ── Inteligência de Negócio (BI) — dados operacionais (Postgres principal) ──
  async getBiPainel(period = 30, store_id = '') { return this._get('/bi/painel', { period, store_id }); },
  // `extra` opcional: { date_from, date_to, category_id } — período explícito
  // (Hoje/Ontem/Mês atual/Mês anterior/personalizado) e filtro de categoria,
  // usados hoje só em bi-margem.html (Visão Geral). Quando presentes, o
  // backend ignora `days` e usa o intervalo explícito — ver business-rules.md.
  async getBiMargem(days = 30, store_id = '', extra = {}) { return this._get('/bi/margem', { days, store_id, ...extra }); },
  // Analista Ecom — Central de Precificação.
  async getAnalistaEcom(store_id = '')             { return this._get('/bi/analista-ecom', { store_id }); },
  async getAnalistaEcomConfig()                    { return this._get('/bi/analista-ecom/config'); },
  async patchAnalistaEcomConfig(body)              { return this._patch('/bi/analista-ecom/config', body); },
  async setAnalistaEcomTarifaCategoria(body)        { return this._post('/bi/analista-ecom/tarifas-categoria', body); },
  async delAnalistaEcomTarifaCategoria(categoryId)  { return this._delete(`/bi/analista-ecom/tarifas-categoria/${encodeURIComponent(categoryId)}`); },
  async getAnalistaEcomHistorico(mlId)              { return this._get(`/bi/analista-ecom/item/${encodeURIComponent(mlId)}/historico`); },
  async getRaioXAnuncio(mlId)                       { return this._get(`/bi/analista-ecom/item/${encodeURIComponent(mlId)}/raio-x`); },
  async setAnalistaEcomMargemAlvoItem(mlId, margem_alvo_pct) { return this._patch(`/bi/analista-ecom/item/${encodeURIComponent(mlId)}/margem-alvo`, { margem_alvo_pct }); },
  async setAnalistaEcomFreteItem(mlId, frete) { return this._patch(`/bi/analista-ecom/item/${encodeURIComponent(mlId)}/frete`, { frete }); },
  async getBiMargemNarrativa(days = 30, store_id = '', extra = {}) { return this._post('/bi/margem/narrativa', { days, store_id, ...extra }); },
  async getBiMargemProduto(itemId, days = 60, store_id = '') { return this._get(`/bi/margem/produto/${encodeURIComponent(itemId)}`, { days, store_id }); },
  // Vendas por Estágio (integração com o módulo Rankeamento) — ver rankeamento.md/business-rules.md.
  async getBiRankeamento(days = 30, store_id = '', extra = {}) { return this._get('/bi/rankeamento', { days, store_id, ...extra }); },
  // IA Estrategista (v122) — /api/bi/ia-estrategista. _post/_patch devolvem null em erro (motivo em DB.lastError).
  async getIaEstrategista(days = 14, store_id = '', refresh = false) { return this._get('/bi/ia-estrategista', { days, store_id, refresh: refresh ? 1 : null }); },
  async getIaEstrategistaAnuncio(id, days = 14, store_id = '') { return this._get(`/bi/ia-estrategista/anuncio/${id}`, { days, store_id }); },
  async gerarIaEstrategistaAnalise(id, days = 14, store_id = '', force = false) { return this._post(`/bi/ia-estrategista/anuncio/${id}/analise`, { days, store_id, force }); },
  async gerarIaEstrategistaLote(days = 14, store_id = '', limite = 10) { return this._post('/bi/ia-estrategista/analise-lote', { days, store_id, limite }); },
  async getIaEstrategistaAcoes(params = {}) { return this._get('/bi/ia-estrategista/acoes', params); },
  async criarIaEstrategistaAcao(body) { return this._post('/bi/ia-estrategista/acoes', body); },
  async atualizarIaEstrategistaAcao(id, body) { return this._patch(`/bi/ia-estrategista/acoes/${id}`, body); },
  // Relatório em PDF (botão "Gerar Relatório") — mesmo filtro da tela +
  // comparativo com o período anterior e a mesma janela do mês passado.
  async getBiRankeamentoRelatorio(days = 30, store_id = '', extra = {}) { return this._get('/bi/rankeamento/relatorio', { days, store_id, ...extra }); },
  async getBiAcoesStatus() { return this._get('/bi/margem/acoes-status'); },
  async patchBiAcaoStatus(item_id, tipo, status, nota) { return this._patch('/bi/margem/acoes-status', { item_id, tipo, status, nota }); },
  async getBiAcoesFeedback() { return this._get('/bi/margem/acoes-feedback'); },
  // Agente Financeiro — 4 relatórios sob demanda (botão), cruzando Postgres
  // operacional + Supabase Financeiro. `ia=false` pula a interpretação da IA
  // (só os números determinísticos, mais rápido/sem custo). Ver .claude/modules.md.
  async getAgenteFinanceiroDre(mes, ano, ia = true) { return this._get('/bi/agente-financeiro/dre', { mes, ano, ia: ia ? 1 : 0 }); },
  async getAgenteFinanceiroFluxo(dias = 30, ia = true) { return this._get('/bi/agente-financeiro/fluxo', { dias, ia: ia ? 1 : 0 }); },
  async getAgenteFinanceiroContasAPagar(ia = true) { return this._get('/bi/agente-financeiro/contas-a-pagar', { ia: ia ? 1 : 0 }); },
  async getAgenteFinanceiroCruzamentoMl(days = 30, store_id = '', ia = true) { return this._get('/bi/agente-financeiro/cruzamento-ml', { days, store_id, ia: ia ? 1 : 0 }); },
  // Estágio atual (fase) de um lote de item_id — usado pra "taggear" vendas
  // com o estágio de rankeamento do anúncio. Devolve só quem está rastreado
  // (item_ids sem rankeamento não aparecem no objeto de resposta).
  async getRankingFaseLote(itemIds) { return this._post('/ranking/fase-lote', { item_ids: itemIds }); },

  // ── Módulo Financeiro (Supabase separado, read-only) ─────────
  async getFinanceiroStatus()        { return this._get('/financeiro/status'); },
  async getFinanceiroTabelas()       { return this._get('/financeiro/tabelas'); },
  async getFinanceiroTabela(nome, limit = 50) { return this._get(`/financeiro/tabela/${encodeURIComponent(nome)}`, { limit }); },
  async getFinanceiroDados(nome, limit = 1000, order = '', filtro = '') { return this._get(`/financeiro/dados/${encodeURIComponent(nome)}`, { limit, order, filtro }); },

  // ── Inteligência de Vendas (BI — ranking de produtos sobre o Financeiro) ──
  async getBiVendasProdutos(params = {}) { return this._get('/bi/vendas/produtos', params); },
  async getBiVendasResumo(params = {})   { return this._get('/bi/vendas/resumo', params); },
  async getBiVendasLojas(params = {})    { return this._get('/bi/vendas/lojas', params); },
  async getBiVendasLojaDias(storeId, params = {}) { return this._get(`/bi/vendas/lojas/${encodeURIComponent(storeId)}/dias`, params); },
  async getBiVendasCurvaAbc(params = {})  { return this._get('/bi/vendas/curva-abc', params); },
  async getBiVendasLogistica(params = {}) { return this._get('/bi/vendas/logistica', params); },
  async getBiVendasAlertasQueda(params = {}) { return this._get('/bi/vendas/alertas-queda', params); },
  async getBiVendasPareto(params = {})   { return this._get('/bi/vendas/pareto', params); },
  // Comprovante fiscal: sobe o arquivo pro Storage do Supabase (via servidor) e
  // devolve o caminho, que é gravado em compras_cmv.xml_url.
  async uploadFinanceiroArquivo(formData) { return this._postForm('/financeiro/arquivo', formData); },
  // v180 — Despesa pelo celular: foto da nota → IA devolve {leitura:{valor,data,fornecedor,cnpj,descricao,categoria_id,tipo,legivel,observacao}} (não grava nada).
  async lerNotaDespesa(formData)          { return this._postForm('/financeiro/despesa/ler-nota', formData, 120000); },
  // v186 — Análise Tributária (.claude/analise-tributaria.md)
  async tributarioResumo()                    { return this._get('/financeiro/tributario/resumo'); },
  // Vendas por Estado (pages/vendas-estado.html): periodo = hoje|ontem|7|30|90; marketplace = ''|ML|SHOPEE|TIKTOK.
  async vendasEstado(periodo, marketplace, empresa) { return this._get('/vendas-estado', { periodo, marketplace: marketplace || '', empresa: empresa || '' }); },
  async vendasEstadoProdutos(uf, periodo, marketplace, empresa) { return this._get('/vendas-estado/produtos', { uf, periodo, marketplace: marketplace || '', empresa: empresa || '' }); },
  async vendasEstadoCidades(uf, periodo, marketplace, empresa) { return this._get('/vendas-estado/cidades', { uf: uf || '', periodo, marketplace: marketplace || '', empresa: empresa || '' }); },
  async vendasEstadoEvolucao(marketplace, empresa) { return this._get('/vendas-estado/evolucao', { marketplace: marketplace || '', empresa: empresa || '' }); },
  async tributarioEstados(dias, empresa)      { return this._get('/financeiro/tributario/estados', { dias, empresa: empresa || '' }); },
  async tributarioFornecedores(empresa)       { return this._get('/financeiro/tributario/fornecedores', { empresa: empresa || '' }); },
  async tributarioSalvarLojas(mapa)           { return this._patch('/financeiro/tributario/lojas', { mapa }); },
  async tributarioSimuladorCbs(params)       { return this._get('/financeiro/tributario/simulador-cbs', params || {}); },
  async tributarioPgdas()                    { return this._get('/financeiro/tributario/pgdas'); },
  async tributarioSalvarPgdas(dados)         { return this._post('/financeiro/tributario/pgdas', dados); },
  async tributarioApagarPgdas(cnpj, periodo) { return this._delete(`/financeiro/tributario/pgdas/${encodeURIComponent(cnpj)}/${encodeURIComponent(periodo)}`); },
  async tributarioNcm(params)                 { return this._get('/financeiro/tributario/ncm', params || {}); },
  async tributarioSalvarNcm(itemId, ncm, aplicarIguais) { return this._patch('/financeiro/tributario/ncm/' + encodeURIComponent(itemId), { ncm, aplicar_iguais: !!aplicarIguais }); },
  financeiroArquivoUrl(path)              { return `${this.BASE}/financeiro/arquivo/${String(path||'').split('/').map(encodeURIComponent).join('/')}`; },
  async addFinanceiroRow(nome, obj)        { return this._post(`/financeiro/dados/${encodeURIComponent(nome)}`, obj); },
  async updateFinanceiroRow(nome, id, obj) { return this._patch(`/financeiro/dados/${encodeURIComponent(nome)}/${encodeURIComponent(id)}`, obj); },
  async deleteFinanceiroRow(nome, id)      { return this._delete(`/financeiro/dados/${encodeURIComponent(nome)}/${encodeURIComponent(id)}`); },
  async upsertFinanceiroRows(nome, rows, onConflict) { return this._post(`/financeiro/dados-upsert/${encodeURIComponent(nome)}`, { rows, onConflict }); },
  // Fechamento Mensal — checklist, status (open/in_progress/closed), e-mail.
  // ADS Campanha ML (v197.38, Operacional) — .claude/api.md → /api/ml-ads
  async mlAdsResumo(params = {})            { return this._get('/ml-ads/resumo', params); },
  async mlAdsAlertas(store_id = '')         { return this._get('/ml-ads/alertas', { store_id }); },
  async mlAdsDiario(p = {})              { return this._get('/ml-ads/diario', p); },   // aba Gasto diário (v197.45)
  async mlAdsDia(dia, lojas = '')         { return this._get('/ml-ads/dia', { dia, lojas }); },   // drawer do dia (v197.46)
  async mlAdsMetas()                        { return this._get('/ml-ads/metas'); },
  async mlAdsSalvarMetas(body)              { return this._patch('/ml-ads/metas', body); },
  async mlAdsSincronizar()                  { return this._post('/ml-ads/sync', {}); },
  async mlAdsAnaliseIa(params = {})         { return this._get('/ml-ads/analise-ia', params); },
  async mlAdsGerarAnaliseIa(body)           { return this._post('/ml-ads/analise-ia', body); },
  async mlAdsCampanha(id, p = {})           { return this._get(`/ml-ads/campanha/${encodeURIComponent(id)}`, p); },   // painel da campanha (11/12/2026)
  async mlAdsCampanhaHistorico(id, p = {}) { return this._get(`/ml-ads/campanha/${encodeURIComponent(id)}/historico`, p); },
  async assistenteCards()                 { return this._get('/assistente/cards'); },
  async assistenteAcao(body)               { return this._send('POST', '/assistente/acao', body); },
  async assistenteHistorico()              { return this._get('/assistente/historico'); },
  async assistenteRascunho(tipo, ref)      { return this._get('/assistente/rascunho', { tipo, ref }); },
  async assistenteGerarRascunho(tipo, ref) { return this._send('POST', `/assistente/rascunho/${tipo}/${encodeURIComponent(ref)}`, {}); },
  async assistenteFornecedores()           { return this._get('/assistente/fornecedores'); },
  async assistenteSalvarFornecedor(f)      { return this._send(f.id ? 'PUT' : 'POST', `/assistente/fornecedores${f.id ? '/' + f.id : ''}`, f); },
  async assistenteApagarFornecedor(id)     { return this._send('DELETE', `/assistente/fornecedores/${id}`); },
  async assistenteLigarFornecedor(item_id, fornecedor_id, ordem = 1) { return this._send('PUT', '/assistente/fornecedor-item', { item_id, fornecedor_id, ordem }); },
  async assistenteEmbalagem(dia)           { return this._get('/assistente/embalagem', dia ? { dia } : {}); },
  async assistentePerguntar(pergunta, dia) { return this._send('POST', '/assistente/perguntar', { pergunta, dia }); },
  async assistenteFila(pessoas)            { return this._get('/assistente/fila', pessoas ? { pessoas } : {}); },
  async assistenteVendas(hoje)             { return this._get('/assistente/vendas', hoje ? { hoje: 1 } : {}); },
  async assistenteResultados()             { return this._get('/assistente/resultados'); },
  async assistentePedidos(abertos)         { return this._get('/assistente/pedidos', abertos ? { abertos: 1 } : {}); },
  async assistenteCriarPedido(body)        { return this._send('POST', '/assistente/pedidos', body); },
  async assistentePedidoAtualizar(id, body) { return this._send('PATCH', `/assistente/pedidos/${id}`, body); },
  async assistenteRascunhoAcao(id, acao, texto) { return this._send('POST', `/assistente/rascunho/${id}/${acao}`, texto != null ? { texto } : {}); },
  async mlAdsMetricaIa(id, p = {})        { return this._get(`/ml-ads/campanha/${encodeURIComponent(id)}/metrica-ia`, p); },
  async mlAdsGerarMetricaIa(id, body = {}) { return this._send('POST', `/ml-ads/campanha/${encodeURIComponent(id)}/metrica-ia`, body); },
  async mlAdsCampanhaIa(id, p = {})         { return this._get(`/ml-ads/campanha/${encodeURIComponent(id)}/analise-ia`, p); },
  async mlAdsGerarCampanhaIa(id, body)      { return this._send('POST', `/ml-ads/campanha/${encodeURIComponent(id)}/analise-ia`, body); },
  // Extrato Bancário (OFX) — .claude/extrato-ofx.md
  async ofxContas()                          { return this._get('/financeiro/extrato-ofx/contas'); },
  async ofxImportar(formData)                { return this._postForm('/financeiro/extrato-ofx/importar', formData, 120000); },
  async ofxResumo(mes, contaId)              { return this._get('/financeiro/extrato-ofx/resumo', { mes, conta_id: contaId || '' }); },
  async ofxLancamentos(params)               { return this._get('/financeiro/extrato-ofx/lancamentos', params); },
  async ofxCorrigir(id, body)                { return this._patch(`/financeiro/extrato-ofx/lancamentos/${id}`, body); },
  async ofxAnaliseIa(mes, contaId)           { return this._post('/financeiro/extrato-ofx/analise-ia', { mes, conta_id: contaId || 0 }); },
  async ofxMensal(contaId)                   { return this._get('/financeiro/extrato-ofx/mensal', { conta_id: contaId || '' }); },
  async ofxRecalcularMensal()                { return this._post('/financeiro/extrato-ofx/mensal/recalcular', {}); },
  async ofxCompetencia(ids, mes)             { return this._patch('/financeiro/extrato-ofx/competencia', { ids, mes }); },
  async ofxPreviaApagar(params)              { return this._get('/financeiro/extrato-ofx/dados/previa', params); },
  async ofxApagar(params)                    { return this._delete('/financeiro/extrato-ofx/dados?' + new URLSearchParams(params)); },
  async ofxNovaCategoria(body)               { return this._post('/financeiro/extrato-ofx/categorias', body); },
  async ofxApagarCategoria(id)               { return this._delete(`/financeiro/extrato-ofx/categorias/${encodeURIComponent(id)}`); },
  async getFechamentoResumo(ano)                { return this._get('/financeiro/fechamento/resumo', { ano }); },
  async getFechamentoMes(ano, mes)              { return this._get(`/financeiro/fechamento/${ano}/${mes}`); },
  async iniciarFechamento(ano, mes)             { return this._post(`/financeiro/fechamento/${ano}/${mes}/iniciar`, {}); },
  async patchFechamentoChecklist(ano, mes, body){ return this._patch(`/financeiro/fechamento/${ano}/${mes}/checklist`, body); },
  async finalizarFechamento(ano, mes)           { return this._post(`/financeiro/fechamento/${ano}/${mes}/finalizar`, {}); },
  async reabrirFechamento(ano, mes)             { return this._post(`/financeiro/fechamento/${ano}/${mes}/reabrir`, {}); },

  // ── Top Vendas Online (dashboard matinal) ────────────────────
  async getResumoOntem()       { return this._get('/dashboard/resumo-ontem'); },
  async getTopVendasDia()      { return this._get('/dashboard/top-vendas-dia'); },
  async getResumoSemanalDash() { return this._get('/dashboard/resumo-semanal'); },
  async getAlertasDia()        { return this._get('/dashboard/alertas-dia'); },

  // ── Alertas ────────────────────────────────────────────────
  async getReposicao(p={})        { return this._get(`/alertas/reposicao?threshold=${p.threshold||15}&store_id=${p.store_id||''}`); },
  async getRupturaEstoque(p={})   { return this._get('/alertas/ruptura', p); },
  async getCancelamentos(params)  { return this._get('/alertas/cancelamentos', params); },
  async getDevolucoes(params)          { return this._get('/alertas/devolucoes', params); },
  async saveDevolucaoNote(id, note)    { return this._patch(`/alertas/devolucoes/${id}/note`, { note }); },
  async saveDevolucaoPrejuizo(id, prejuizo) { return this._patch(`/alertas/devolucoes/${id}/prejuizo`, { prejuizo }); },
  async saveDevolucaoChamado(id, abertura_chamado) { return this._patch(`/alertas/devolucoes/${id}/abertura-chamado`, { abertura_chamado }); },
  async saveDevolucaoSituacao(id, situacao, label) { return this._post(`/alertas/devolucoes/${id}/situacao`, { situacao, label }); },
  async atualizarDevolucaoStatus(id) {
    // Fetch próprio (não usa _post) pra preservar a mensagem de erro do corpo
    // — inclusive o 429 amigável — em vez de virar null no catch genérico.
    try {
      const res = await fetch(`${this.BASE}/alertas/devolucoes/${id}/atualizar-status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      return await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    } catch (e) { return { error: e.message }; }
  },
  async getDevolucoesEvolucao(params = {}) { return this._get('/alertas/devolucoes/evolucao', params); },
  async getAnunciosProblema(p={})  { return this._get('/alertas/anuncios-problema', p); },
  async getQualidadeAnuncio(p={})  { return this._get('/qualidade-anuncio', p); },
  async getQualidadeAnuncioHistorico(itemId, p={}) { return this._get(`/qualidade-anuncio/${itemId}/historico`, p); },
  async getQualidadeAnuncioHistoricoMedio(p={}) { return this._get('/qualidade-anuncio/historico-medio', p); },
  async getQualidadeAnuncioConcorrentes(itemId) { return this._get(`/qualidade-anuncio/${itemId}/concorrentes`); },
  async getItemPromotion(item_id, store_id) { return this._get(`/items/${item_id}/promotion`, { store_id }); },
  async syncAnunciosPerformance(body={}) {
    return fetch(`${this.BASE}/alertas/anuncios-performance/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json()).catch(e => ({ error: e.message }));
  },

  // ── Webhooks ───────────────────────────────────────────────
  async getWebhookLogs(params={}) { return this._get('/webhooks/logs', params); },
  async getWebhookConfig()        { return this._get('/webhooks/config'); },
  async saveWebhookConfig(body)   { return this._post('/webhooks/config', body); },

  // ── Promoções ──────────────────────────────────────────────
  async getPromocoes(params={})          { return this._get('/promocoes', params); },
  async getPromoMonitor(params={})       { return this._get('/promo-monitor', params); },   // v193
  async conferirPromoAgora(itemId)      { return this._post(`/promo-monitor/conferir/${encodeURIComponent(itemId)}`, {}); },   // v193.4
  async salvarPrecoDesejado(itemId, preco, semPromocao) { return this._patch(`/promo-monitor/preco-desejado/${encodeURIComponent(itemId)}`, { preco, sem_promocao: !!semPromocao }); },   // v193.2/.3
  // Adicionar Promoções (aba) — ver/aderir/sair de campanha, sob demanda.
  async getPromoCampanhas(store_id)      { return this._get('/promocoes/campanhas', { store_id }); },
  async getPromoElegibilidade(promotionId, store_id, item_id, promotion_type) { return this._get(`/promocoes/campanha/${promotionId}/elegibilidade`, { store_id, item_id, ...(promotion_type ? { promotion_type } : {}) }); },
  async aderirPromocao(body)             { return this._post('/promocoes/aderir', body); },
  async getLojaDoItem(item_id)           { return this._get('/promocoes/loja-do-item', { item_id }); },   // v197.5
  async sairPromocao(body)               { return this._post('/promocoes/sair', body); },

  // ── Config Telegram ────────────────────────────────────────
  async getTelegramConfig()           { return this._get('/config/telegram'); },
  async saveTelegramConfig(body)      { return this._patch('/config/telegram', body); },
  async testTelegram(message)         { return this._post('/config/telegram/test', { message }); },

  // ── E-mail (Resend) ────────────────────────────────────────
  async getImpostoFlexConfig()        { return this._get('/config/imposto-flex'); },
  async setImpostoFlexConfig(ativo)   { return this._patch('/config/imposto-flex', { imposto_flex_ativo: !!ativo }); },
  async getFreteMotoboyConfig()       { return this._get('/config/frete-motoboy'); },
  async setFreteMotoboyConfig(ativo, valor) { return this._patch('/config/frete-motoboy', { frete_motoboy_ativo: !!ativo, frete_motoboy_valor: valor }); },
  async getWhatsappBoletosConfig()    { return this._get('/config/whatsapp-boletos'); },
  async setWhatsappBoletosConfig(numero, nome) { return this._patch('/config/whatsapp-boletos', { numero, nome }); },
  // Push da página Dívidas do Dia (PWA) — ver routes/push.js
  async getPushChave()                { return this._get('/financeiro/push/chave'); },
  async inscreverPush(subscription)   { return this._post('/financeiro/push/inscrever', { subscription }); },
  async cancelarPush(endpoint)        { return this._post('/financeiro/push/cancelar', { endpoint }); },
  async testarPush(endpoint)          { return this._post('/financeiro/push/teste', { endpoint }); },
  async avisarPagamento(aviso)       { return this._post('/financeiro/aviso-pagamento', aviso); },
  // Saldo informado das contas (janela de Pagar) — ver routes/saldoContas.js
  async getSaldoContas()             { return this._get('/financeiro/saldo-contas'); },
  async informarSaldoConta(conta_id, valor) { return this._post('/financeiro/saldo-contas', { conta_id, valor }); },
  async getEmailConfig()              { return this._get('/config/email'); },
  async saveEmailConfig(body)         { return this._patch('/config/email', body); },
  async testEmail()                   { return this._post('/config/email/test', {}); },

  // ── Schedule ───────────────────────────────────────────────
  async getScheduleJobs()              { return this._get('/schedule/jobs'); },
  async triggerJob(name)               { return this._post(`/schedule/jobs/${name}/trigger`, {}); },
  async getScheduleLogs(limit=100)     { return this._get('/schedule/logs', { limit }); },
  async getScheduleRuns(params={})     { return this._get('/schedule/runs', params); },

  // ── Agenda Trello ──────────────────────────────────────────
  async getTasks(params={})            { return this._get('/tasks', params); },
  async getTasksSummary()              { return this._get('/tasks/summary'); },
  async getSaudeSistema()              { return this._get('/sistema/saude'); },
  async getDashboardGlance()           { return this._get('/dashboard/glance'); },
  async getBackupStatus()              { return this._get('/sistema/backup'); },
  async runBackupNow()                 { return this._post('/sistema/backup/run', {}); },
  backupDownloadUrl(file)              { return `${this.BASE}/sistema/backup/${encodeURIComponent(file)}/download`; },
  async createTask(body)               { return this._post('/tasks', body); },
  async updateTask(id, body)           { return this._patch(`/tasks/${id}`, body); },
  async deleteTask(id)                 { return this._delete(`/tasks/${id}`); },
  async deleteTasksExcluidos()         { return this._delete('/tasks/excluidos/todos'); },
  async moverColunaParaExcluido(column, origem) { return this._post('/tasks/mover-para-excluido', origem ? { column, origem } : { column }); },
  async getTaskComments(id)            { return this._get(`/tasks/${id}/comments`); },
  async addTaskComment(id, body)       { return this._post(`/tasks/${id}/comments`, body); },

  // ── Embalagem ────────────────────────────────────────────────
  async getPedidoPorEtiqueta(shippingId) { return this._get(`/embalagem/pedido/${encodeURIComponent(shippingId)}`); },
  async finalizarEmbalagem(formData)     { return this._postForm('/embalagem/finalizar', formData); },
  async getVideosEmbalagem(params={})    { return this._get('/embalagem/videos', params); },
  videoEmbalagemUrl(id)                  { return `${this.BASE}/embalagem/videos/${id}/file`; },
  async getEmbalagemPorHora(params={})   { return this._get('/embalagem/por-hora', params); },
  async getVideosPorPedidos(orderIds)    { return this._get('/embalagem/videos-por-pedidos', { order_ids: orderIds.join(',') }); },
  // Vídeo de devolução (gravado na página Devoluções) — ver routes/devolucaoVideos.js
  async getVideosDevolucoes(returnIds)   { return this._get('/devolucao-videos/por-devolucoes', { return_ids: returnIds.join(',') }); },
  async uploadVideoDevolucao(formData)   { return this._postForm('/devolucao-videos', formData, 300000); },
  async apagarVideoDevolucao(id)         { return this._delete(`/devolucao-videos/${id}`); },
  async linkPublicoVideo(tipo, id)       { return this._post('/devolucao-videos/link', { tipo, id }); },
  videoDevolucaoUrl(id, download)        { return `${this.BASE}/devolucao-videos/${id}/file${download ? '?download=1' : ''}`; },
  // Devoluções → aba Provas / Recuperação (v197.57) — ver routes/devolucaoProvas.js
  async getProvas(params={})             { return this._get('/devolucao-provas', params); },
  async getProvasPendencias()            { return this._get('/devolucao-provas/pendencias'); },
  async getProvasRelatorios(params={})   { return this._get('/devolucao-provas/relatorios', params); },
  provasExcelUrl(params={})              { const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)); return `${this.BASE}/devolucao-provas/excel?${q}`; },
  async getProvaHistorico(id)            { return this._get(`/devolucao-provas/${id}/historico`); },
  async getAnunciosProblemas(params={})  { return this._get('/devolucao-provas/anuncios', params); },
  anunciosExcelUrl(params={})            { const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)); return `${this.BASE}/devolucao-provas/anuncios/excel?${q}`; },
  async getAnuncioFeedbacks(params={})   { return this._get('/devolucao-provas/feedbacks', params); },
  async criarAnuncioFeedback(body)       { return this._post('/devolucao-provas/feedbacks', body); },
  async atualizarAnuncioFeedback(id, b)  { return this._patch(`/devolucao-provas/feedbacks/${id}`, b); },
  async getProvaModelos(params={})       { return this._get('/devolucao-provas/modelos', params); },
  async criarSituacaoProva(label, status_base) { return this._post('/devolucao-provas/situacoes', { label, status_base }); },
  async criarMotivoProva(label)          { return this._post('/devolucao-provas/motivos', { label }); },
  async getProvaIa(id)                   { return this._get(`/devolucao-provas/${id}/ia`); },
  async analisarProvaIa(id)              { return this._post(`/devolucao-provas/${id}/ia`, {}); },
  async registrarProvaHistorico(id, body){ return this._post(`/devolucao-provas/${id}/historico`, body); },
  async getProvasIndicadores(params={})  { return this._get('/devolucao-provas/indicadores', params); },
  async getProvasConfig()                { return this._get('/devolucao-provas/config'); },
  async salvarProvasConfig(body)         { return this._send('PUT', '/devolucao-provas/config', body); },
  async getModelosTexto(tipo)            { return this._get('/devolucao-provas/modelos-texto', tipo ? { tipo } : {}); },
  async criarModeloTexto(body)           { return this._send('POST', '/devolucao-provas/modelos-texto', body); },
  async marcarModeloTexto(id, body)      { return this._send('PATCH', `/devolucao-provas/modelos-texto/${id}`, body); },
  async localizarVendaProva(num)        { return this._get(`/devolucao-provas/localizar/${encodeURIComponent(num)}`); },
  async buscarPedidoProva(num)           { return this._get(`/devolucao-provas/buscar-pedido/${encodeURIComponent(num)}`); },
  async getProva(id)                     { return this._get(`/devolucao-provas/${id}`); },
  async criarProva(body)                 { return this._send('POST', '/devolucao-provas', body); },
  async atualizarProva(id, body)         { return this._send('PATCH', `/devolucao-provas/${id}`, body); },
  async apagarProva(id)                  { return this._delete(`/devolucao-provas/${id}`); },
  async enviarAnexosProva(id, formData)  { return this._postForm(`/devolucao-provas/${id}/anexos`, formData, 600000); },
  async legendaAnexoProva(aid, legenda)  { return this._patch(`/devolucao-provas/anexos/${aid}`, { legenda }); },
  async tipoAnexoProva(aid, tipo)        { return this._send('PATCH', `/devolucao-provas/anexos/${aid}`, { tipo }); },
  async apagarAnexoProva(aid)            { return this._delete(`/devolucao-provas/anexos/${aid}`); },
  anexoProvaUrl(aid, download)           { return `${this.BASE}/devolucao-provas/anexos/${aid}/arquivo${download ? '?download=1' : ''}`; },
  provaPdfUrl(id)                        { return `${this.BASE}/devolucao-provas/${id}/pdf`; },
  provasPdfUrl(params={})                { const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)); return `${this.BASE}/devolucao-provas/pdf?${q}`; },
  // Baixa um arquivo gerado na hora (ex.: vídeo "sem texto"): se o servidor recusar, devolve { error } em vez de salvar o JSON
  // de erro como se fosse o arquivo (bug 10/12/2026: "vem um json"). Sucesso → dispara o download com o nome do servidor.
  // Arquivo preparado em segundo plano (vídeo sem texto): consulta `?status=1` a cada 3 s até ficar pronto (até 15 min),
  // avisando o progresso por aoEsperar(estado); depois baixa.
  async baixarGerado(url, nomePadrao = 'arquivo', aoEsperar) {
    try {
      const sep = url.includes('?') ? '&' : '?';
      for (let i = 0; i < 300; i++) {
        const st = await fetch(`${url}${sep}status=1`);
        const b = await st.json().catch(() => ({}));
        if (!st.ok && st.status !== 202) return { error: b.error || `HTTP ${st.status}` };
        if (b.pronto) break;
        if (aoEsperar) aoEsperar(b);
        await new Promise((ok) => setTimeout(ok, 3000));
        if (i === 299) return { error: 'demorou demais — tente de novo mais tarde' };
      }
      const res = await fetch(url);
      if (!res.ok) { const b = await res.json().catch(() => ({})); return { error: b.error || `HTTP ${res.status}` }; }
      const blob = await res.blob();
      const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get('content-disposition') || '');
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = m ? decodeURIComponent(m[1]) : nomePadrao;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return { ok: true };
    } catch (e) { return { error: e.message || 'sem conexão com o servidor' }; }
  },
  videoEmbalagemSemTextoUrl(id)          { return `${this.BASE}/embalagem/videos/${id}/sem-texto`; },
  videoDevolucaoSemTextoUrl(id)          { return `${this.BASE}/devolucao-videos/${id}/sem-texto`; },
  videoEmbalagemDownloadUrl(id)          { return `${this.BASE}/embalagem/videos/${id}/file?download=1`; },
  async getEmbalagemHistorico(params={}) { return this._get('/embalagem/historico', params); },
  async getRelatorioEmbalagem(params={}) { return this._get('/embalagem/relatorio', params); },
  // Fechamento do período (dia/semana/mês) — payload único da aba "Relatório do Dia".
  async getRelatorioPeriodo(params={})   { return this._get('/embalagem/relatorio-periodo', params); },
  async getEmbalagemErros(days=30)       { return this._get('/embalagem/erros', { days }); },
  async getEmbalagemAuditoria(params={}) { return this._get('/embalagem/auditoria', params); },
  async buscarProdutosEmbalagem(params={}) { return this._get('/embalagem/produtos/buscar', params); },

  // ── Conciliação Bancária ──
  async getAgendaRecebimentos(params={}) { return this._get('/conciliacao/agenda-recebimentos', params); },
  async getProximosRecebimentosMp(dias=7) { return this._get('/conciliacao/proximos-dias', { dias }); },
  async getMargemVendasMp(params={}) { return this._get('/conciliacao/margem-vendas', params); },
  async getMargemRankingMp(dias=30, store_id='') { return this._get('/conciliacao/margem-ranking', { dias, store_id }); },
  async regravarMargemItem(itemId) { return this._post(`/conciliacao/margem-memoria/item/${encodeURIComponent(itemId)}`, {}); },
  async analisarMargemIa(dias=30, store_id='') { return this._post('/conciliacao/margem-ranking/ia', { dias, store_id }); },
  async getConciliacaoPagamentos(params={}) { return this._get('/conciliacao/pagamentos', params); },
  async getConciliacaoPagamentoDetalhe(paymentId) { return this._get(`/conciliacao/pagamentos/${paymentId}`); },
  async reprocessarPagamento(paymentId) { return this._post(`/conciliacao/pagamentos/${paymentId}/reprocessar`, {}); },
  async getResumoLojasConciliacao() { return this._get('/conciliacao/resumo-lojas'); },
  // Fase 2 — Relatórios de Liberação do Mercado Pago
  async getConciliacaoExtrato(params={}) { return this._get('/conciliacao/extrato', params); },
  async getConciliacaoSaques(params={}) { return this._get('/conciliacao/saques', params); },
  async getConciliacaoAuto(params={}) { return this._get('/conciliacao/auto', params); },
  async getConciliacaoPrazo(params={}) { return this._get('/conciliacao/prazo', params); },
};
