// Exportar a lista "Ruptura iminente" (vende bem e vai acabar) em Excel e PDF/impressão — fonte única,
// usada na Reposição de Estoque e na Central do Assistente (pedido do usuário: imprimir e mandar para o analista).
//   RupturaExport.excel({ dias, items, em }, botao)   → baixa .xlsx (números de verdade + colunas "Qtd pedida"/"Obs." em branco)
//   RupturaExport.pdf({ dias, items, em })            → abre a página A4 deitada e chama a impressão (ou "Salvar como PDF")
// items = resposta de GET /api/alertas/ruptura (DB.getRupturaEstoque).
(function (root) {
  const rupData = d => d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const rupEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function rupCarregarScript(src) { return new Promise((ok, erro) => { if ([...document.scripts].some(x => x.src === src)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => erro(new Error('não carregou a biblioteca do Excel — confira a internet')); document.head.appendChild(s); }); }
  function rupAviso(tit, txt) { if (window.Toast) Toast.show('erro', tit, `<small>${rupEsc(txt)}</small>`); else alert(tit + ' — ' + txt); }
  async function excel(RUP, btn) {
    if (!RUP || !RUP.items.length) return rupAviso('Nada para exportar', 'nenhum anúncio em ruptura no filtro escolhido');
    if (btn) btn.disabled = true;
    try {
      await rupCarregarScript('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
      const cab = ['Loja', 'Anúncio (MLB)', 'Produto', 'Estoque', 'Venda/dia', 'Dias restantes', 'Comprar (sugestão)', 'Qtd pedida', 'Obs.'];
      const linhas = RUP.items.map(it => [it.loja, it.ml_id, it.title, Number(it.stock), Number(it.venda_dia), Number(it.dias_restantes), Number(it.sugestao_compra) || 0, '', '']);
      const total = RUP.items.reduce((s, it) => s + (Number(it.sugestao_compra) || 0), 0);
      const aoa = [[`Ruptura iminente — vende bem e vai acabar em menos de ${RUP.dias} dias`], [`Gerado em ${rupData(RUP.em)} · ${RUP.items.length} anúncio(s) · ${total} un. sugeridas`], [], cab, ...linhas, [], ['TOTAL', '', '', '', '', '', total]];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      for (let r = 4; r < 4 + linhas.length; r++) { const c = ws[XLSX.utils.encode_cell({ r, c: 4 })]; if (c) c.z = '0.00'; }
      ws['!cols'] = [{ wch: 24 }, { wch: 16 }, { wch: 60 }, { wch: 9 }, { wch: 10 }, { wch: 14 }, { wch: 18 }, { wch: 12 }, { wch: 30 }];
      ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 3, c: 0 }, e: { r: 3 + linhas.length, c: cab.length - 1 } }) };
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Ruptura');
      XLSX.writeFile(wb, `ruptura-estoque_${new Date().toISOString().slice(0, 10)}.xlsx`);
      if (window.Toast) Toast.show('', 'Excel baixado', `<small>${RUP.items.length} anúncio(s) · ${total} un. sugeridas</small>`);
    } catch (e) { rupAviso('Não gerou o Excel', e.message); }
    finally { if (btn) btn.disabled = false; }
  }
  function pdf(RUP) {
    if (!RUP || !RUP.items.length) return rupAviso('Nada para imprimir', 'nenhum anúncio em ruptura no filtro escolhido');
    const total = RUP.items.reduce((s, it) => s + (Number(it.sugestao_compra) || 0), 0);
    const urg = RUP.items.filter(it => it.dias_restantes <= 3).length;
    const w = window.open('', '_blank'); if (!w) return rupAviso('Janela bloqueada', 'libere pop-ups deste site para imprimir');
    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Ruptura iminente — ${rupData(RUP.em)}</title><style>
      @page { size: A4 landscape; margin: 12mm; } * { box-sizing: border-box; } body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11px; margin: 0; }
      h1 { font-size: 17px; margin: 0 0 2px; } .sub { color: #555; margin-bottom: 10px; } .res { display: flex; gap: 10px; margin-bottom: 10px; }
      .res div { border: 1px solid #ccc; border-radius: 6px; padding: 6px 10px; } .res b { display: block; font-size: 15px; }
      table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #bbb; padding: 5px 6px; text-align: left; vertical-align: top; }
      th { background: #f0f0f0; font-size: 10px; text-transform: uppercase; } td.n { text-align: right; white-space: nowrap; } tr { page-break-inside: avoid; }
      .r { color: #c0392b; font-weight: 700; } .a { color: #d35400; font-weight: 700; } .vazio { width: 70px; } .obs { width: 140px; }
      tfoot td { font-weight: 700; background: #fafafa; } .rod { margin-top: 8px; font-size: 9.5px; color: #777; }
    </style></head><body>
      <h1>🔥 Ruptura iminente — vende bem e vai acabar</h1>
      <div class="sub">Anúncios com menos de ${rupEsc(RUP.dias)} dias de estoque no ritmo atual · gerado em ${rupData(RUP.em)}</div>
      <div class="res"><div><b>${RUP.items.length}</b>anúncios</div><div><b>${urg}</b>acabam em até 3 dias</div><div><b>${total}</b>un. sugeridas para comprar</div></div>
      <table><thead><tr><th>Loja</th><th>Produto</th><th>MLB</th><th>Estoque</th><th>Venda/dia</th><th>Dias rest.</th><th>Comprar</th><th class="vazio">Qtd pedida</th><th class="obs">Obs.</th></tr></thead><tbody>
      ${RUP.items.map(it => `<tr><td>${rupEsc(it.loja)}</td><td>${rupEsc(it.title)}</td><td>${rupEsc(it.ml_id)}</td><td class="n">${rupEsc(it.stock)}</td><td class="n">${rupEsc(it.venda_dia)}</td>
        <td class="n ${it.dias_restantes <= 3 ? 'r' : it.dias_restantes <= 7 ? 'a' : ''}">${rupEsc(it.dias_restantes)} ${it.dias_restantes === 1 ? 'dia' : 'dias'}</td><td class="n">${it.sugestao_compra > 0 ? '+' + rupEsc(it.sugestao_compra) : '—'}</td><td></td><td></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="6">Total sugerido</td><td class="n">${total}</td><td></td><td></td></tr></tfoot></table>
      <div class="rod">Comprar = venda/dia × 30 dias − estoque atual (sugestão; o analista confere fornecedor, prazo e caixa). Fonte: ML Dashboard → Reposição de Estoque.</div>
      <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };<\/script></body></html>`);
    w.document.close();
  }
  root.RupturaExport = { excel, pdf };
})(window);
