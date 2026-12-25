// Pantalla de la app dibujada en canvas: se vuelve una textura nítida en el plano de la pantalla del celular.
// desenhar(r) recibe el progreso de la revelación (0..1): el número cuenta, las barras suben y los movimientos entran.
import * as THREE from 'three';

export const TELA = { largura: 860, altura: 1960 };

const LANCAMENTOS = [
  ['Factura · Estudio Lumen', '$480.000'],
  ['Boleta · Venta', '$45.900'],
  ['Compra de insumos', '-$48.900'],
];
const BARRAS = [0.46, 0.72, 0.38, 0.55, 0.68, 0.96];
const TOTAL = 3420000;

const moeda = new Intl.NumberFormat('es-CL');
const clamp01 = v => Math.min(1, Math.max(0, v));
const saida = v => 1 - Math.pow(1 - clamp01(v), 3);

function retArredondado(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

export function criarTela() {
  const cv = document.createElement('canvas');
  cv.width = TELA.largura;
  cv.height = TELA.altura;
  const g = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const F = '"Host Grotesk Variable", system-ui, sans-serif';
  let ultimo = -1;

  function desenhar(r) {
    r = Math.round(clamp01(r) * 400) / 400;
    if (r === ultimo) return;
    ultimo = r;
    const W = TELA.largura, H = TELA.altura;
    g.clearRect(0, 0, W, H);

    // vidrio de la pantalla
    retArredondado(g, 0, 0, W, H, 110);
    const fundo = g.createLinearGradient(0, 0, 0, H);
    fundo.addColorStop(0, '#ffffff');
    fundo.addColorStop(1, '#f4fafc');
    g.fillStyle = fundo;
    g.fill();

    // isla de la cámara
    retArredondado(g, W / 2 - 120, 44, 240, 58, 29);
    g.fillStyle = '#e4e7ee';
    g.fill();

    const mx = 84;
    const aparece = v => { g.globalAlpha = clamp01(v); };

    aparece(r * 4);
    g.fillStyle = '#0c1e27';
    g.font = `600 58px ${F}`;
    g.fillText('Caja de octubre', mx, 270);

    const conta = saida((r - 0.02) / 0.5);
    g.fillStyle = '#123845';
    g.font = `800 112px ${F}`;
    g.letterSpacing = '-3px';
    g.fillText(`$${moeda.format(Math.round(TOTAL * conta))}`, mx - 4, 400);
    g.letterSpacing = '0px';

    // tarjeta de la gráfica
    aparece((r - 0.08) * 5);
    retArredondado(g, 56, 470, W - 112, 560, 44);
    g.fillStyle = '#e3f0f4';
    g.fill();
    g.fillStyle = '#c5dbe2';
    for (let i = 0; i < 4; i++) g.fillRect(96, 560 + i * 110, W - 192, 2);
    const base = 950, alt = 380, larg = 72, passo = (W - 192 - larg) / 5;
    BARRAS.forEach((h, i) => {
      const k = saida((r - 0.12 - i * 0.06) / 0.34);
      if (k <= 0) return;
      const bh = h * alt * k;
      const x = 96 + i * passo;
      const gr = g.createLinearGradient(0, base - bh, 0, base);
      gr.addColorStop(0, i % 2 ? '#3dd8f0' : '#1f6377');
      gr.addColorStop(1, i % 2 ? '#17a9c4' : '#123845');
      g.fillStyle = gr;
      g.globalAlpha = clamp01((r - 0.1) * 5);
      retArredondado(g, x, base - bh, larg, bh, [14, 14, 4, 4]);
      g.fill();
    });

    // movimientos
    LANCAMENTOS.forEach(([rotulo, valor], i) => {
      const k = saida((r - 0.42 - i * 0.12) / 0.3);
      const y = 1160 + i * 170;
      g.globalAlpha = k;
      g.save();
      g.translate((1 - k) * 60, 0);
      g.fillStyle = '#e1e5ee';
      g.fillRect(mx, y - 92, W - 2 * mx, 2);
      g.fillStyle = '#2c4551';
      g.font = `500 34px ${F}`;
      g.fillText(rotulo, mx, y);
      g.fillStyle = '#0c1e27';
      g.font = `700 36px ${F}`;
      g.textAlign = 'right';
      g.fillText(valor, W - mx, y);
      g.textAlign = 'left';
      g.restore();
    });

    // barra de inicio
    g.globalAlpha = 1;
    retArredondado(g, W / 2 - 130, H - 54, 260, 12, 6);
    g.fillStyle = '#d6dae4';
    g.fill();

    tex.needsUpdate = true;
  }

  return { textura: tex, desenhar };
}
