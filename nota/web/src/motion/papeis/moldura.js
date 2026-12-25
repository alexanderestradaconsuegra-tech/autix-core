// Dónde aterriza cada papel: pilas alrededor del contorno de un celular (coordenadas locales, en unidades de la escena).
// x hacia la derecha, y hacia arriba, z sale del piso. El celular queda en el hueco del centro.

export const MOLDURA = { W: 3.44, H: 5.7, anel: 0.76, folga: 0.05, espessuraFolha: 0.011 };

/**
 * Lista las pilas en el orden en que se van llenando, dando la vuelta:
 * base de izquierda a derecha, lateral derecha subiendo, arriba de regreso, lateral izquierda bajando.
 */
export function montarPilhas() {
  const { W, H, anel, folga } = MOLDURA;
  const meioH = H - 2 * anel;
  const pilhas = [];
  const add = (x, y, w, h) => pilhas.push({ x, y, w: w - folga, h: h - folga });

  const base = 5, topo = 4, dir = 4, esq = 5;
  for (let k = 0; k < base; k++) add(-W / 2 + (W / base) * (k + 0.5), -H / 2 + anel / 2, W / base, anel);
  for (let k = 0; k < dir; k++) add(W / 2 - anel / 2, -meioH / 2 + (meioH / dir) * (k + 0.5), anel, meioH / dir);
  for (let k = topo - 1; k >= 0; k--) add(-W / 2 + (W / topo) * (k + 0.5), H / 2 - anel / 2, W / topo, anel);
  for (let k = esq - 1; k >= 0; k--) add(-W / 2 + anel / 2, -meioH / 2 + (meioH / esq) * (k + 0.5), anel, meioH / esq);
  return pilhas;
}

/** tamaño del celular en el hueco del centro */
export function medidasCelular() {
  const { W, H, anel } = MOLDURA;
  const w = W - 2 * anel - 0.12;
  const h = H - 2 * anel - 0.14;
  return { w, h, raio: 0.3, altura: 0.17 };
}
