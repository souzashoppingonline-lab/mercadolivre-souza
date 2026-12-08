const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { normalizarProva, valorBR, tipoAnexo, dataLocal, ProvaInvalida, checklistProva, validarFinalizacao, situacaoPrazo, diferencas,
  linkPublico, conferirLink, variacao } = require('../src/provasRegras');
const { mensagemSextaProvas, ehSextaSP } = require('../src/provasAlerta');
const { gerarPdfProvas } = require('../src/provaPdf');

test('provas: valores em R$ aceitos do jeito que digitam (Postel)', () => {
  assert.equal(valorBR('1.234,56'), 1234.56);
  assert.equal(valorBR('R$ 50'), 50);
  assert.equal(valorBR('114.99'), 114.99);
  assert.equal(valorBR(''), null);
  assert.ok(Number.isNaN(valorBR('abc')));
  assert.ok(Number.isNaN(valorBR('-5')));
});

test('provas: status, prejuízo obrigatório e datas automáticas', () => {
  const hoje = '2026-12-07';
  const n = normalizarProva({ order_id: '2000019905878288', titulo: 'Xícara' }, null, hoje);
  assert.equal(n.status, 'em_analise'); assert.equal(n.data_ocorrencia, hoje); assert.equal(n.data_conclusao, null);
  assert.throws(() => normalizarProva({ order_id: '1', status: 'prejuizo_confirmado' }, null, hoje), ProvaInvalida);
  assert.throws(() => normalizarProva({ order_id: '1', status: 'recuperado' }, null, hoje), /valor recuperado/);
  assert.throws(() => normalizarProva({ order_id: '1', status: 'xyz' }, null, hoje), /status inválido/);
  assert.throws(() => normalizarProva({}, null, hoje), /número do pedido/);
  assert.throws(() => normalizarProva({ order_id: '1', video_link: 'javascript:alert(1)' }, null, hoje), /http/);
  const p = normalizarProva({ order_id: '1', status: 'prejuizo_confirmado', prejuizo: '114,99', data_ocorrencia: '2026-12-05' }, null, hoje);
  assert.equal(p.prejuizo, 114.99); assert.equal(p.data_conclusao, hoje);          // fechou → conclusão = hoje
  const c = normalizarProva({ status: 'contestacao_aberta' }, { order_id: '1', status: 'prova_finalizada', data_ocorrencia: new Date(2026, 11, 5) }, hoje);
  assert.equal(c.contestacao_em, hoje); assert.equal(c.data_ocorrencia, '2026-12-05');
  const r = normalizarProva({ status: 'em_analise' }, { order_id: '1', status: 'devolucao_concluida', data_conclusao: new Date(2026, 11, 6), contestacao_em: new Date(2026, 11, 6), data_ocorrencia: new Date(2026, 11, 5) }, hoje);
  assert.equal(r.data_conclusao, null); assert.equal(r.contestacao_em, '2026-12-06');   // reabriu: limpa conclusão, mantém contestação
  assert.throws(() => normalizarProva({ order_id: '1', data_ocorrencia: '2026-12-07', data_conclusao: '2026-12-01', status: 'devolucao_concluida' }, null, hoje), /antes da ocorrência/);
  assert.equal(dataLocal(new Date(2026, 0, 31)), '2026-01-31');
});

test('provas: tipo da evidência pelo arquivo', () => {
  assert.equal(tipoAnexo('image/jpeg'), 'foto');
  assert.equal(tipoAnexo('image/png', 'documento'), 'documento');
  assert.equal(tipoAnexo('video/mp4'), 'video');
  assert.equal(tipoAnexo('application/pdf'), 'documento');
  assert.equal(tipoAnexo('application/x-msdownload'), null);
});

test('provas: lembrete de sexta', () => {
  assert.equal(ehSextaSP(new Date('2026-12-11T12:00:00Z')), true);
  assert.equal(ehSextaSP(new Date('2026-12-07T12:00:00Z')), false);
  const m = mensagemSextaProvas({ base: 'https://x', prontas: [{ id: 7, loja: 'UNIFULL', order_id: '200001', titulo: 'Xícara <vidro>', valor: 114.99 }],
    prazos: [{ loja: 'TOP', order_id: '300', horas: 30, status: 'em_analise' }, { loja: 'TOP', order_id: '301', horas: 100, status: 'prova_finalizada' }],
    semEvidencia: [{ loja: 'TOP', order_id: '300', faltando: ['Fotos anexadas'] }], encerradasMl: [{ loja: 'TOP', order_id: '400', sugestao: 'recuperado' }],
    aguardando: 2, emAnalise: 1 });
  assert.match(m, /1 prova\(s\) pronta/); assert.match(m, /Xícara &lt;vidro&gt;/); assert.match(m, /R\$\s114,99/);
  assert.match(m, /pdf\?ids=7">Baixar o PDF do lote/);
  assert.match(m, /🔴 TOP · <code>300<\/code> · <b>faltam 1 d 6 h<\/b>/); assert.match(m, /🟡 TOP · <code>301<\/code>/);
  assert.match(m, /falta: Fotos anexadas/); assert.match(m, /sugestão: <b>Recuperado/);
  assert.match(m, /2 contestação/); assert.match(m, /#provas\/pendencias/);
  const vazio = mensagemSextaProvas({});
  assert.match(vazio, /nenhuma prova pronta ✅/); assert.match(vazio, /nenhum prazo/); assert.doesNotMatch(vazio, /Encerradas no ML/);
});

test('provas: PDF com foto incorporada, QR Code e várias ocorrências', async () => {
  // JPEG mínimo válido (1×1) para incorporar
  const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prova-'));
  const foto = path.join(dir, 'f.jpg'); fs.writeFileSync(foto, jpg);
  const base = { id: 1, loja: 'UNIFULL', order_id: '2000019905878288', claim_id: '5628884802', titulo: 'Xícara Vidro Duplo 5un',
    o_que_houve: 'Comprador diz que a embalagem chegou danificada. '.repeat(40), contra_prova: 'Produto saiu íntegro e com etiqueta FRÁGIL. '.repeat(60),
    status: 'prejuizo_confirmado', prejuizo: 114.99, data_ocorrencia: '2026-12-07', data_conclusao: '2026-12-08', video_link: 'https://exemplo.com/v' };
  const anexos = [
    { tipo: 'foto', mime: 'image/jpeg', file_path: foto, legenda: 'Caixa lacrada antes da coleta', token: 'a'.repeat(32) },
    { tipo: 'foto', mime: 'image/jpeg', file_path: foto, legenda: 'Plástico bolha', token: 'b'.repeat(32) },
    { tipo: 'video', mime: 'video/mp4', file_path: '/x.mp4', legenda: 'Embalagem', token: 'c'.repeat(32) },
    { tipo: 'documento', mime: 'application/pdf', file_path: '/x.pdf', legenda: 'NF', nome_original: 'nf.pdf', token: 'd'.repeat(32) },
  ];
  const out = new PassThrough(); const partes = []; out.on('data', (d) => partes.push(d));
  const fim = new Promise((r) => out.on('end', r));
  await gerarPdfProvas(out, [{ ...base, anexos }, { ...base, id: 2, status: 'em_analise', prejuizo: null, anexos: [] }], { linkDe: (t) => `https://site.test/api/publico/prova/${t}`, validadeDias: 60 });
  await fim;
  const pdf = Buffer.concat(partes);
  const txt = pdf.toString('latin1');
  assert.ok(pdf.subarray(0, 5).toString() === '%PDF-');
  assert.ok((txt.match(/\/Subtype \/Image/g) || []).length >= 3, 'fotos + QR codes incorporados');
  assert.ok(txt.includes('https://exemplo.com/v'), 'link do Drive clicável');
  assert.ok(txt.includes('https://site.test/api/publico/prova/' + 'd'.repeat(32)), 'documento com link temporário');
  assert.ok((txt.match(/\/Type \/Page\b/g) || []).length >= 3, 'cada ocorrência em página nova (+ textos longos)');
});

test('provas: PDF sem páginas em branco (rodapé não cria página)', async () => {
  const out = new PassThrough(); const partes = []; out.on('data', (d) => partes.push(d));
  const fim = new Promise((r) => out.on('end', r));
  await gerarPdfProvas(out, [{ id: 9, order_id: '1', status: 'em_analise', data_ocorrencia: '2026-12-07', anexos: [] }], { linkDe: () => null, validadeDias: 60 });
  await fim;
  const paginas = (Buffer.concat(partes).toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.equal(paginas, 1);
});

test('provas: campo "afetou a reputação"', () => {
  assert.equal(normalizarProva({ order_id: '1', afetou_reputacao: 'sim' }, null, '2026-12-07').afetou_reputacao, 'sim');
  assert.equal(normalizarProva({ order_id: '1', afetou_reputacao: '' }, null, '2026-12-07').afetou_reputacao, null);
  assert.equal(normalizarProva({ status: 'prova_finalizada' }, { order_id: '1', afetou_reputacao: 'nao', data_ocorrencia: '2026-12-01' }, '2026-12-07').afetou_reputacao, 'nao');
  assert.throws(() => normalizarProva({ order_id: '1', afetou_reputacao: 'talvez' }, null, '2026-12-07'), /reputação/);
});

test('provas: checklist de evidências bloqueia finalizar incompleto (só na transição)', () => {
  const cheia = { order_id: '1', titulo: 'X', o_que_houve: 'a', contra_prova: 'b', prejuizo: 0, status: 'prova_finalizada' };
  assert.equal(checklistProva(cheia, { fotos: 1 }).completa, true, 'vídeo é opcional; prejuízo 0 vale');
  assert.equal(checklistProva(cheia, {}).completa, true, 'evidência anexada é opcional (08/12/2026)');
  assert.equal(checklistProva(cheia, { documentos: 1 }).itens.find((i) => i.chave === 'fotos').ok, true, 'qualquer arquivo conta');
  assert.deepEqual(checklistProva({ order_id: '1' }, {}).faltando,
    ['Identificação do produto', 'Descrição da ocorrência', 'Contraprova preenchida', 'Valor financeiro registrado']);
  assert.throws(() => validarFinalizacao({ ...cheia, contra_prova: '' }, { status: 'em_analise' }, { fotos: 0 }), /falta: Contraprova preenchida/);
  assert.doesNotThrow(() => validarFinalizacao(cheia, { status: 'em_analise' }, { fotos: 2 }));
  assert.doesNotThrow(() => validarFinalizacao({ ...cheia, contra_prova: '' }, { status: 'prova_finalizada' }, { fotos: 0 }), 'já finalizada → edição não trava');
  assert.doesNotThrow(() => validarFinalizacao({ order_id: '1', status: 'em_analise' }, null, {}));
});

test('provas: prazo (manual dd/mm/aaaa → 23:59 SP) e nível de urgência', () => {
  assert.equal(normalizarProva({ order_id: '1', prazo_contestacao: '09/12/2026' }, null, '2026-12-07').prazo_contestacao, '2026-12-09T23:59:00-03:00');
  assert.throws(() => normalizarProva({ order_id: '1', prazo_contestacao: 'amanhã' }, null, '2026-12-07'), /prazo/);
  const agora = new Date('2026-12-07T12:00:00Z');
  assert.equal(situacaoPrazo('2026-12-07T10:00:00Z', agora).nivel, 'vencido');
  assert.equal(situacaoPrazo('2026-12-08T12:00:00Z', agora).nivel, 'urgente');
  assert.equal(situacaoPrazo('2026-12-11T12:00:00Z', agora).nivel, 'atencao');
  assert.equal(situacaoPrazo('2026-12-20T12:00:00Z', agora).nivel, 'ok');
  assert.equal(situacaoPrazo(null, agora), null);
});

test('provas: motivo padronizado e auditoria das alterações', () => {
  assert.equal(normalizarProva({ order_id: '1', motivo: 'avaria_transporte' }, null, '2026-12-07').motivo, 'avaria_transporte');
  assert.throws(() => normalizarProva({ order_id: '1', motivo: 'qualquer' }, null, '2026-12-07'), /motivo/);
  const dif = diferencas({ titulo: 'A', prejuizo: '10.00', data_ocorrencia: new Date(2026, 11, 7) },
    { titulo: 'B', prejuizo: 10, data_ocorrencia: '2026-12-07' }, ['titulo', 'prejuizo', 'data_ocorrencia']);
  assert.deepEqual(dif, { titulo: ['A', 'B'] }, 'número e data iguais em formatos diferentes não contam');
});

test('provas: link temporário assinado (válido, adulterado, vencido)', () => {
  const chave = Buffer.from('k'.repeat(32));
  const token = 'a'.repeat(32), agora = Date.UTC(2026, 11, 7);
  const url = new URL(linkPublico('https://x', token, agora, chave));
  const e = url.searchParams.get('e'), s = url.searchParams.get('s');
  assert.equal(conferirLink(token, e, s, agora, chave), 'ok');
  assert.equal(conferirLink(token, e, 'f'.repeat(32), agora, chave), 'invalido');
  assert.equal(conferirLink('b'.repeat(32), e, s, agora, chave), 'invalido', 'assinatura de outro arquivo não serve');
  assert.equal(conferirLink(token, e, s, agora + 61 * 86400000, chave), 'expirado');
  assert.equal(conferirLink(token, undefined, undefined, agora, chave), 'invalido');
});

test('provas: variação % do comparativo mensal', () => {
  assert.equal(variacao(7, 11), -36.4);
  assert.equal(variacao(150, 100), 50);
  assert.equal(variacao(5, 0), null, 'base zero → "novo"');
  assert.equal(variacao(0, 0), null);
});

// ── Fase 5: Análise IA (provasIa.js — sem chamar a API) ────────────────────────────────────────────
const provasIa = require('../src/provasIa');
const provaCheia = { id: 1, order_id: '200001', loja: 'LOJA', titulo: 'Kit Xícaras', item_id: 'MLB1', o_que_houve: 'Comprador diz que chegou quebrado',
  contra_prova: 'Embalado com plástico bolha', prejuizo: 50, status: 'em_analise', motivo: 'avaria_transporte', data_ocorrencia: '2026-12-07' };

test('provas IA: fatos só do que está registrado (sem reclamação → avisa que não há)', () => {
  const { texto, checklist } = provasIa.montarFatos({ order_id: '9' }, [], {});
  assert.match(texto, /não há reclamação registrada/);
  assert.match(texto, /\(nenhuma evidência anexada\)/);
  assert.match(texto, /\[FALTA\] Evidências anexadas \(qualquer arquivo\) \(opcional\)/);
  assert.equal(checklist.completa, false);
  const r = provasIa.montarFatos(provaCheia, [{ tipo: 'foto', legenda: 'caixa no envio' }], { reclamacao: { motivo: 'Chegou quebrado', status: 'opened' }, reincidencia: 2 });
  assert.match(r.texto, /Motivo informado pelo comprador: Chegou quebrado/);
  assert.match(r.texto, /legenda: "caixa no envio"/);
  assert.match(r.texto, /2 outra\(s\) devolução/);
});

test('provas IA: no máximo 4 fotos JPEG/PNG; arquivo grande ou sumido é ignorado', () => {
  const anexos = [
    ...Array.from({ length: 6 }, (_, i) => ({ tipo: 'foto', mime: 'image/jpeg', file_path: `/f${i}.jpg` })),
    { tipo: 'foto', mime: 'image/webp', file_path: '/x.webp' }, { tipo: 'video', mime: 'video/mp4', file_path: '/v.mp4' },
  ];
  const ler = (f) => { if (f === '/f0.jpg') throw new Error('sumiu'); if (f === '/f1.jpg') return Buffer.alloc(4 * 1024 * 1024); return Buffer.from('jpg'); };
  const { conteudo, fotosEnviadas } = provasIa.montarConteudo(provaCheia, anexos, {}, ler);
  assert.equal(fotosEnviadas, 4);
  assert.equal(conteudo.filter((b) => b.type === 'image').length, 4);
  assert.equal(conteudo.at(-1).type, 'text');
});

test('provas IA: código limita a % pelo checklist e alerta promessa de resultado', () => {
  const ckIncompleto = checklistProva({ order_id: '1', titulo: 'x', o_que_houve: 'a' }, { fotos: 0 });   // 3 de 5 obrigatórios → teto 60%
  const r = provasIa.posProcessar({ argumentacao: 'a', evidencias_faltando: [], inconsistencias: ['texto solto'], texto_ml: 'Com certeza vamos ganhar.',
    probabilidade_documentacao_completa: 95, justificativa_probabilidade: 'j', dados_insuficientes: false }, ckIncompleto);
  assert.equal(r.probabilidade_documentacao_completa, 60);
  assert.equal(r.probabilidade_ia, 95);
  assert.ok(r.alertas.some((t) => /limitado a 60%/.test(t)));
  assert.ok(r.alertas.some((t) => /prometer resultado/.test(t)));
  assert.ok(r.evidencias_faltando.some((e) => /Contraprova preenchida/.test(e)), 'item do checklist entra mesmo se a IA esquecer');
  assert.deepEqual(r.inconsistencias, [{ ponto: 'texto solto', base: '' }]);
  const ok = provasIa.posProcessar({ probabilidade_documentacao_completa: 140, texto_ml: 'Pedimos a análise das evidências.' }, checklistProva(provaCheia, { fotos: 1 }));
  assert.equal(ok.probabilidade_documentacao_completa, 100);
  assert.equal(ok.alertas.length, 0);
  assert.equal(provasIa.posProcessar({ probabilidade_documentacao_completa: 'abc' }, checklistProva(provaCheia, { fotos: 1 })).probabilidade_documentacao_completa, 0);
});

test('provas IA: esquema compatível com structured outputs (additionalProperties:false, sem minimum)', () => {
  const visitar = (s) => {
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(visitar); }
    if (s.type === 'array') visitar(s.items);
    assert.equal(s.minimum, undefined); assert.equal(s.maximum, undefined);
  };
  visitar(provasIa.SCHEMA);
  assert.match(provasIa.SISTEMA, /Não invente/); assert.match(provasIa.SISTEMA, /Nunca garanta/);
});

test('provas: motivo novo cadastrado pelo usuário (slug sem acento) e validação pela lista do banco', () => {
  const { novoMotivo } = require('../src/provasRegras');
  assert.deepEqual(novoMotivo('  cor   diferente da foto '), { chave: 'cor_diferente_da_foto', label: 'Cor diferente da foto' });
  assert.deepEqual(novoMotivo('Embalagem sem etiqueta de FRÁGIL'), { chave: 'embalagem_sem_etiqueta_de_fragil', label: 'Embalagem sem etiqueta de FRÁGIL' });
  assert.throws(() => novoMotivo('ab'), /3 a 60/);
  assert.throws(() => novoMotivo('!!!'), /letras ou números/);
  const doBanco = { cor_diferente_da_foto: 'Cor diferente da foto' };
  assert.equal(normalizarProva({ order_id: '1', motivo: 'cor_diferente_da_foto' }, null, '2026-12-08', doBanco).motivo, 'cor_diferente_da_foto');
  assert.throws(() => normalizarProva({ order_id: '1', motivo: 'cor_diferente_da_foto' }, null, '2026-12-08'), /motivo inválido/, 'sem a lista do banco, só a base fixa');
});

test('provas: PDF com link do Google Drive usa só ele (vídeo enviado fica de fora)', async () => {
  const gerar = async (videoLink) => {
    const out = new PassThrough(); const partes = []; out.on('data', (d) => partes.push(d));
    const fim = new Promise((r) => out.on('end', r));
    await gerarPdfProvas(out, [{ id: 1, order_id: '1', status: 'em_analise', data_ocorrencia: '2026-12-08', video_link: videoLink,
      anexos: [{ tipo: 'video', mime: 'video/mp4', file_path: '/v.mp4', token: 'e'.repeat(32), legenda: 'interno' }] }],
    { linkDe: (t) => `https://x/api/publico/prova/${t}`, validadeDias: 60 });
    await fim; return Buffer.concat(partes).toString('latin1');
  };
  const comDrive = await gerar('https://drive.google.com/file/d/abc/view');
  assert.ok(comDrive.includes('drive.google.com'));
  assert.ok(!comDrive.includes('e'.repeat(32)), 'vídeo enviado não entra quando há link do Drive');
  assert.ok((await gerar(null)).includes('e'.repeat(32)), 'sem Drive, o vídeo enviado entra com link temporário');
});

// ── 08/12/2026: nenhuma reclamação esquecida, comprador reincidente, contraprovas que funcionaram ──
test('provas: mensagem de prazo (48 h e 12 h) mostra loja, pedido, tempo e o que falta', () => {
  const { mensagemPrazo } = require('../src/provasAlerta');
  const m48 = mensagemPrazo([{ loja: 'UNIFULL', order_id: '200001', titulo: 'Xícara <vidro>', horas: 30, faltando: ['Fotos anexadas'] },
    { loja: 'TOP', order_id: '200002', titulo: 'Kit', horas: 5, faltando: [] }], '48h');
  assert.match(m48, /menos de 48 h/); assert.match(m48, /UNIFULL · pedido <code>200001<\/code>/);
  assert.match(m48, /faltam 1 d 6 h/); assert.match(m48, /falta: Fotos anexadas/); assert.match(m48, /prova completa ✅/);
  assert.match(m48, /Xícara &lt;vidro&gt;/, 'escapa HTML do título');
  assert.match(mensagemPrazo([{ order_id: '1', horas: -3, faltando: [] }], '12h'), /Última chamada[\s\S]*venceu há 3 h/);
});

test('provas: comprador reincidente — linha do Telegram e regra (2+ em 90 dias)', async () => {
  const c = require('../src/compradorReincidente');
  assert.equal(c.linhaTelegram(null), '');
  assert.match(c.linhaTelegram({ devolucoes: 3, dias: 90 }), /Comprador reincidente: 3 devoluções em 90 dias/);
  const pool = (n) => ({ query: async () => ({ rows: [{ n }] }) });
  assert.equal(await c.contar(pool(1), 'X'), null);
  assert.deepEqual(await c.contar(pool(2), 'X'), { devolucoes: 2, dias: 90 });
  assert.equal(await c.contar(pool(5), null), null);
});

test('provas IA: contraprovas recuperadas entram como referência, marcadas como de OUTROS pedidos', () => {
  const { texto } = provasIa.montarFatos(provaCheia, [], { exemplos: [{ contra_prova: 'Texto que funcionou', valor_recuperado: 80 }] });
  assert.match(texto, /OUTROS pedidos — só referência/);
  assert.match(texto, /Exemplo 1 \(recuperado R\$\s?80,00\)\nTexto que funcionou/);
  assert.match(provasIa.SISTEMA, /Nunca traga os fatos/);
  assert.doesNotMatch(provasIa.montarFatos(provaCheia, [], {}).texto, /Contraprovas que já recuperaram/);
});

test('provas: resultado do ML vira sugestão (vendedor/garantia → Recuperado; senão Prejuízo) e reputação', () => {
  const { sugestaoResultadoMl, reputacaoDaRespostaMl } = require('../src/provasRegras');
  assert.equal(sugestaoResultadoMl(null), null);
  assert.equal(sugestaoResultadoMl({ reason: 'no_bpp', benefited: ['respondent'], applied_coverage: false }).status_sugerido, 'recuperado');
  const cob = sugestaoResultadoMl({ reason: 'coverage_decision', benefited: ['complainant'], applied_coverage: true }, { valor: 89.9 });
  assert.equal(cob.status_sugerido, 'recuperado'); assert.match(cob.explicacao, /garantia do ML cobriu/); assert.equal(cob.valor, 89.9);
  const perda = sugestaoResultadoMl({ reason: 'payment_refunded', benefited: ['complainant'], applied_coverage: false, closed_by: 'respondent' });
  assert.equal(perda.status_sugerido, 'prejuizo_confirmado'); assert.match(perda.explicacao, /reembolso feito ao comprador/);
  assert.equal(reputacaoDaRespostaMl({ affects_reputation: 'not_affected' }), 'nao');
  assert.equal(reputacaoDaRespostaMl({ affects_reputation: 'affected' }), 'sim');
  assert.equal(reputacaoDaRespostaMl({ affects_reputation: true }), 'sim');
  assert.equal(reputacaoDaRespostaMl({ affects_reputation: 'pending' }), null);
  assert.equal(reputacaoDaRespostaMl(null), null);
});

test('anúncios: anotação de erro (validação, categorias, corrigido exige a correção)', () => {
  const fb = require('../src/anuncioFeedback');
  const ok = fb.normalizarFeedback({ item_id: 'mlb1234567890', categoria: 'foto', descricao: 'Foto mostra 2 unidades', prova_id: '5', origem: 'claude' });
  assert.deepEqual(ok, { item_id: 'MLB1234567890', categoria: 'foto', descricao: 'Foto mostra 2 unidades', origem: 'claude', order_id: null, prova_id: '5' });
  assert.equal(fb.normalizarFeedback({ item_id: '23456789012', descricao: 'Shopee: medida errada' }).origem, 'equipe');
  assert.throws(() => fb.normalizarFeedback({ item_id: 'x', descricao: 'erro qualquer' }), /código do anúncio/);
  assert.throws(() => fb.normalizarFeedback({ item_id: 'MLB1234567890', descricao: 'ab' }), /descreva/);
  assert.throws(() => fb.normalizarFeedback({ item_id: 'MLB1234567890', descricao: 'erro qualquer', categoria: 'nada' }), /categoria/);
  assert.throws(() => fb.mudancaFeedback({ status: 'corrigido' }, { status: 'pendente' }), /o que foi corrigido/);
  assert.deepEqual(fb.mudancaFeedback({ status: 'corrigido', correcao: 'Troquei a foto' }, {}), { status: 'corrigido', correcao: 'Troquei a foto', fechado: true });
  assert.equal(fb.mudancaFeedback({ status: 'pendente' }, { status: 'corrigido', correcao: 'x' }).fechado, false);
});

test('provas: status personalizado (situação) define o status base; nome 3–30 letras', () => {
  const { novaSituacao } = require('../src/provasRegras');
  const SIT = { em_analise: { label: 'Em análise', status_base: 'em_analise' }, assumido_prejuizo: { label: 'Finalizado assumido prejuízo', status_base: 'prejuizo_confirmado' },
    prejuizo_confirmado: { label: 'Prejuízo confirmado', status_base: 'prejuizo_confirmado' } };
  const n = normalizarProva({ order_id: '1', situacao: 'assumido_prejuizo', prejuizo: '50' }, null, '2026-12-08', undefined, SIT);
  assert.equal(n.status, 'prejuizo_confirmado'); assert.equal(n.situacao, 'assumido_prejuizo'); assert.equal(n.data_conclusao, '2026-12-08');
  assert.throws(() => normalizarProva({ order_id: '1', situacao: 'assumido_prejuizo' }, null, '2026-12-08', undefined, SIT), /valor do prejuízo/, 'regras do status base valem');
  assert.throws(() => normalizarProva({ order_id: '1', situacao: 'inventado' }, null, '2026-12-08', undefined, SIT), /status inválido/);
  assert.equal(normalizarProva({ order_id: '1' }, { order_id: '1', status: 'em_analise', situacao: 'em_analise', data_ocorrencia: '2026-12-01' }, '2026-12-08', undefined, SIT).situacao, 'em_analise');
  assert.equal(normalizarProva({ status: 'prejuizo_confirmado', prejuizo: 9 }, { order_id: '1', status: 'em_analise', situacao: 'em_analise', data_ocorrencia: '2026-12-01' }, '2026-12-08', undefined, SIT).situacao,
    'prejuizo_confirmado', 'mudou só o status → volta para a situação base');
  assert.deepEqual(novaSituacao('  aguardando foto do comprador ', 'em_analise'), { chave: 'aguardando_foto_do_comprador', label: 'Aguardando foto do comprador', status_base: 'em_analise' });
  assert.throws(() => novaSituacao('Foi revertido, valor da venda retomado', 'recuperado'), /3 a 30/);
  assert.throws(() => novaSituacao('Qualquer', 'nada'), /funciona/);
});

test('aguardando devolução (v153): marca o dia em que entrou, não fecha, e mantém o dia ao editar', () => {
  const { SEM_PENDENCIA, FECHADOS } = require('../src/provasRegras');
  const hoje = '2026-12-08';
  const n = normalizarProva({ order_id: '123', status: 'aguardando_devolucao', data_ocorrencia: '2026-12-01' }, null, hoje);
  assert.equal(n.aguardando_desde, hoje);
  assert.equal(n.data_conclusao, null, 'aguardando não é encerrado');
  assert.ok(SEM_PENDENCIA.includes('aguardando_devolucao') && !FECHADOS.includes('aguardando_devolucao'));
  const e = normalizarProva({ o_que_houve: 'x' }, { ...n, status: 'aguardando_devolucao', aguardando_desde: '2026-12-03' }, hoje);
  assert.equal(e.aguardando_desde, '2026-12-03', 'editar sem mudar o status mantém o dia');
  const f = normalizarProva({ status: 'devolucao_concluida' }, { ...n, aguardando_desde: '2026-12-03' }, hoje);
  assert.equal(f.data_conclusao, hoje); assert.equal(f.aguardando_desde, '2026-12-03', 'fica como histórico');
});

test('venda Full (v155): automático por padrão; sim/não à mão; valor inválido recusa', () => {
  assert.equal(normalizarProva({ order_id: '1' }, null, '2026-12-08').full_manual, null, 'automático');
  assert.equal(normalizarProva({ order_id: '1', full_manual: 'sim' }, null, '2026-12-08').full_manual, 'sim');
  assert.equal(normalizarProva({ o_que_houve: 'x' }, { order_id: '1', full_manual: 'nao', data_ocorrencia: '2026-12-01' }, '2026-12-08').full_manual, 'nao', 'mantém ao editar');
  assert.equal(normalizarProva({ full_manual: '' }, { order_id: '1', full_manual: 'sim', data_ocorrencia: '2026-12-01' }, '2026-12-08').full_manual, null, 'volta ao automático');
  assert.throws(() => normalizarProva({ order_id: '1', full_manual: 'talvez' }, null, '2026-12-08'), /Full/);
});
