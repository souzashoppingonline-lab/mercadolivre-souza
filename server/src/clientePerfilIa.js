// Perfil do comprador com IA (v197) — prompt e normalização puros (testados em
// server/test/clientePerfilIa.test.js). A IA lê o perfil calculado (clienteResumo.perfilCompras) e
// traça a estratégia pro Canal de transmissão do ML (comunicação vai pra TODOS os seguidores da loja —
// não existe envio individual nem contato fora do ML; regras do ML).

const SYSTEM = `Você é um analista sênior de CRM e retenção de clientes de e-commerce no Mercado Livre Brasil.
Recebe o histórico de UM comprador (datas, horários, ritmo de recompra, produtos, pagamento, devoluções, local) e devolve:
1) o perfil desse comprador; 2) uma estratégia de comunicação pelo "Canal de transmissão" do Mercado Livre.
Regras do canal que você DEVE respeitar: a comunicação (mensagem com oferta/cupom, ou story) é enviada pela loja a TODOS os
seguidores — não dá para mandar só para esse cliente, nem contatá-lo fora do Mercado Livre (proibido). Então trate o
comprador como representante de um grupo parecido e diga QUANDO enviar (dia da semana, faixa de horário e data concreta)
e O QUE comunicar para trazer esse tipo de cliente de volta. O ML também tem "cupom de recompra" automático (seguidores
que compraram nos últimos 120 dias) — considere isso. Baseie-se só nos dados; se houver poucas compras, diga que a
confiança é baixa. Horários estão no fuso de São Paulo. Responda APENAS com um JSON válido, em português do Brasil.`;

const FORMATO = `{
  "perfil": "2 a 3 frases sobre quem é esse comprador",
  "tipo": "rótulo curto (ex.: 'Reposição mensal, compra à noite')",
  "confianca": "baixa|média|alta",
  "padroes": ["padrão observado nas datas/horários/produtos", "..."],
  "risco_perda": "baixo|médio|alto",
  "motivo_risco": "por quê",
  "melhor_dia_semana": "ex.: quinta-feira",
  "melhor_horario": "ex.: 19h às 21h",
  "data_sugerida": "AAAA-MM-DD (a partir de hoje)",
  "por_que_essa_data": "explicação curta ligando ao ritmo/período do mês dele",
  "estrategia": ["passo 1", "passo 2", "passo 3"],
  "mensagem_sugerida": "texto da comunicação, até 300 caracteres, sem citar nome do cliente",
  "produtos_destacar": ["produto", "..."],
  "oferta_sugerida": "ex.: cupom de 10% no kit X / frete grátis acima de R$ Y",
  "alertas": ["ex.: teve devolução por defeito — reforçar qualidade", "..."]
}`;

// Dados enxutos pra IA (sem apelido do comprador: não é necessário pra análise).
function montarEntrada({ resumo, mensagens = null, hoje = new Date() }) {
  const r = resumo || {}, p = r.perfil || {};
  return {
    hoje: new Date(hoje).toISOString().slice(0, 10),
    local: { estado: r.estado || null, cidade: r.cidade || null },
    totais: { pedidos: r.pedidos, unidades: r.unidades, gasto: r.gasto, ticket: r.ticket, lojas: (r.lojas || []).map((l) => l.loja) },
    datas_de_compra: p.datas || [],
    horario: { hora_mais_comum: p.hora_mais_comum, turno: p.turno_mais_comum, por_turno: p.por_turno, dia_semana: p.dia_semana_mais_comum, por_dia_semana: p.por_dia_semana, periodo_do_mes: p.periodo_mes_mais_comum },
    ritmo: { intervalos_dias: p.intervalos_dias, mediano: p.intervalo_mediano, min: p.intervalo_min, max: p.intervalo_max, regularidade: p.regularidade,
      dias_entre_primeira_e_ultima: p.dias_entre_primeira_e_ultima, compras_por_mes: p.compras_por_mes,
      dias_sem_comprar: p.dias_sem_comprar, proxima_compra_esperada: p.proxima_compra_esperada, atraso_dias: p.atraso_dias, situacao: p.situacao },
    produtos: (r.produtos || []).slice(0, 8).map((x) => ({ produto: x.title, vezes: x.vezes, unidades: x.unidades, valor: x.valor, ultima: x.ultima && String(x.ultima).slice(0, 10) })),
    pagamento: r.pagamentos || [],
    cancelados: r.cancelados || { qtd: 0 },
    devolucoes: (r.devolucoes || []).map((d) => ({ produto: d.title, motivo: d.reason, data: d.date && String(d.date).slice(0, 10) })),
    conversas_pos_venda: mensagens ? mensagens.conversas || 0 : 0,
  };
}

function montarPrompt(entrada) {
  return `Dados do comprador (JSON):\n${JSON.stringify(entrada)}\n\nDevolva exatamente neste formato JSON:\n${FORMATO}`;
}

// Garante os campos/tipos esperados (a IA pode omitir ou trocar tipo).
function normalizar(a = {}) {
  const txt = (v, max = 600) => (v == null ? '' : String(v)).trim().slice(0, max);
  const lista = (v, n = 6) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => txt(x, 240)).filter(Boolean).slice(0, n);
  const nivel = (v, ok) => (ok.includes(String(v || '').toLowerCase()) ? String(v).toLowerCase() : null);
  return {
    perfil: txt(a.perfil), tipo: txt(a.tipo, 120), confianca: nivel(a.confianca, ['baixa', 'média', 'alta']),
    padroes: lista(a.padroes), risco_perda: nivel(a.risco_perda, ['baixo', 'médio', 'alto']), motivo_risco: txt(a.motivo_risco, 300),
    melhor_dia_semana: txt(a.melhor_dia_semana, 60), melhor_horario: txt(a.melhor_horario, 60),
    data_sugerida: /^\d{4}-\d{2}-\d{2}$/.test(String(a.data_sugerida || '')) ? a.data_sugerida : null, por_que_essa_data: txt(a.por_que_essa_data, 300),
    estrategia: lista(a.estrategia), mensagem_sugerida: txt(a.mensagem_sugerida, 400), produtos_destacar: lista(a.produtos_destacar, 5),
    oferta_sugerida: txt(a.oferta_sugerida, 240), alertas: lista(a.alertas, 4),
  };
}

module.exports = { SYSTEM, montarEntrada, montarPrompt, normalizar };
