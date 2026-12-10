// Devoluções → Provas / Recuperação (v197.57): regras puras (sem banco) — validação do formulário, status e datas automáticas,
// motivos padronizados, checklist de evidências, prazo, auditoria (diferenças) e link temporário assinado.
// Usado por routes/devolucaoProvas.js; testado em test/provas.test.js. Ver .claude/devolucao-provas.md.

// Ordem = fluxo do processo (pedido do usuário, 07/12/2026).
const STATUS = {
  em_analise:          { label: 'Em análise',          significado: 'Ocorrência sendo documentada' },
  prova_finalizada:    { label: 'Prova finalizada',    significado: 'Documentação pronta' },
  contestacao_aberta:  { label: 'Contestação aberta',  significado: 'Chamado enviado ao Mercado Livre' },
  aguardando_devolucao: { label: 'Aguardando devolução', significado: 'Decidido: o produto está voltando — conferir o recebimento' },
  devolucao_concluida: { label: 'Devolução concluída', significado: 'Processo encerrado' },
  recuperado:          { label: 'Recuperado',          significado: 'Valor recuperado' },
  prejuizo_confirmado: { label: 'Prejuízo confirmado', significado: 'Perda financeira consolidada' },
};
const FECHADOS = ['devolucao_concluida', 'recuperado', 'prejuizo_confirmado'];
// Status que exigem o checklist de evidências completo (pedido do usuário: "antes de finalizar, verificar").
const EXIGE_CHECKLIST = ['prova_finalizada', 'contestacao_aberta'];
// Aguardando devolução (v153): já decidido, só falta o produto chegar — não é encerrado, mas sai das pendências e prazos.
const AGUARDANDO_DEV = 'aguardando_devolucao';
const SEM_PENDENCIA = [...FECHADOS, AGUARDANDO_DEV];

// Motivos padronizados (análise estatística). Estes 10 são a BASE: desde a v146 a lista vive na tabela
// devolucao_motivos (o usuário pode adicionar novos); este mapa é o fallback e a semente da migration.
const MOTIVOS = {
  avaria_transporte: 'Avaria no transporte',
  embalagem_violada: 'Embalagem danificada / violada',
  produto_diferente: 'Produto diferente do anunciado',
  defeito: 'Defeito / não funciona',
  faltando_peca: 'Faltando peça ou item',
  arrependimento: 'Desistência / arrependimento',
  nao_recebido: 'Comprador diz que não recebeu',
  devolvido_errado: 'Devolveram outro produto / usado',
  uso_indevido: 'Mau uso pelo comprador',
  outro: 'Outro',
};
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const DATA_BR = /^(\d{2})\/(\d{2})\/(\d{4})$/;

class ProvaInvalida extends Error {}

const texto = (v, max) => {
  const s = v == null ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};
// Valor em R$: aceita "1.234,56", "1234.56", "R$ 50" (Lei de Postel) → número com 2 casas ou null.
function valorBR(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : NaN;
  let s = String(v).replace(/[R$\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}
// DATE do Postgres chega como Date à meia-noite LOCAL → usa os componentes locais (toISOString poderia mudar o dia).
const dataLocal = (d) => {
  if (!d) return null;
  if (typeof d === 'string') { const br = d.trim().match(DATA_BR); return br ? `${br[3]}-${br[2]}-${br[1]}` : d.slice(0, 10); }
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
// Linha do banco → datas como texto AAAA-MM-DD (resposta da API e PDF).
const comDatasTexto = (r) => r && ({ ...r, data_ocorrencia: dataLocal(r.data_ocorrencia), data_conclusao: dataLocal(r.data_conclusao), contestacao_em: dataLocal(r.contestacao_em),
  aguardando_desde: dataLocal(r.aguardando_desde) });
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// Normaliza o corpo do formulário. `anterior` = linha atual (edição) → datas automáticas só na transição de status.
// `motivos` = mapa chave → nome vindo do banco (devolucao_motivos); sem ele vale a base fixa.
// `situacoes` = { chave: { label, status_base } } (v152, status personalizados). A situação escolhida DEFINE o status base.
function normalizarProva(body = {}, anterior = null, hoje = hojeSP(), motivos = MOTIVOS, situacoes = null) {
  let situacao = body.situacao !== undefined ? (body.situacao || null) : null;
  if (situacao) {
    if (!situacoes || !situacoes[situacao]) throw new ProvaInvalida(`status inválido: ${situacao}`);
    body = { ...body, status: situacoes[situacao].status_base };
  }
  const status = body.status || (anterior && anterior.status) || 'em_analise';
  // Sem situação escolhida: mantém a anterior se ainda bate com o status; senão volta para a situação base (mesma chave do status).
  if (!situacao) situacao = anterior && anterior.situacao && (!situacoes || (situacoes[anterior.situacao] && situacoes[anterior.situacao].status_base === status)) ? anterior.situacao : status;
  if (!STATUS[status]) throw new ProvaInvalida(`status inválido: ${status}`);
  const orderId = texto(body.order_id ?? (anterior && anterior.order_id), 40);
  if (!orderId || !/^[0-9A-Za-z-]+$/.test(orderId)) throw new ProvaInvalida('informe o número do pedido');

  const prejuizo = valorBR(body.prejuizo !== undefined ? body.prejuizo : anterior && anterior.prejuizo);
  const recuperado = valorBR(body.valor_recuperado !== undefined ? body.valor_recuperado : anterior && anterior.valor_recuperado);
  if (Number.isNaN(prejuizo)) throw new ProvaInvalida('valor do prejuízo inválido');
  if (Number.isNaN(recuperado)) throw new ProvaInvalida('valor recuperado inválido');
  if (status === 'prejuizo_confirmado' && !(prejuizo > 0)) throw new ProvaInvalida('informe o valor do prejuízo (R$) para "Prejuízo confirmado"');
  if (status === 'recuperado' && !(recuperado > 0)) throw new ProvaInvalida('informe o valor recuperado (R$) para "Recuperado"');

  const dataOcorrencia = dataLocal(body.data_ocorrencia || (anterior && anterior.data_ocorrencia) || hoje);
  if (!DATA.test(dataOcorrencia)) throw new ProvaInvalida('data da ocorrência inválida');

  // Data de conclusão: a informada; senão, preenche sozinha ao entrar num status de fechamento; reabriu → limpa.
  let dataConclusao = dataLocal(body.data_conclusao !== undefined ? (body.data_conclusao || null) : (anterior && anterior.data_conclusao) || null);
  if (FECHADOS.includes(status) && !dataConclusao) dataConclusao = hoje;
  if (!FECHADOS.includes(status) && body.data_conclusao === undefined) dataConclusao = null;
  if (dataConclusao && !DATA.test(String(dataConclusao).slice(0, 10))) throw new ProvaInvalida('data de conclusão inválida');
  if (dataConclusao && String(dataConclusao).slice(0, 10) < dataOcorrencia) throw new ProvaInvalida('a conclusão não pode ser antes da ocorrência');

  // Contestação: guarda a 1ª vez que entrou em "Contestação aberta" (o indicador conta mesmo depois de fechar).
  let contestacaoEm = anterior ? dataLocal(anterior.contestacao_em) : null;
  if (status === 'contestacao_aberta' && !contestacaoEm) contestacaoEm = hoje;
  // Aguardando devolução: guarda o dia em que entrou (conta os dias de espera); fica como histórico depois.
  let aguardandoDesde = anterior ? dataLocal(anterior.aguardando_desde) : null;
  if (status === AGUARDANDO_DEV && !(anterior && anterior.status === AGUARDANDO_DEV && aguardandoDesde)) aguardandoDesde = hoje;

  const link = texto(body.video_link !== undefined ? body.video_link : anterior && anterior.video_link, 600);
  if (link && !/^https?:\/\//i.test(link)) throw new ProvaInvalida('o link do vídeo precisa começar com http:// ou https://');

  const rep = body.afetou_reputacao !== undefined ? body.afetou_reputacao : anterior && anterior.afetou_reputacao;
  // Full (v155): '' / null = automático (logística do pedido); 'sim' / 'nao' = escolhido à mão.
  const fullM = body.full_manual !== undefined ? (body.full_manual || null) : (anterior && anterior.full_manual) || null;
  if (fullM && !['sim', 'nao'].includes(fullM)) throw new ProvaInvalida('Full: use sim, não ou automático');
  if (rep && !['sim', 'nao'].includes(rep)) throw new ProvaInvalida('"afetou a reputação" deve ser sim, não ou em branco');
  const motivo = body.motivo !== undefined ? (body.motivo || null) : anterior ? anterior.motivo : null;
  if (motivo && !motivos[motivo]) throw new ProvaInvalida(`motivo inválido: ${motivo}`);

  // Prazo para contestar (manual). Aceita "AAAA-MM-DD", "AAAA-MM-DDTHH:MM" ou "dd/mm/aaaa"; só data → 23:59 de São Paulo.
  let prazo = body.prazo_contestacao !== undefined ? body.prazo_contestacao : anterior ? anterior.prazo_contestacao : null;
  if (prazo instanceof Date) prazo = prazo.toISOString();
  else if (prazo) {
    const s = String(prazo).trim();
    const soData = dataLocal(s);
    if (DATA.test(s) || DATA_BR.test(s)) prazo = `${soData}T23:59:00-03:00`;
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) prazo = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s.slice(0, 16)}:00-03:00`;
    else throw new ProvaInvalida('prazo para contestar inválido (use dd/mm/aaaa)');
    if (Number.isNaN(Date.parse(prazo))) throw new ProvaInvalida('prazo para contestar inválido');
  } else prazo = null;

  const campo = (k, max) => texto(body[k] !== undefined ? body[k] : anterior && anterior[k], max);
  return {
    order_id: orderId,
    store_id: body.store_id !== undefined ? (body.store_id ? String(body.store_id) : null) : anterior ? anterior.store_id : null,
    titulo: campo('titulo', 300),
    contra_prova: campo('contra_prova', 20000),
    anotacoes_internas: campo('anotacoes_internas', 20000),
    mensagem_ml: campo('mensagem_ml', 6000),   // mensagem ao atendimento/IA do ML (v157) — interna, não vai para o PDF   // só interno: não vai para PDF nem IA
    situacao,
    o_que_houve: campo('o_que_houve', 10000),
    video_link: link,
    status,
    prejuizo: prejuizo == null ? null : prejuizo,   // 0 é valor registrado (sem perda), diferente de vazio
    valor_recuperado: recuperado || null,
    data_ocorrencia: dataOcorrencia,
    data_conclusao: dataConclusao ? String(dataConclusao).slice(0, 10) : null,
    contestacao_em: contestacaoEm,
    aguardando_desde: aguardandoDesde,
    afetou_reputacao: rep || null,
    full_manual: fullM,
    motivo,
    prazo_contestacao: prazo,
  };
}

// Motivo novo digitado pelo usuário → nome limpo + chave (slug sem acento). Lança ProvaInvalida se não servir.
function novoMotivo(nome) {
  const label = String(nome || '').replace(/\s+/g, ' ').trim();
  if (label.length < 3 || label.length > 60) throw new ProvaInvalida('o motivo precisa ter de 3 a 60 caracteres');
  const chave = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (!chave) throw new ProvaInvalida('use letras ou números no nome do motivo');
  return { chave, label: label[0].toUpperCase() + label.slice(1) };
}

// Situação (status personalizado) nova: nome 3–30 caracteres + com qual status base funciona.
function novaSituacao(nome, statusBase) {
  const label = String(nome || '').replace(/\s+/g, ' ').trim();
  if (label.length < 3 || label.length > 30) throw new ProvaInvalida('o status precisa ter de 3 a 30 caracteres');
  if (!STATUS[statusBase]) throw new ProvaInvalida('escolha como esse status funciona (Em análise, Prova finalizada…)');
  const chave = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (!chave) throw new ProvaInvalida('use letras ou números no nome do status');
  return { chave, label: label[0].toUpperCase() + label.slice(1), status_base: statusBase };
}

// Checklist de evidências (pedido do usuário, 07/12/2026). `cont` = { fotos, videos, documentos } da ocorrência.
// Vídeo e evidências anexadas são OPCIONAIS (08/12/2026: "pode ser qualquer arquivo e é opcional; se não tiver pode salvar
// do mesmo jeito") — aparecem no checklist mas não bloqueiam; os outros 5 são obrigatórios para finalizar.
// A chave segue 'fotos' (compatibilidade); vale qualquer arquivo: foto, vídeo ou documento.
function checklistProva(p = {}, cont = {}) {
  const tem = (v) => v != null && String(v).trim() !== '';
  const itens = [
    { chave: 'pedido', label: 'Número do pedido', ok: tem(p.order_id), obrigatorio: true },
    { chave: 'produto', label: 'Identificação do produto', ok: tem(p.titulo) || tem(p.item_id) || tem(p.sku), obrigatorio: true },
    { chave: 'descricao', label: 'Descrição da ocorrência', ok: tem(p.o_que_houve), obrigatorio: true },
    { chave: 'fotos', label: 'Evidências anexadas (qualquer arquivo)', ok: Number(cont.fotos || 0) + Number(cont.videos || 0) + Number(cont.documentos || 0) > 0, obrigatorio: false },
    { chave: 'video', label: 'Vídeo (quando disponível)', ok: tem(p.video_link) || Number(cont.videos || 0) > 0, obrigatorio: false },
    { chave: 'contraprova', label: 'Contraprova preenchida', ok: tem(p.contra_prova), obrigatorio: true },
    { chave: 'valor', label: 'Valor financeiro registrado', ok: p.prejuizo != null && p.prejuizo !== '' && Number(p.prejuizo) >= 0, obrigatorio: true },
  ];
  const faltando = itens.filter((i) => i.obrigatorio && !i.ok);
  return { itens, ok: itens.filter((i) => i.ok).length, total: itens.length, faltando: faltando.map((i) => i.label), completa: !faltando.length };
}

// Bloqueia ENTRAR em "Prova finalizada"/"Contestação aberta" com o checklist incompleto (só na transição —
// editar uma prova já finalizada não trava).
function validarFinalizacao(dados, anterior, cont) {
  if (!EXIGE_CHECKLIST.includes(dados.status)) return;
  if (anterior && EXIGE_CHECKLIST.includes(anterior.status)) return;
  const ck = checklistProva(dados, cont);
  if (!ck.completa) throw new ProvaInvalida(`Antes de finalizar, falta: ${ck.faltando.join(', ')}.`);
}

// Prazo efetivo: o manual; senão o da reclamação no ML (ação obrigatória com due_date em returns.raw_data).
// Devolve dias restantes (fração) e o nível: vencido | urgente (≤ 2 dias) | atencao (≤ 5) | ok.
function situacaoPrazo(prazo, agora = new Date()) {
  if (!prazo) return null;
  const t = new Date(prazo).getTime();
  if (Number.isNaN(t)) return null;
  const dias = (t - agora.getTime()) / 86400000;
  return { prazo: new Date(t).toISOString(), dias: Math.round(dias * 10) / 10,
    nivel: dias < 0 ? 'vencido' : dias <= 2 ? 'urgente' : dias <= 5 ? 'atencao' : 'ok' };
}

// ── Resultado da reclamação no ML (08/12/2026) ──────────────────────────────────────────────────────
// returns.raw_data.resolution = { reason, benefited: ['complainant'|'respondent'], closed_by, applied_coverage, date_created }.
// Vendedor beneficiado OU garantia do ML cobriu o reembolso (applied_coverage) → o dinheiro não saiu do vendedor →
// sugere "Recuperado"; senão "Prejuízo confirmado". É SUGESTÃO: o usuário confirma na tela (decisão dele).
const MOTIVO_FECHAMENTO = {
  coverage_decision: 'decisão da garantia do Mercado Livre', payment_refunded: 'reembolso feito ao comprador',
  item_returned: 'produto devolvido', no_bpp: 'sem cobertura da garantia', partial_refunded: 'reembolso parcial',
  already_shipped: 'produto já enviado', prefered_to_keep_product: 'comprador ficou com o produto', seller_explained_functions: 'vendedor explicou o funcionamento',
};
function sugestaoResultadoMl(resolution, { valor = null } = {}) {
  if (!resolution || typeof resolution !== 'object') return null;
  const ben = Array.isArray(resolution.benefited) ? resolution.benefited : [];
  const motivo = MOTIVO_FECHAMENTO[resolution.reason] || resolution.reason || 'sem motivo informado';
  let status, explicacao;
  if (ben.includes('respondent')) {
    status = 'recuperado';
    explicacao = `O Mercado Livre encerrou a favor do vendedor${ben.includes('complainant') ? ' (e também do comprador)' : ''} — ${motivo}.`;
  } else if (resolution.applied_coverage === true) {
    status = 'recuperado';
    explicacao = `O Mercado Livre encerrou a favor do comprador, mas a garantia do ML cobriu o reembolso (não sai do vendedor) — ${motivo}.`;
  } else {
    status = 'prejuizo_confirmado';
    explicacao = `O Mercado Livre encerrou a favor do comprador sem cobertura da garantia — ${motivo}. O valor sai do vendedor.`;
  }
  return { status_sugerido: status, explicacao, reason: resolution.reason || null, benefited: ben, applied_coverage: resolution.applied_coverage === true,
    closed_by: resolution.closed_by || null, data: resolution.date_created || null, valor: valor != null && Number(valor) > 0 ? Number(valor) : null };
}
// Resposta da consulta de reputação do ML → 'sim' | 'nao' | null (não deu para saber). Lê de forma tolerante
// (booleano ou texto "affected"/"not_affected"), porque o formato exato só é confirmado em produção.
function reputacaoDaRespostaMl(r) {
  if (!r || typeof r !== 'object') return null;
  const v = r.affects_reputation !== undefined ? r.affects_reputation : r.affectsReputation;
  if (v === true) return 'sim';
  if (v === false) return 'nao';
  const t = String(v == null ? '' : v).toLowerCase();
  if (/^(not_affected|not_affect|no|false|unaffected)$/.test(t)) return 'nao';
  if (/^(affected|yes|true)$/.test(t)) return 'sim';
  return null;
}

// SQL do prazo da reclamação no ML: menor due_date das ações do vendedor (respondent) numa reclamação ABERTA
// (returns.raw_data). jsonb_path_query em modo lax não quebra se a estrutura mudar. Usado pela rota e pelo job de alerta.
const sqlPrazoMl = (claimExpr) => `(SELECT min((d #>> '{}')::timestamptz) FROM returns r2,
    jsonb_path_query(r2.raw_data, '$.players[*] ? (@.role == "respondent").available_actions[*].due_date ? (@ != null)') d
   WHERE r2.claim_id = ${claimExpr} AND r2.status = 'opened')`;

// Auditoria: campos que mudaram { campo: [antes, depois] } (datas/números comparados como texto).
function diferencas(antes = {}, depois = {}, campos) {
  const norm = (v) => (v == null || v === '' ? null : v instanceof Date ? v.toISOString() : String(v));
  const out = {};
  for (const c of campos) {
    const a = norm(c.startsWith('data_') || c === 'contestacao_em' ? dataLocal(antes[c]) : antes[c]);
    const d = norm(c.startsWith('data_') || c === 'contestacao_em' ? dataLocal(depois[c]) : depois[c]);
    const num = (x) => (x != null && /^-?\d+(\.\d+)?$/.test(x) ? String(Number(x)) : x);
    if (num(a) !== num(d)) out[c] = [a, d];
  }
  return out;
}

// Variação % entre dois números (comparativo mensal). Base zero → null (a tela mostra "novo", não "∞%").
const variacao = (atual, anterior) => (Number(anterior) ? Math.round((Number(atual) - Number(anterior)) / Math.abs(Number(anterior)) * 1000) / 10 : null);

// Link temporário assinado das evidências (QR Code do PDF / "copiar link"): token do arquivo + validade + HMAC.
const crypto = require('crypto');
const LINK_DIAS = 60;   // cobre a mediação do ML com folga
function chaveLink() {
  const base = process.env.PROVAS_LINK_SECRET || process.env.STAFF_JWT_SECRET || process.env.ML_CLIENT_SECRET || '';
  if (!base) return null;
  return crypto.createHash('sha256').update('provas-link:' + base).digest();
}
function assinarLink(token, exp, chave = chaveLink()) {
  if (!chave) throw new Error('defina PROVAS_LINK_SECRET no .env para gerar links de evidência');
  return crypto.createHmac('sha256', chave).update(`${token}.${exp}`).digest('hex').slice(0, 32);
}
function linkPublico(base, token, agora = Date.now(), chave = chaveLink()) {
  const exp = Math.floor(agora / 1000) + LINK_DIAS * 86400;
  return `${base}/api/publico/prova/${token}?e=${exp}&s=${assinarLink(token, exp, chave)}`;
}
// 'ok' | 'expirado' | 'invalido' (comparação em tempo constante)
function conferirLink(token, e, s, agora = Date.now(), chave = chaveLink()) {
  if (!/^\d{9,11}$/.test(String(e || '')) || !/^[0-9a-f]{32}$/.test(String(s || '')) || !chave) return 'invalido';
  const esperado = Buffer.from(assinarLink(token, Number(e), chave));
  if (!crypto.timingSafeEqual(esperado, Buffer.from(String(s)))) return 'invalido';
  return Number(e) * 1000 < agora ? 'expirado' : 'ok';
}

// Tipo da evidência pelo MIME (o formulário pode forçar "documento" para uma imagem de comprovante).
function tipoAnexo(mime, pedido) {
  const m = String(mime || '').toLowerCase();
  if (pedido === 'documento' && (m.startsWith('image/') || m === 'application/pdf')) return 'documento';
  if (m.startsWith('image/')) return 'foto';
  if (m.startsWith('video/')) return 'video';
  if (m === 'application/pdf') return 'documento';
  return null;
}

module.exports = { STATUS, FECHADOS, EXIGE_CHECKLIST, AGUARDANDO_DEV, SEM_PENDENCIA, MOTIVOS, ProvaInvalida, normalizarProva, valorBR, tipoAnexo, hojeSP, dataLocal,
  comDatasTexto, novoMotivo, novaSituacao, checklistProva, validarFinalizacao, situacaoPrazo, sqlPrazoMl, sugestaoResultadoMl, reputacaoDaRespostaMl, diferencas, variacao, LINK_DIAS, linkPublico, conferirLink };
