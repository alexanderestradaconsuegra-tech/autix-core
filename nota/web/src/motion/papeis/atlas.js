// Atlas de los papeles: facturas, recibos, fichas de pago, estados de cuenta, comprobantes y post-its dibujados en canvas.
// Ningún texto legible: el "texto" está hecho de barras grises, como en el concepto.
import * as THREE from 'three';

const TAM = 2048;

// x, y, ancho, alto en px en el atlas; serrilha = borde troquelado de papel térmico
export const TIPOS = [
  { id: 'nota', r: [8, 8, 568, 792] },
  { id: 'nota-b', r: [592, 8, 576, 792] },
  { id: 'extrato', r: [1184, 8, 552, 792] },
  { id: 'recibo', r: [1752, 8, 288, 720], serrilha: true },
  { id: 'pix', r: [8, 816, 480, 792] },
  { id: 'cupom', r: [504, 816, 344, 792], serrilha: true },
  { id: 'postit', r: [864, 816, 560, 560], cor: '#f4efcf' },
  { id: 'boleto', r: [1440, 816, 600, 288] },
  { id: 'boleto-b', r: [1440, 1120, 600, 288] },
  { id: 'nota-c', r: [864, 1392, 560, 648] },
  { id: 'boleto-c', r: [1440, 1424, 600, 300] },
  { id: 'recibo-b', r: [8, 1624, 480, 416] },
  { id: 'cupom-b', r: [1440, 1740, 600, 300] },
].map(t => ({ ...t, aspecto: t.r[2] / t.r[3] }));

// generador determinista: el atlas sale igual en cada carga
function semente(s) {
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function criarAtlas() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = TAM;
  const g = cv.getContext('2d');
  const rnd = semente(7);

  const tinta = ['#9aa0ab', '#a9aeb8', '#8b919d'];
  const barra = (x, y, w, h = 9, cor) => { g.fillStyle = cor || tinta[(rnd() * 3) | 0]; g.fillRect(x, y, w, h); };
  const linhas = (x, y, w, n, passo = 22, h = 8) => {
    for (let i = 0; i < n; i++) barra(x, y + i * passo, w * (0.45 + rnd() * 0.55), h);
  };
  const fio = (x1, y1, x2, y2, cor = '#cdd1d8', lw = 2) => {
    g.strokeStyle = cor; g.lineWidth = lw; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  };
  const caixa = (x, y, w, h, cor = '#cdd1d8', lw = 2) => { g.strokeStyle = cor; g.lineWidth = lw; g.strokeRect(x, y, w, h); };
  const codigoBarras = (x, y, w, h) => {
    let cx = x;
    while (cx < x + w) {
      const lw = 2 + ((rnd() * 4) | 0);
      if (rnd() > 0.35) { g.fillStyle = '#3f434c'; g.fillRect(cx, y, lw, h); }
      cx += lw + 1 + ((rnd() * 3) | 0);
    }
  };
  const tabela = (x, y, w, h, cols, rows) => {
    caixa(x, y, w, h);
    for (let c = 1; c < cols; c++) fio(x + (w * c) / cols + (rnd() - 0.5) * 30, y, x + (w * c) / cols, y + h);
    for (let r = 1; r < rows; r++) fio(x, y + (h * r) / rows, x + w, y + (h * r) / rows);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (rnd() > 0.25) barra(x + (w * c) / cols + 12, y + (h * r) / rows + (h / rows) / 2 - 4, (w / cols) * (0.3 + rnd() * 0.45), 8);
  };
  const quadradinhos = (x, y, n, tam) => {
    const p = tam / n;
    g.fillStyle = '#3f434c';
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const canto = (a, b) => a < 7 && b < 7;
        if (canto(i, j) || canto(n - 1 - i, j) || canto(i, n - 1 - j)) continue;
        if (rnd() > 0.52) g.fillRect(x + i * p, y + j * p, p, p);
      }
    // tres ojos de esquina, sin formar un código que se lea de verdad
    for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      g.fillRect(x + ox * p, y + oy * p, 7 * p, 7 * p);
      g.fillStyle = '#fbfbf8'; g.fillRect(x + (ox + 1) * p, y + (oy + 1) * p, 5 * p, 5 * p);
      g.fillStyle = '#3f434c'; g.fillRect(x + (ox + 2) * p, y + (oy + 2) * p, 3 * p, 3 * p);
    }
  };

  g.clearRect(0, 0, TAM, TAM);

  for (const t of TIPOS) {
    const [x, y, w, h] = t.r;
    // sangrado del color del papel alrededor: los mipmaps no llevan transparencia al borde
    if (!t.serrilha) { g.fillStyle = t.cor || '#fbfbf8'; g.fillRect(x - 6, y - 6, w + 12, h + 12); }
    g.save();
    g.beginPath();
    if (t.serrilha) {
      const dente = 16;
      g.moveTo(x, y + dente);
      for (let k = 0; k <= w; k += dente) g.lineTo(x + k, (k / dente) % 2 ? y : y + dente);
      g.lineTo(x + w, y + h - dente);
      for (let k = w; k >= 0; k -= dente) g.lineTo(x + k, (k / dente) % 2 ? y + h : y + h - dente);
      g.closePath();
    } else g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = t.cor || '#fbfbf8';
    g.fillRect(x, y, w, h);
    const m = Math.round(Math.min(w, h) * 0.08);
    const ix = x + m, iy = y + m, iw = w - 2 * m, ih = h - 2 * m;

    switch (t.id) {
      case 'nota':
        barra(ix, iy, iw * 0.42, 22, '#6b7080');
        linhas(ix, iy + 40, iw * 0.4, 3, 20, 7);
        caixa(ix + iw * 0.62, iy, iw * 0.38, 70);
        tabela(ix, iy + 130, iw, ih * 0.42, 3, 6);
        linhas(ix, iy + 150 + ih * 0.42, iw, 4, 22, 8);
        codigoBarras(ix, y + h - m - 90, iw, 80);
        break;
      case 'nota-b':
        g.fillStyle = '#d9dce3'; g.beginPath(); g.arc(ix + 34, iy + 34, 34, 0, 7); g.fill();
        barra(ix + 86, iy + 12, iw * 0.4, 16, '#6b7080');
        linhas(ix + 86, iy + 40, iw * 0.3, 2, 18, 7);
        fio(ix, iy + 100, ix + iw, iy + 100);
        tabela(ix, iy + 124, iw, ih * 0.5, 4, 8);
        caixa(ix + iw * 0.55, iy + 150 + ih * 0.5, iw * 0.45, 64);
        barra(ix + iw * 0.6, iy + 176 + ih * 0.5, iw * 0.3, 12, '#6b7080');
        linhas(ix, y + h - m - 60, iw * 0.6, 3, 20, 7);
        break;
      case 'extrato':
        barra(ix, iy, iw * 0.55, 20, '#6b7080');
        fio(ix, iy + 46, ix + iw, iy + 46, '#9aa0ab', 3);
        for (let i = 0; i < 17; i++) {
          const ly = iy + 70 + i * 34;
          barra(ix, ly, iw * (0.2 + rnd() * 0.3), 8);
          barra(ix + iw * 0.78, ly, iw * (0.1 + rnd() * 0.12), 8, i % 4 === 0 ? '#7a8090' : undefined);
          if (i % 3 === 2) fio(ix, ly + 20, ix + iw, ly + 20, '#e1e3e8', 1.5);
        }
        break;
      case 'recibo':
      case 'cupom':
        barra(ix + iw * 0.2, iy + 20, iw * 0.6, 14, '#7a8090');
        linhas(ix + iw * 0.15, iy + 48, iw * 0.7, 2, 18, 6);
        for (let i = 0; i < (t.id === 'cupom' ? 16 : 13); i++) {
          const ly = iy + 110 + i * 28;
          barra(ix, ly, iw * (0.25 + rnd() * 0.3), 7);
          barra(ix + iw * 0.72, ly, iw * 0.24, 7);
        }
        g.setLineDash([6, 6]); fio(ix, y + h - m - 150, ix + iw, y + h - m - 150, '#a9aeb8'); g.setLineDash([]);
        barra(ix, y + h - m - 128, iw * 0.35, 12, '#6b7080');
        barra(ix + iw * 0.62, y + h - m - 128, iw * 0.38, 12, '#6b7080');
        if (t.id === 'cupom') codigoBarras(ix + iw * 0.1, y + h - m - 90, iw * 0.8, 60);
        else linhas(ix + iw * 0.2, y + h - m - 80, iw * 0.6, 2, 18, 6);
        break;
      case 'pix':
        barra(ix, iy, iw * 0.5, 18, '#6b7080');
        linhas(ix, iy + 36, iw * 0.7, 2, 20, 7);
        quadradinhos(ix + iw * 0.18, iy + 110, 25, iw * 0.64);
        linhas(ix, iy + 150 + iw * 0.64, iw, 6, 24, 8);
        break;
      case 'postit':
        g.globalAlpha = 0.55;
        linhas(ix, iy + 30, iw * 0.85, 7, 52, 10);
        g.globalAlpha = 1;
        break;
      case 'boleto':
      case 'boleto-b':
      case 'boleto-c':
        barra(ix, iy, iw * 0.18, 18, '#6b7080');
        fio(ix + iw * 0.22, iy - 6, ix + iw * 0.22, iy + 26);
        barra(ix + iw * 0.26, iy, iw * 0.6, 14);
        tabela(ix, iy + 40, iw, ih * 0.42, 5, 3);
        codigoBarras(ix, y + h - m - 72, iw * 0.78, 64);
        break;
      case 'nota-c':
        barra(ix, iy, iw * 0.3, 18, '#6b7080');
        caixa(ix, iy + 40, iw, ih * 0.18);
        linhas(ix + 14, iy + 58, iw * 0.6, 3, 20, 7);
        tabela(ix, iy + 70 + ih * 0.18, iw, ih * 0.38, 2, 5);
        codigoBarras(ix, y + h - m - 70, iw, 62);
        break;
      case 'recibo-b':
        barra(ix, iy, iw * 0.4, 18, '#6b7080');
        linhas(ix, iy + 40, iw, 6, 26, 8);
        fio(ix + iw * 0.5, y + h - m - 40, ix + iw, y + h - m - 40, '#8b919d', 2);
        break;
      case 'cupom-b':
        barra(ix, iy, iw * 0.3, 16, '#6b7080');
        linhas(ix, iy + 34, iw * 0.5, 3, 20, 7);
        codigoBarras(ix + iw * 0.55, iy + 10, iw * 0.45, ih - 20);
        break;
    }
    // borde un poco más oscuro: el papel tiene grosor
    g.strokeStyle = 'rgba(120,128,140,0.18)';
    g.lineWidth = 3;
    g.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    g.restore();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.flipY = true;
  return { textura: tex, canvas: cv };
}

/** rectángulo del tipo en UV (offset + escala), ya con el flipY de three */
export function uvDoTipo(t) {
  const [x, y, w, h] = t.r;
  return [x / TAM, 1 - (y + h) / TAM, w / TAM, h / TAM];
}

/** textura de fibra del papel; usa la imagen generada si existe; si no, ruido en canvas */
export function criarFibra(url) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  const img = g.createImageData(256, 256);
  const rnd = semente(3);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 200 + rnd() * 55;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (url) {
    new THREE.TextureLoader().load(url, t => {
      tex.image = t.image;
      tex.needsUpdate = true;
    });
  }
  return tex;
}
