// Leitura da etiqueta bipada → código do envio (fonte única, usada pela Embalagem e pela Consulta).
// Etiqueta ML: QR em JSON ({"id": ...}) ou código de barras numérico; Shopee: rastreio BR… (preservado como veio).
// Ver .claude/embalagem.md ("Formato da etiqueta").
function extractIdNearby(raw) {
  const m = raw.match(/(?:^|[^A-Za-z0-9_])id[^0-9]{0,4}(\d{6,})/);
  return m ? m[1] : null;
}

function parseShippingId(raw) {
  raw = raw.trim();
  try {
    const obj = JSON.parse(raw);
    if (obj && obj.id) return String(obj.id);
  } catch (e) { /* não é JSON válido — tenta os próximos métodos */ }
  const nearby = extractIdNearby(raw);
  if (nearby) return nearby;
  // Etiqueta Shopee: o QR traz o RASTREIO (BR + dígitos + letra final opcional,
  // ex. BR269090120689K). Preserva como veio — não pode virar "só dígitos",
  // senão perde o "BR" e a letra. O backend casa isso por tracking_number.
  const up = raw.toUpperCase();
  if (/^BR[0-9A-Z]{8,}$/.test(up)) return up;
  return raw.replace(/[^0-9]/g, '') || raw;
}

// Miniatura do ML vem pequena (sufixo -I, ~90px) e borra ao ampliar; o sufixo -O é a mesma foto em ~500px.
// Quem usa põe a original em data-orig e, no onerror, volta para ela se a grande falhar.
function fotoGrande(u) { return String(u || '').replace(/^http:\/\//, 'https://').replace(/-I\.(jpg|jpeg|png|webp)$/i, '-O.$1'); }
