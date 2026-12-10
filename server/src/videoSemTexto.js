// "Baixar sem texto" (10/12/2026, pedido do usuário): cópia do vídeo gravado SEM a faixa de texto queimada no topo
// (data/hora, pedido, comprador, produto — js/videoOverlay.js). O original fica intacto (é a prova para o ML); esta
// cópia é gerada na hora pelo ffmpeg do servidor, com a faixa BORRADA (não cortada: o vídeo mantém o tamanho e o que
// a câmera mostrava embaixo da faixa continua visível, só sem leitura). Saída MP4 (H.264), abre em qualquer celular.
//
// A altura da faixa é a mesma conta do videoOverlay.js: fonte = max(14, round(largura/46)), espaço = round(fonte*0,5),
// altura = linhas × (fonte + espaço) + espaço. Embalagem = 4 linhas; devolução = 5. Feita como expressão do ffmpeg
// (usa a largura real do vídeo, sem precisar do ffprobe).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const F = 'max(14,round(iw/46))';
const alturaFaixa = (linhas) => `${linhas}*(${F}+round(${F}*0.5))+round(${F}*0.5)+6`;

let rodando = 0;
const MAX_SIMULTANEOS = 1;   // ffmpeg é pesado: um por vez para não atrapalhar o servidor
const TIMEOUT_MS = 5 * 60 * 1000;

function gerar(entrada, linhas) {
  return new Promise((resolve, reject) => {
    if (rodando >= MAX_SIMULTANEOS) return reject(Object.assign(new Error('já tem um vídeo sendo preparado — tente de novo em alguns segundos'), { status: 429 }));
    if (!fs.existsSync(entrada)) return reject(Object.assign(new Error('arquivo de vídeo não encontrado no disco'), { status: 404 }));
    const saida = path.join(os.tmpdir(), `sem-texto-${process.pid}-${Date.now()}.mp4`);
    const h = alturaFaixa(linhas);
    const filtro = `[0:v]split[base][topo];[topo]crop=w=iw:h='${h}':x=0:y=0,boxblur=luma_radius=28:luma_power=3:chroma_radius=14:chroma_power=2[borrado];`
      + `[base][borrado]overlay=0:0,format=yuv420p,scale=trunc(iw/2)*2:trunc(ih/2)*2[v]`;
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', entrada, '-filter_complex', filtro, '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', saida];
    rodando++;
    let erro = '';
    let p;
    try { p = spawn('ffmpeg', args); } catch (e) { rodando--; return reject(e); }
    const tempo = setTimeout(() => { p.kill('SIGKILL'); }, TIMEOUT_MS);
    p.stderr.on('data', (d) => { erro = (erro + d).slice(-2000); });
    p.on('error', (e) => {
      clearTimeout(tempo); rodando--;
      reject(e.code === 'ENOENT' ? Object.assign(new Error('ffmpeg não está instalado no servidor (sudo apt install -y ffmpeg)'), { status: 501 }) : e);
    });
    p.on('close', (code) => {
      clearTimeout(tempo); rodando--;
      if (code === 0 && fs.existsSync(saida)) return resolve(saida);
      fs.rm(saida, { force: true }, () => {});
      reject(new Error(`ffmpeg falhou (${code}): ${erro.trim().split('\n').pop() || 'sem detalhe'}`));
    });
  });
}

// Gera e manda como download; apaga o temporário depois. nome = nome do arquivo baixado (sem extensão).
async function enviar(res, entrada, linhas, nome) {
  const t0 = Date.now();
  let saida;
  try { saida = await gerar(entrada, linhas); } catch (e) {
    console.warn('[video-sem-texto]', e.message);
    return res.status(e.status || 500).json({ error: e.message });
  }
  console.log(`[video-sem-texto] ${path.basename(entrada)} → ${Math.round((Date.now() - t0) / 100) / 10}s`);
  res.download(saida, `${nome}_sem_texto.mp4`, () => fs.rm(saida, { force: true }, () => {}));
}

module.exports = { gerar, enviar, alturaFaixa };
