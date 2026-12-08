// PDF da contestação (v197.57) — 1 ocorrência por PDF ou várias (cada uma começa em página nova, "item a item").
// Conteúdo (pedido do usuário, 07/12/2026): 1) loja e pedido · 2) título do anúncio · 3) descrição da ocorrência ·
// 4) contraprova completa · 5) TODAS as fotos dentro do PDF (com legenda) · 6) link + QR Code de vídeo/documento ·
// 7) prejuízo · 8) status e datas. pdfkit só embute JPEG/PNG (o front converte as fotos para JPEG no envio).
const fs = require('fs');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { STATUS } = require('./provasRegras');

const COR = { tinta: '#111827', suave: '#6b7280', linha: '#e5e7eb', marca: '#1f2937', destaque: '#b45309', vermelho: '#b91c1c', verde: '#15803d' };
const brl = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const dataBR = (d) => { if (!d) return '—'; const s = String(d instanceof Date ? d.toISOString() : d).slice(0, 10); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`; };
const EMBUTIVEL = /^image\/(jpeg|jpg|png)$/i;

function cabecalhoPagina(doc, p) {
  // Título = nº do pedido com problema (pedido do usuário) — é o que o ML procura no chamado.
  doc.rect(0, 0, doc.page.width, 64).fill(COR.marca);
  doc.fill('#ffffff').font('Helvetica-Bold').fontSize(17).text(`Pedido ${p.order_id}`, 40, 15);
  doc.font('Helvetica').fontSize(9.5).fill('#d1d5db')
    .text(`Contestação de devolução — Mercado Livre  ·  Loja ${p.loja || '—'}${p.claim_id ? `  ·  Reclamação ${p.claim_id}` : ''}  ·  Ocorrência nº ${p.id}`, 40, 40);
  doc.fill(COR.tinta).font('Helvetica');
  doc.y = 84;
}

// Página nova (manual ou porque um texto longo transbordou): o cabeçalho é desenhado no evento pageAdded.
function garantirEspaco(doc, p, altura) {
  if (doc.y + altura > doc.page.height - 60) doc.addPage();
}

function secao(doc, p, numero, titulo) {
  garantirEspaco(doc, p, 50);
  doc.moveDown(0.6);
  doc.font('Helvetica-Bold').fontSize(11).fill(COR.marca).text(`${numero}. ${titulo}`, 40);
  const y = doc.y + 2;
  doc.moveTo(40, y).lineTo(doc.page.width - 40, y).lineWidth(0.7).stroke(COR.linha);
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(10).fill(COR.tinta);
}

function campo(doc, rotulo, valor, cor) {
  doc.font('Helvetica-Bold').fontSize(9).fill(COR.suave).text(rotulo.toUpperCase(), 40, doc.y, { continued: false });
  doc.font('Helvetica').fontSize(10.5).fill(cor || COR.tinta).text(valor == null || valor === '' ? '—' : String(valor), 40, doc.y, { width: doc.page.width - 80 });
  doc.moveDown(0.35);
}

function paragrafo(doc, p, txt) {
  const t = txt ? String(txt) : '—';
  // texto longo: deixa o pdfkit quebrar página; o cabeçalho é redesenhado no evento pageAdded
  doc.font('Helvetica').fontSize(10.5).fill(txt ? COR.tinta : COR.suave).text(t, 40, doc.y, { width: doc.page.width - 80, align: 'justify', lineGap: 2 });
}

async function linkComQr(doc, p, rotulo, url) {
  garantirEspaco(doc, p, 96);
  const y0 = doc.y;
  const png = await QRCode.toBuffer(url, { margin: 1, width: 240, errorCorrectionLevel: 'M' });
  doc.image(png, 40, y0, { width: 84, height: 84 });
  doc.font('Helvetica-Bold').fontSize(10).fill(COR.tinta).text(rotulo, 136, y0 + 6, { width: doc.page.width - 176 });
  doc.font('Helvetica').fontSize(9).fill('#1d4ed8').text(url, 136, doc.y + 2, { width: doc.page.width - 176, link: url, underline: true });
  doc.fill(COR.tinta);
  doc.y = Math.max(doc.y, y0 + 84) + 10;
}

// Fotos em grade de 2 colunas, cada uma com legenda. Imagem que não abre vira aviso (não derruba o PDF).
function grade(doc, p, fotos) {
  const larg = (doc.page.width - 80 - 16) / 2, alt = 200;
  let col = 0, yLinha = doc.y;
  for (const [i, f] of fotos.entries()) {
    if (col === 0) { garantirEspaco(doc, p, alt + 48); yLinha = doc.y; }
    const x = 40 + col * (larg + 16);
    doc.rect(x, yLinha, larg, alt).lineWidth(0.5).stroke(COR.linha);
    try {
      doc.image(f.buffer || f.file_path, x + 4, yLinha + 4, { fit: [larg - 8, alt - 8], align: 'center', valign: 'center' });
    } catch (e) {
      doc.font('Helvetica').fontSize(9).fill(COR.vermelho).text('(não foi possível incorporar esta imagem)', x + 8, yLinha + alt / 2 - 6, { width: larg - 16, align: 'center' });
    }
    doc.font('Helvetica-Bold').fontSize(8.5).fill(COR.suave).text(`Foto ${i + 1}`, x, yLinha + alt + 4, { width: larg });
    doc.font('Helvetica').fontSize(9).fill(COR.tinta).text(f.legenda || '', x, doc.y + 1, { width: larg, height: 28, ellipsis: true });
    if (col === 1 || i === fotos.length - 1) { doc.y = yLinha + alt + 46; col = 0; } else col = 1;
  }
  doc.fill(COR.tinta);
}

async function escreverOcorrencia(doc, p, anexos, { linkDe, validadeDias }) {
  const st = STATUS[p.status] || { label: p.status, significado: '' };

  secao(doc, p, 1, 'Identificação');
  campo(doc, 'Loja', p.loja);
  campo(doc, 'Número do pedido', p.order_id);
  if (p.claim_id) campo(doc, 'Reclamação / mediação', p.claim_id);
  campo(doc, 'Data da ocorrência', dataBR(p.data_ocorrencia));

  secao(doc, p, 2, 'Anúncio');
  campo(doc, 'Título do anúncio', p.titulo);
  if (p.item_id) campo(doc, 'Código do anúncio', p.item_id);
  if (p.sku) campo(doc, 'SKU', p.sku);

  secao(doc, p, 3, 'Descrição da ocorrência — o que aconteceu e por que ocorreu a devolução');
  if (p.motivo_label) campo(doc, 'Motivo', p.motivo_label);
  paragrafo(doc, p, p.o_que_houve);

  secao(doc, p, 4, 'Contraprova (argumentação para contestação)');
  paragrafo(doc, p, p.contra_prova);

  const fotos = anexos.filter((a) => a.tipo === 'foto' || (a.tipo === 'documento' && EMBUTIVEL.test(a.mime)));
  secao(doc, p, 5, `Evidências fotográficas (${fotos.length})`);
  const embutir = [], semEmbutir = [];
  for (const f of fotos) {
    if (EMBUTIVEL.test(f.mime) && fs.existsSync(f.file_path)) embutir.push(f); else semEmbutir.push(f);
  }
  if (embutir.length) grade(doc, p, embutir);
  else doc.font('Helvetica').fontSize(10).fill(COR.suave).text('Nenhuma fotografia anexada.', 40);

  // Com link do vídeo (Google Drive) o PDF usa SÓ ele — vídeos enviados ao sistema ficam de fora (pedido do usuário,
  // 08/12/2026). Sem link do Drive, os vídeos enviados entram com link temporário + QR.
  const videos = p.video_link ? [] : anexos.filter((a) => a.tipo === 'video');
  const docs = anexos.filter((a) => (a.tipo === 'documento' && !EMBUTIVEL.test(a.mime)) || semEmbutir.includes(a));
  secao(doc, p, 6, 'Vídeos e documentos (acesso por link ou QR Code)');
  if (!videos.length && !docs.length && !p.video_link) doc.font('Helvetica').fontSize(10).fill(COR.suave).text('Nenhum vídeo ou documento anexado.', 40);
  if (p.video_link) await linkComQr(doc, p, 'Vídeo da ocorrência (Google Drive)', p.video_link);
  // Vídeo/documento enviado ao sistema: link temporário assinado (sem segredo configurado → só o nome, sem QR).
  const anexoComLink = async (rotulo, a) => {
    const url = linkDe(a.token);
    if (url) await linkComQr(doc, p, rotulo, url);
    else campo(doc, rotulo, a.nome_original || 'arquivo guardado no sistema');
  };
  for (const [i, v] of videos.entries()) await anexoComLink(`Vídeo ${i + 1}${v.legenda ? ` — ${v.legenda}` : ''}`, v);
  for (const [i, d] of docs.entries()) await anexoComLink(`Documento ${i + 1}${d.legenda ? ` — ${d.legenda}` : ''}${d.nome_original ? ` (${d.nome_original})` : ''}`, d);
  if (videos.length || docs.length) {
    const ate = new Date(Date.now() + validadeDias * 86400000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    doc.font('Helvetica-Oblique').fontSize(8.5).fill(COR.suave).text(`Links de acesso válidos até ${ate}.`, 40, doc.y, { width: doc.page.width - 80 });
    doc.fill(COR.tinta).moveDown(0.3);
  }

  secao(doc, p, 7, 'Valores');
  campo(doc, 'Valor do prejuízo', brl(p.prejuizo), p.prejuizo ? COR.vermelho : null);
  if (p.valor_recuperado) campo(doc, 'Valor recuperado', brl(p.valor_recuperado), COR.verde);

  secao(doc, p, 8, 'Status e datas');
  const nomeStatus = p.situacao_label && p.situacao_label !== st.label ? `${p.situacao_label} (${st.label})` : st.label;   // status personalizado (v152)
  campo(doc, 'Status', `${nomeStatus}${st.significado ? ` — ${st.significado}` : ''}`, COR.destaque);
  campo(doc, 'Afetou a reputação?', p.afetou_reputacao === 'sim' ? 'Sim' : p.afetou_reputacao === 'nao' ? 'Não' : 'Não informado', p.afetou_reputacao === 'sim' ? COR.vermelho : null);
  campo(doc, 'Data da ocorrência', dataBR(p.data_ocorrencia));
  if (p.contestacao_em) campo(doc, 'Contestação aberta em', dataBR(p.contestacao_em));
  if (p.analisado_por) campo(doc, 'Analisado por', p.analisado_por);
  campo(doc, 'Data de conclusão', dataBR(p.data_conclusao));
}

// Gera o PDF num stream (res). ocorrencias = [{...prova, loja, anexos:[...]}]
// opts = { linkDe(token) → URL temporária ou null, validadeDias }
async function gerarPdfProvas(stream, ocorrencias, opts) {
  const doc = new PDFDocument({ size: 'A4', autoFirstPage: false, margins: { top: 84, bottom: 50, left: 40, right: 40 }, bufferPages: true,
    info: { Title: ocorrencias.length === 1 ? `Pedido ${ocorrencias[0].order_id}` : `Contestações de devolução — ${ocorrencias.map((o) => o.order_id).slice(0, 5).join(', ')}${ocorrencias.length > 5 ? '…' : ''}`,
      Author: 'ML Dashboard' } });
  doc.pipe(stream);
  let atual = null;
  // Toda página (inclusive a que o pdfkit cria sozinho quando um texto longo transborda) ganha o cabeçalho da ocorrência;
  // depois volta a fonte do parágrafo para o texto continuar igual.
  doc.on('pageAdded', () => {
    if (!atual) return;
    cabecalhoPagina(doc, atual);
    doc.font('Helvetica').fontSize(10.5).fill(COR.tinta);
  });
  for (const o of ocorrencias) {
    atual = o;
    doc.addPage();
    await escreverOcorrencia(doc, o, o.anexos || [], opts);
  }
  if (!ocorrencias.length) { atual = null; doc.addPage(); doc.font('Helvetica').fontSize(12).text('Nenhuma ocorrência no filtro escolhido.', 40, 84); }
  // Rodapé com número da página em todas as páginas. Escreve ABAIXO da margem → zera a margem de baixo enquanto
  // escreve (senão o pdfkit cria página em branco) e desliga o cabeçalho automático (atual = null).
  atual = null;
  const range = doc.bufferedPageRange();
  const geradoEm = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const mb = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fill(COR.suave)
      .text(`Gerado em ${geradoEm}  ·  página ${i + 1} de ${range.count}`, 40, doc.page.height - 34, { width: doc.page.width - 80, align: 'right', lineBreak: false });
    doc.page.margins.bottom = mb;
  }
  doc.end();
}

module.exports = { gerarPdfProvas };
