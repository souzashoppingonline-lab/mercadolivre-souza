// Feedback de erros de anúncio (v149, pedido do usuário 08/12/2026) — regras puras da anotação: categorias,
// status e validação. Tabela anuncio_feedbacks; rotas em routes/devolucaoProvas.js (/anuncios, /feedbacks);
// o Claude Code lê e (com aprovação) grava pela MCP. Testado em test/provas.test.js. Ver .claude/devolucao-provas.md.
const CATEGORIAS = {
  foto: 'Foto errada / enganosa', descricao: 'Descrição errada ou incompleta', medida: 'Medida / tamanho errado',
  cor_variacao: 'Cor ou variação errada', titulo: 'Título errado', preco: 'Preço errado', estoque: 'Estoque errado',
  embalagem: 'Embalagem inadequada', envio: 'Prazo / forma de envio', qualidade_produto: 'Qualidade do produto', outro: 'Outro',
};
const STATUS_FB = { pendente: 'Pendente', em_correcao: 'Em correção', corrigido: 'Corrigido', descartado: 'Descartado' };
const ORIGENS = ['equipe', 'devolucao', 'claude', 'sistema'];

class FeedbackInvalido extends Error {}
const txt = (v, max) => { const s = v == null ? '' : String(v).trim(); return s ? s.slice(0, max) : null; };

// Novo feedback → linha pronta para gravar (lança FeedbackInvalido com mensagem para a tela)
function normalizarFeedback(b = {}) {
  const item = txt(b.item_id, 30);
  if (!item || !/^[A-Z0-9]{5,30}$/i.test(item)) throw new FeedbackInvalido('informe o código do anúncio (ex.: MLB1234567890)');   // ML (MLB…) ou Shopee (só números)
  const descricao = txt(b.descricao, 4000);
  if (!descricao || descricao.length < 5) throw new FeedbackInvalido('descreva o erro encontrado (mínimo 5 letras)');
  const categoria = b.categoria || 'outro';
  if (!CATEGORIAS[categoria]) throw new FeedbackInvalido(`categoria inválida: ${categoria}`);
  const origem = ORIGENS.includes(b.origem) ? b.origem : 'equipe';
  return { item_id: item.toUpperCase(), categoria, descricao, origem, order_id: txt(b.order_id, 40),
    prova_id: /^\d+$/.test(String(b.prova_id || '')) ? String(b.prova_id) : null };
}
// Mudança de status/correção. Fechar (corrigido/descartado) marca quem e quando; reabrir limpa.
function mudancaFeedback(b = {}, anterior = {}) {
  const status = b.status || anterior.status;
  if (!STATUS_FB[status]) throw new FeedbackInvalido(`status inválido: ${status}`);
  const fechado = ['corrigido', 'descartado'].includes(status);
  const correcao = b.correcao !== undefined ? txt(b.correcao, 4000) : anterior.correcao || null;
  if (status === 'corrigido' && !correcao) throw new FeedbackInvalido('conte o que foi corrigido no anúncio');
  return { status, correcao, fechado };
}

module.exports = { CATEGORIAS, STATUS_FB, ORIGENS, FeedbackInvalido, normalizarFeedback, mudancaFeedback };
