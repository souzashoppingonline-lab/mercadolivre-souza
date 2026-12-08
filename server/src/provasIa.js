// Devoluções → Provas / Recuperação — fase 5: Análise IA de uma ocorrência (pedido do usuário, 07/12/2026).
// Devolve: argumentação para contestação, evidências que faltam, inconsistências no relato do comprador, texto
// profissional para o Mercado Livre e a probabilidade estimada de a DOCUMENTAÇÃO estar completa.
// Regra do usuário: "A IA não deve inventar fatos nem garantir vitória na contestação" →
//  1) o prompt só entrega fatos registrados (ocorrência, pedido, reclamação, legendas, fotos) e proíbe inventar;
//  2) a resposta tem esquema JSON fixo (structured outputs — output_config.format);
//  3) o código confere depois: probabilidade limitada pelo checklist (não há documentação "completa" com item
//     obrigatório faltando) e alerta se o texto prometer resultado. Puro (sem banco/API) → testado em test/provas.test.js.
// Chamado por routes/devolucaoProvas.js (POST /:id/ia) via ai/llm.js. Ver .claude/devolucao-provas.md.
const fs = require('fs');
const { STATUS, MOTIVOS, checklistProva } = require('./provasRegras');

const MODELO = process.env.PROVAS_IA_MODEL || 'claude-opus-5-5';
const MAX_FOTOS = 4;                       // fotos mandadas para a IA olhar (JPEG/PNG já reduzidas pelo front ≤ 1600 px)
const MAX_BYTES_FOTO = 3.5 * 1024 * 1024;  // limite por imagem (base64 cresce ~33%)

// Esquema da resposta (structured outputs: todo objeto com additionalProperties:false; sem minimum/maximum — o
// código limita a probabilidade a 0–100 depois).
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['argumentacao', 'evidencias_faltando', 'inconsistencias', 'texto_ml', 'probabilidade_documentacao_completa',
    'justificativa_probabilidade', 'dados_insuficientes'],
  properties: {
    argumentacao: { type: 'string', description: 'Argumentação para a contestação, em tópicos curtos, usando só os fatos registrados.' },
    evidencias_faltando: { type: 'array', items: { type: 'string' }, description: 'Evidências que ainda faltam ou que fortaleceriam a prova.' },
    inconsistencias: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['ponto', 'base'],
        properties: {
          ponto: { type: 'string', description: 'Possível inconsistência no relato do comprador.' },
          base: { type: 'string', description: 'Qual fato registrado mostra a inconsistência (citar o campo/foto/legenda).' },
        },
      },
    },
    texto_ml: { type: 'string', description: 'Texto profissional e cordial para enviar ao Mercado Livre (mediação/chamado), em português.' },
    probabilidade_documentacao_completa: { type: 'integer', description: '0 a 100: quão completa está a DOCUMENTAÇÃO (não é chance de ganhar).' },
    justificativa_probabilidade: { type: 'string', description: 'Por que esse número, em 1–2 frases.' },
    dados_insuficientes: { type: 'boolean', description: 'true se faltam dados para uma análise útil.' },
  },
};

const SISTEMA = `Você é um analista de pós-venda de um vendedor do Mercado Livre e prepara contestações de devolução/reclamação.

REGRAS OBRIGATÓRIAS
1. Use SOMENTE os fatos que estão nos dados da ocorrência e nas fotos enviadas. Não invente datas, números, conversas, testes, laudos, rastreios, nomes ou qualquer fato que não esteja registrado. Se algo não estiver nos dados, diga que não consta.
2. Nunca garanta nem prometa resultado: não escreva que o vendedor "vai ganhar", "tem razão garantida", "com certeza" ou equivalente. A decisão é do Mercado Livre.
3. "Inconsistências no relato do comprador" só podem apontar contradições VISÍVEIS entre o que o comprador disse (motivo/reclamação/histórico) e os fatos registrados (fotos, legendas, descrição, contraprova). Cada uma precisa citar a base. Se não houver relato do comprador nos dados, ou não houver contradição, devolva a lista vazia — não force.
4. Descreva as fotos só pelo que dá para ver nelas; não deduza o que não aparece.
5. A probabilidade é de a DOCUMENTAÇÃO estar completa (checklist, qualidade e coerência das evidências), nunca chance de ganhar. Item obrigatório do checklist faltando → número baixo.
6. O texto para o Mercado Livre deve ser profissional, objetivo, cordial, em português do Brasil, sem ataques ao comprador, citando as evidências anexadas pelo que elas mostram. Pode pedir análise/revisão; não pode exigir resultado. Onde faltar um dado, use [colchetes] para o vendedor completar.
7. Responda em português do Brasil.
8. Se vierem "Contraprovas que já recuperaram valor", elas são de OUTROS pedidos: use só como referência de estrutura, argumentos e tom. Nunca traga os fatos, números, datas ou pedidos delas para esta ocorrência.`

const txt = (v) => (v == null || v === '' ? '(não informado)' : String(v));
const brl = (v) => (v == null || v === '' ? '(não informado)' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

// Monta o texto com os fatos registrados. `ctx` = { reclamacao: {motivo, status, valor, data}, historicoMl: [desc], reincidencia }
function montarFatos(p, anexos = [], ctx = {}) {
  const ck = checklistProva(p, { fotos: anexos.filter((a) => a.tipo === 'foto').length, videos: anexos.filter((a) => a.tipo === 'video').length, documentos: anexos.filter((a) => a.tipo === 'documento').length });
  const r = ctx.reclamacao || {};
  const linhas = [
    '## Ocorrência',
    `Pedido: ${txt(p.order_id)} · Loja: ${txt(p.loja)} · Anúncio: ${txt(p.item_id)} · SKU: ${txt(p.sku)}`,
    `Título do anúncio: ${txt(p.titulo)}`,
    `Motivo padronizado (registrado pelo vendedor): ${p.motivo ? (p.motivo_label || MOTIVOS[p.motivo] || p.motivo) : '(não informado)'}`,
    `Status: ${(STATUS[p.status] || {}).label || p.status} · Data da ocorrência: ${txt(p.data_ocorrencia)}`,
    `Prejuízo registrado: ${brl(p.prejuizo)} · Valor recuperado: ${brl(p.valor_recuperado)}`,
    `Link de vídeo informado: ${p.video_link ? 'sim' : 'não'}`,
    '',
    '## O que aconteceu (relato do vendedor)', txt(p.o_que_houve),
    '',
    '## Contraprova atual (texto do vendedor)', txt(p.contra_prova),
    '',
    '## Reclamação no Mercado Livre (dados do comprador)',
    r.motivo || r.status ? `Motivo informado pelo comprador: ${txt(r.motivo)} · Situação: ${txt(r.status)} · Valor: ${brl(r.valor)} · Aberta em: ${txt(r.data)}`
      : '(não há reclamação registrada no sistema para este pedido)',
    ...(ctx.historicoMl && ctx.historicoMl.length ? ['Histórico da reclamação:', ...ctx.historicoMl.slice(0, 15).map((h) => `- ${h}`)] : []),
    ctx.reincidencia ? `Este comprador tem ${ctx.reincidencia} outra(s) devolução(ões) registrada(s).` : '',
    '',
    '## Evidências anexadas',
    anexos.length ? anexos.map((a, i) => `${i + 1}. ${a.tipo}${a.legenda ? ` — legenda: "${a.legenda}"` : ' — sem legenda'}${a.enviada_para_ia ? ' (imagem enviada abaixo)' : ''}`).join('\n')
      : '(nenhuma evidência anexada)',
    ...(ctx.exemplos && ctx.exemplos.length ? ['', '## Contraprovas que já recuperaram valor (OUTROS pedidos — só referência de argumento e tom; os fatos delas NÃO valem aqui)',
      ...ctx.exemplos.slice(0, 3).map((e, i) => `### Exemplo ${i + 1}${e.valor_recuperado ? ` (recuperado ${brl(e.valor_recuperado)})` : ''}\n${String(e.contra_prova).slice(0, 1500)}`)] : []),
    '',
    '## Checklist (calculado pelo sistema)',
    ck.itens.map((i) => `- ${i.ok ? '[OK]' : '[FALTA]'} ${i.label}${i.obrigatorio ? '' : ' (opcional)'}`).join('\n'),
  ];
  return { texto: linhas.filter((l) => l !== null).join('\n'), checklist: ck };
}

// Conteúdo do usuário: texto + até MAX_FOTOS fotos (base64). Fotos que não abrem são ignoradas (a IA analisa o resto).
function montarConteudo(p, anexos, ctx, lerArquivo = (f) => fs.readFileSync(f)) {
  const imagens = [];
  for (const a of anexos) {
    if (imagens.length >= MAX_FOTOS) break;
    if (a.tipo !== 'foto' || !/^image\/(jpeg|png)$/i.test(a.mime || '')) continue;
    try {
      const buf = lerArquivo(a.file_path);
      if (buf.length > MAX_BYTES_FOTO) continue;
      imagens.push({ type: 'image', source: { type: 'base64', media_type: a.mime.toLowerCase().replace('jpg', 'jpeg'), data: buf.toString('base64') } });
      a.enviada_para_ia = true;
    } catch (_) { /* arquivo sumiu/ilegível → segue sem ele */ }
  }
  const { texto, checklist } = montarFatos(p, anexos, ctx);
  const pedido = '\n\nAnalise esta ocorrência seguindo as regras. Devolva o JSON pedido.';
  return { conteudo: [...imagens, { type: 'text', text: texto + pedido }], checklist, fotosEnviadas: imagens.length };
}

// Promessa de resultado (proibido pelo usuário) — a checagem é do código, independente do modelo.
const PROMESSA = /\b(garant\w*|com certeza|certeza de que|certamente (vamos|iremos|ser[aá])|vit[oó]ria (certa|garantida)|vamos ganhar|ganho garantido|sem d[uú]vida (alguma )?(ganh|ser[aá] a favor))\b/i;

// Confere e ajusta a resposta da IA. `checklist` = checklistProva da ocorrência.
function posProcessar(r, checklist) {
  const lista = (v) => (Array.isArray(v) ? v.filter((x) => x != null && String(typeof x === 'object' ? x.ponto : x).trim()) : []);
  const out = {
    argumentacao: String(r.argumentacao || '').trim(),
    evidencias_faltando: lista(r.evidencias_faltando).map(String),
    inconsistencias: lista(r.inconsistencias).map((i) => (typeof i === 'object' ? { ponto: String(i.ponto || ''), base: String(i.base || '') } : { ponto: String(i), base: '' })),
    texto_ml: String(r.texto_ml || '').trim(),
    justificativa_probabilidade: String(r.justificativa_probabilidade || '').trim(),
    dados_insuficientes: !!r.dados_insuficientes,
    alertas: [],
  };
  // Probabilidade: 0–100 e, com item obrigatório faltando, no máximo a fração do checklist cumprida (5 obrigatórios; evidência e vídeo são opcionais).
  let prob = Math.round(Number(r.probabilidade_documentacao_completa));
  if (!Number.isFinite(prob)) prob = 0;
  prob = Math.max(0, Math.min(100, prob));
  const obrig = checklist.itens.filter((i) => i.obrigatorio);
  const teto = checklist.completa ? 100 : Math.round(obrig.filter((i) => i.ok).length / obrig.length * 100);
  out.probabilidade_ia = prob;
  out.probabilidade_documentacao_completa = Math.min(prob, teto);
  out.teto_checklist = teto;
  if (prob > teto) out.alertas.push(`A IA estimou ${prob}%, limitado a ${teto}% porque falta: ${checklist.faltando.join(', ')}.`);
  // Os itens que faltam no checklist sempre aparecem em "evidências faltando" (mesmo que a IA esqueça).
  for (const f of checklist.faltando) {
    if (!out.evidencias_faltando.some((e) => e.toLowerCase().includes(f.toLowerCase().split(' ')[0]))) out.evidencias_faltando.unshift(`${f} (checklist)`);
  }
  if (PROMESSA.test(out.texto_ml) || PROMESSA.test(out.argumentacao)) {
    out.alertas.push('Revise antes de enviar: o texto parece prometer resultado — a decisão é do Mercado Livre.');
  }
  return out;
}

module.exports = { MODELO, SCHEMA, SISTEMA, MAX_FOTOS, montarFatos, montarConteudo, posProcessar, PROMESSA };
