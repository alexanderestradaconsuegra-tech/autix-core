// La pieza principal: cientos de papeles girando en el azul que, con el scroll, vuelan y se apilan
// alrededor de un celular; la pantalla de la app se enciende en el centro.
// definirProgresso(p) recibe el progreso del pin (0..1). Cada papel sigue su propio objetivo con un resorte,
// así que el vuelo tiene retraso y peso distintos en cada papel, en los dos sentidos del scroll.
import * as THREE from 'three';
import { TIPOS, criarAtlas, uvDoTipo, criarFibra } from './atlas.js';
import { criarMaterialPapel, criarDepthPapel } from './material.js';
import { criarTela } from './tela.js';
import { MOLDURA, montarPilhas, medidasCelular } from './moldura.js';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const suave = t => t * t * (3 - 2 * t);
const maisSuave = t => t * t * t * (t * (t * 6 - 15) + 10);
const faixa = (p, a, b) => clamp01((p - a) / (b - a));

function semente(s) {
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** encuadre según el formato de pantalla: dónde quedan la nube, el celular y la cámara */
function enquadrar(largura, altura) {
  const aspecto = largura / altura;
  if (aspecto < 0.9) {
    return {
      fov: 36,
      camHero: new THREE.Vector3(0, 0, 16), olharHero: new THREE.Vector3(0, 0, 0),
      camOrdem: new THREE.Vector3(0, -1.2, 15.4), olharOrdem: new THREE.Vector3(0, -0.6, 0),
      nuvem: new THREE.Vector3(0.2, -1.7, 0), escalaNuvem: 0.78,
      celular: new THREE.Vector3(0, -1.75, 0), escalaCelular: 1.0,
      giroCelular: new THREE.Euler(-0.72, 0.0, -0.1),
    };
  }
  const meiaLargura = Math.tan(THREE.MathUtils.degToRad(15)) * 16 * aspecto;
  return {
    fov: 30,
    camHero: new THREE.Vector3(0, 0, 16), olharHero: new THREE.Vector3(0, 0, 0),
    camOrdem: new THREE.Vector3(0.2, -0.7, 15.6), olharOrdem: new THREE.Vector3(0.2, -0.25, 0),
    nuvem: new THREE.Vector3(meiaLargura * 0.38, 0.35, 0), escalaNuvem: 1.42,
    celular: new THREE.Vector3(meiaLargura * 0.36, 0.05, 0), escalaCelular: 1.32,
    giroCelular: new THREE.Euler(-0.78, 0.12, -0.2),
  };
}

export function criarCena(canvas, { mobile, reduzido, fibraUrl }) {
  const N = mobile ? 210 : 460;
  const VOANTES = mobile ? 24 : 54;
  const rnd = semente(11);

  // ---------- renderer, cámara, luz ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.75 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const cena = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 80);

  const ceu = new THREE.HemisphereLight(0xffffff, 0x9cc4d0, 2.1);
  cena.add(ceu);
  const sol = new THREE.DirectionalLight(0xffffff, 2.5);
  sol.castShadow = true;
  sol.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  sol.shadow.bias = -0.0006;
  sol.shadow.normalBias = 0.02;
  sol.shadow.radius = 4;
  cena.add(sol, sol.target);
  const contraluz = new THREE.DirectionalLight(0xd6f6fc, 0.55);
  cena.add(contraluz, contraluz.target);

  // ---------- papeles ----------
  const atlas = criarAtlas();
  const fibra = criarFibra(fibraUrl);
  const geo = new THREE.PlaneGeometry(1, 1, 2, 12);
  const aUv = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
  const aCurva = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
  aCurva.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aUv', aUv);
  geo.setAttribute('aCurva', aCurva);
  const papeis = new THREE.InstancedMesh(geo, criarMaterialPapel(atlas.textura, fibra), N);
  papeis.customDepthMaterial = criarDepthPapel(atlas.textura);
  papeis.castShadow = true;
  papeis.receiveShadow = !mobile;
  papeis.frustumCulled = false;
  papeis.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cena.add(papeis);

  // ---------- celular, pilas y piso ----------
  const celular = new THREE.Group();
  cena.add(celular);
  const pilhas = montarPilhas();
  const NP = pilhas.length;
  const nEmpilhados = N - VOANTES;
  const esp = 0.25 / (nEmpilhados / NP);

  // piso invisible que solo recibe sombra
  const chao = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ color: 0x020c12, opacity: 0.2 }));
  chao.receiveShadow = true;
  chao.position.z = -0.002;
  celular.add(chao);

  // sombra de contacto suave bajo el conjunto (canvas con desenfoque)
  const contato = new THREE.Mesh(
    new THREE.PlaneGeometry(MOLDURA.W + 2.2, MOLDURA.H + 2.2),
    new THREE.MeshBasicMaterial({ map: sombraContato(), transparent: true, depthWrite: false, opacity: 0, color: 0x020c12 })
  );
  contato.position.z = 0.001;
  celular.add(contato);

  // cuerpo de las pilas: una caja por pila que crece a medida que los papeles aterrizan; los lados tienen las rayas de las hojas
  const matPilha = new THREE.MeshStandardMaterial({ color: 0xf1f2f5, roughness: 0.9 });
  matPilha.onBeforeCompile = sh => {
    sh.uniforms.uEsp = { value: esp };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAltura;\nvarying float vLado;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float sz = length(instanceMatrix[2].xyz);
        vAltura = (position.z + 0.5) * sz;
        vLado = 1.0 - abs(normal.z);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uEsp;\nvarying float vAltura;\nvarying float vLado;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float folha = fract(vAltura / uEsp);
        float risco = smoothstep(0.0, 0.25, folha) * smoothstep(1.0, 0.75, folha);
        diffuseColor.rgb *= mix(1.0, mix(0.82, 1.0, risco), vLado);`);
  };
  const corposPilha = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), matPilha, NP);
  corposPilha.castShadow = true;
  corposPilha.receiveShadow = !mobile;
  corposPilha.frustumCulled = false;
  celular.add(corposPilha);

  // el celular en sí
  const med = medidasCelular();
  const forma = new THREE.Shape();
  forma.roundRect?.(-med.w / 2, -med.h / 2, med.w, med.h, med.raio);
  if (!forma.curves.length) {
    const { w, h, raio: r } = med, x = -w / 2, y = -h / 2;
    forma.moveTo(x + r, y); forma.lineTo(x + w - r, y); forma.quadraticCurveTo(x + w, y, x + w, y + r);
    forma.lineTo(x + w, y + h - r); forma.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    forma.lineTo(x + r, y + h); forma.quadraticCurveTo(x, y + h, x, y + h - r);
    forma.lineTo(x, y + r); forma.quadraticCurveTo(x, y, x + r, y);
  }
  const corpo = new THREE.Mesh(
    new THREE.ExtrudeGeometry(forma, { depth: med.altura, bevelEnabled: true, bevelSize: 0.035, bevelThickness: 0.035, bevelSegments: 5, curveSegments: 16 }),
    new THREE.MeshStandardMaterial({ color: 0xf6f7fa, roughness: 0.42 })
  );
  corpo.castShadow = true;
  corpo.receiveShadow = true;
  const suporte = new THREE.Group();
  suporte.add(corpo);
  celular.add(suporte);

  const tela = criarTela();
  const planoTela = new THREE.Mesh(
    new THREE.PlaneGeometry(med.w - 0.13, med.h - 0.13),
    new THREE.MeshBasicMaterial({ map: tela.textura, transparent: true, toneMapped: false, opacity: 0 })
  );
  planoTela.position.z = med.altura + 0.036;
  suporte.add(planoTela);

  // ---------- datos por papel ----------
  const tipo = new Uint8Array(N);
  const natW = new Float32Array(N), natH = new Float32Array(N);
  const raio = new Float32Array(N), ang0 = new Float32Array(N), vel = new Float32Array(N), alt = new Float32Array(N);
  const bobA = new Float32Array(N), bobF = new Float32Array(N), fase = new Float32Array(N);
  const eixo = [], q0 = [], giro = new Float32Array(N);
  const curva0 = new Float32Array(N), curvaF = new Float32Array(N), torcao = new Float32Array(N);
  const pilhaDe = new Int16Array(N).fill(-1), camada = new Int16Array(N);
  const inicio = new Float32Array(N), mola = new Float32Array(N), arco = new Float32Array(N);
  const localPos = [], localRot = new Float32Array(N), localEsc = [];
  const alvoPos = [], alvoQ = [], alvoEsc = [];
  const estado = new Float32Array(N), velEstado = new Float32Array(N);

  // cuántas hojas recibe cada pila (pilas con alturas distintas, como en el concepto)
  const pesos = pilhas.map(() => 0.7 + rnd() * 0.65);
  const somaPesos = pesos.reduce((a, b) => a + b, 0);
  const contagem = pesos.map(w => Math.floor((w / somaPesos) * nEmpilhados));
  let falta = nEmpilhados - contagem.reduce((a, b) => a + b, 0);
  for (let k = 0; falta > 0; k = (k + 1) % NP, falta--) contagem[k]++;

  const tiposPilha = TIPOS.map((t, k) => k).filter(k => !TIPOS[k].id.startsWith('cupom'));
  let i = 0;
  pilhas.forEach((pl, j) => {
    const aspectoCelula = pl.w / pl.h;
    for (let c = 0; c < contagem[j]; c++, i++) {
      const k = tiposPilha[(rnd() * tiposPilha.length) | 0];
      tipo[i] = k;
      pilhaDe[i] = j;
      camada[i] = c;
      const deitar = TIPOS[k].aspecto > 1 !== aspectoCelula > 1;
      localRot[i] = (deitar ? Math.PI / 2 : 0) + (rnd() < 0.5 ? Math.PI : 0) + (rnd() - 0.5) * 0.07;
      localPos.push(new THREE.Vector3(pl.x + (rnd() - 0.5) * 0.03, pl.y + (rnd() - 0.5) * 0.03, (c + 1) * esp + 0.003));
      const w = deitar ? pl.h : pl.w, h = deitar ? pl.w : pl.h;
      localEsc.push(new THREE.Vector3(w * 0.98, h * 0.98, Math.max(w, h)));
      const ordemPilha = j / NP, ordemCamada = c / contagem[j];
      inicio[i] = 0.1 + 0.4 * (0.4 * ordemPilha + 0.6 * ordemCamada) + rnd() * 0.05;
    }
  });
  for (; i < N; i++) tipo[i] = (rnd() * TIPOS.length) | 0;

  for (let n = 0; n < N; n++) {
    const t = TIPOS[tipo[n]];
    const voa = pilhaDe[n] < 0;
    const base = (t.aspecto < 1 ? 1.0 : 0.62) * (mobile ? 0.9 : 1.25) * (voa ? 1.0 + rnd() * 0.5 : 0.75 + rnd() * 0.45);
    natH[n] = base;
    natW[n] = base * t.aspecto;
    const uv = uvDoTipo(t);
    aUv.setXYZW(n, uv[0], uv[1], uv[2], uv[3]);

    raio[n] = voa ? 3.2 + rnd() * 2.6 : 0.5 + Math.sqrt(rnd()) * 2.9;
    ang0[n] = rnd() * Math.PI * 2;
    vel[n] = 0.05 + rnd() * 0.11;
    alt[n] = (rnd() - 0.5) * (voa ? 6.5 : 3.6 * (1 - raio[n] / 6));
    bobA[n] = 0.06 + rnd() * 0.12;
    bobF[n] = 0.35 + rnd() * 0.6;
    fase[n] = rnd() * 6.283;
    eixo.push(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize());
    q0.push(new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 2.4, (rnd() - 0.5) * 2.4, rnd() * 6.283)));
    giro[n] = (0.12 + rnd() * 0.35) * (rnd() < 0.5 ? -1 : 1);
    curva0[n] = (rnd() - 0.35) * 1.5;
    curvaF[n] = 0.4 + rnd() * 0.8;
    torcao[n] = (rnd() - 0.5) * 0.7;
    mola[n] = 55 + rnd() * 75;
    arco[n] = 1.0 + rnd() * 2.2;
    alvoPos.push(new THREE.Vector3()); alvoQ.push(new THREE.Quaternion()); alvoEsc.push(new THREE.Vector3());
  }
  aUv.needsUpdate = true;

  // ---------- encuadre ----------
  let quadro = enquadrar(1, 1);
  const normalCelular = new THREE.Vector3();
  const giroNuvem = new THREE.Euler(0.28, 0, -0.32);
  const matNuvem = new THREE.Matrix4();
  const qNuvem = new THREE.Quaternion();
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3();
  const qZ = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);

  function redimensionar() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    quadro = enquadrar(w, h);
    camera.aspect = w / h;
    camera.fov = quadro.fov;
    camera.updateProjectionMatrix();

    celular.position.copy(quadro.celular);
    celular.rotation.copy(quadro.giroCelular);
    celular.scale.setScalar(quadro.escalaCelular);
    celular.updateMatrixWorld(true);
    normalCelular.set(0, 0, 1).applyQuaternion(celular.quaternion);

    for (let n = 0; n < N; n++) {
      if (pilhaDe[n] < 0) continue;
      qZ.setFromAxisAngle(Z, localRot[n]);
      tmpM.compose(localPos[n], qZ, localEsc[n]).premultiply(celular.matrixWorld);
      tmpM.decompose(alvoPos[n], alvoQ[n], alvoEsc[n]);
    }

    // luz siempre en la misma posición respecto al celular: desde arriba, a la izquierda, un poco al frente
    const s = quadro.escalaCelular;
    sol.position.copy(quadro.celular).add(tmpV.set(-6 * s, 7 * s, 9 * s));
    sol.target.position.copy(quadro.celular);
    const cam = sol.shadow.camera;
    cam.left = cam.bottom = -5.2 * s; cam.right = cam.top = 5.2 * s;
    cam.near = 1; cam.far = 30 * s;
    cam.updateProjectionMatrix();
    contraluz.position.copy(quadro.celular).add(tmpV.set(6, -2, 8));
    contraluz.target.position.copy(quadro.celular);
  }

  // ---------- cuadro a cuadro ----------
  let progresso = 0, alvoProgresso = 0;
  const ponteiro = { x: 0, y: 0, ax: 0, ay: 0 };
  const C = new THREE.Vector3(), Cq = new THREE.Quaternion(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
  const centroNuvem = new THREE.Vector3();
  const qPonteiro = new THREE.Quaternion(), ePonteiro = new THREE.Euler();
  let tempo = 0, anterior = performance.now();

  // Zonas de texto que ningún papel en el aire puede cubrir (en coordenadas de pantalla, -1..1).
  // Compresión suave: lejos de la zona nada cambia; al acercarse, el papel desacelera y nunca entra.
  const ZONAS = mobile
    ? [{ eixo: 'y', lado: -1, limite: 0.05 }, { eixo: 'y', lado: 1, limite: -0.86 }] // texto arriba y la línea del pie
    : [
        // columna del título y del subtítulo: solo a la altura del texto, con borde redondeado e irregular
        { eixo: 'coluna', limite: -0.06, centroY: -0.04, meiaAlt: 0.52, curva: 0.2, faixa: 0.26 },
        { eixo: 'y', lado: -1, limite: 0.72 }, // nav
        { eixo: 'y', lado: 1, limite: -0.78, deX: 0.5 }, // "Desliza para ordenar" en la esquina de abajo
      ];
  const ndc = new THREE.Vector3(), comp = (v, lim, faixaC) => (v >= lim + faixaC ? v : lim + faixaC * Math.exp((v - lim - faixaC) / faixaC));
  // en el orden, los papeles que quedan en el aire tampoco pasan sobre el celular (elipse alrededor del marco, en la pantalla)
  const centroTela = new THREE.Vector3();
  let raioTelaX = 0.4, raioTelaY = 0.8, pesoCelular = 0;
  function medirCelular(k) {
    pesoCelular = k;
    if (k <= 0) return;
    centroTela.copy(quadro.celular).project(camera);
    const s = quadro.escalaCelular;
    tmpV.copy(quadro.celular).add(ndc.set(MOLDURA.W * 0.5 * s, 0, 0)).project(camera);
    raioTelaX = Math.abs(tmpV.x - centroTela.x) * 1.15;
    raioTelaY = raioTelaX * camera.aspect * (MOLDURA.H / MOLDURA.W) * 0.72;
  }
  // irregularidad del borde: cada papel tiene su propio límite (±0.08)
  const recuo = Float32Array.from({ length: N }, () => (rnd() - 0.5) * 0.16);
  function protegerTexto(P, S, peso, voa = false, n = 0) {
    if (peso <= 0) return;
    ndc.copy(P).project(camera);
    if (ndc.z > 1) return;
    const dist = Math.max(0.5, P.distanceTo(camera.position));
    const meioMundo = 0.5 * Math.max(S.x, S.y) * 0.8;
    const meiaAlt = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * dist;
    const mx = meioMundo / (meiaAlt * camera.aspect), my = meioMundo / meiaAlt;
    let x = ndc.x, y = ndc.y;
    if (voa && pesoCelular > 0) {
      const dx = (x - centroTela.x) / (raioTelaX + mx), dy = (y - centroTela.y) / (raioTelaY + my);
      const d = Math.hypot(dx, dy) || 1e-3;
      const nd = comp(d, 1, 0.25);
      x += (centroTela.x + (dx / d) * nd * (raioTelaX + mx) - x) * pesoCelular;
      y += (centroTela.y + (dy / d) * nd * (raioTelaY + my) - y) * pesoCelular;
    }
    for (const z of ZONAS) {
      if (z.eixo === 'coluna') {
        // peso vertical: fuera de la altura del texto (arriba del título, abajo del subtítulo) el papel puede avanzar hacia la izquierda
        const t = (y - z.centroY) / z.meiaAlt;
        const w = 1 - suave(faixa(Math.abs(y - z.centroY) - my, z.meiaAlt, z.meiaAlt + 0.2));
        if (w <= 0) continue;
        const lim = z.limite + z.curva * Math.min(1, t * t) + recuo[n] + mx;
        const empurra = (comp(x, lim, z.faixa) - x) * w;
        x += empurra;
        // el que fue empujado desde más lejos queda más chico: parece estar atrás, más lejos
        S.multiplyScalar(1 - 0.45 * suave(faixa(empurra, 0, 0.5)) * peso);
      }
      else if (z.lado < 0) y = -comp(-y, -(z.limite - my), 0.14);
      else {
        const w = z.deX === undefined ? 1 : suave(faixa(x, z.deX - 0.1, z.deX + 0.05));
        y += (comp(y, z.limite + my, 0.12) - y) * w;
      }
    }
    if (voa && pesoCelular > 0) {
      // si las zonas de texto empujaron el papel de vuelta sobre el celular, se aleja (se encoge) en lugar de cubrir la pantalla
      const d = Math.hypot((x - centroTela.x) / (raioTelaX + mx), (y - centroTela.y) / (raioTelaY + my));
      S.multiplyScalar(1 - pesoCelular * (1 - suave(faixa(d, 0.55, 1))) * 0.92);
    }
    ndc.x += (x - ndc.x) * peso;
    ndc.y += (y - ndc.y) * peso;
    P.copy(ndc.unproject(camera));
  }

  function quadroA(agora) {
    let dt = Math.min(0.05, (agora - anterior) / 1000);
    anterior = agora;
    if (!reduzido) tempo += dt;
    progresso = alvoProgresso;
    const p = progresso;

    // la cámara hace un leve dolly del caos al orden
    const kc = maisSuave(faixa(p, 0.05, 0.8));
    camera.position.lerpVectors(quadro.camHero, quadro.camOrdem, kc);
    tmpV.lerpVectors(quadro.olharHero, quadro.olharOrdem, kc);
    ponteiro.ax += (ponteiro.x - ponteiro.ax) * Math.min(1, dt * 3);
    ponteiro.ay += (ponteiro.y - ponteiro.ay) * Math.min(1, dt * 3);
    camera.position.x += ponteiro.ax * 0.35;
    camera.position.y += ponteiro.ay * 0.22;
    camera.lookAt(tmpV);
    camera.updateMatrixWorld();
    medirCelular(suave(faixa(progresso, 0.3, 0.75)));

    // nube: gira despacio alrededor de un eje inclinado y sigue el puntero
    ePonteiro.set(giroNuvem.x - ponteiro.ay * 0.25, ponteiro.ax * 0.4, giroNuvem.z);
    qNuvem.setFromEuler(ePonteiro);
    centroNuvem.lerpVectors(quadro.nuvem, quadro.celular, suave(faixa(p, 0.2, 0.9)) * 0.6);
    const esN = quadro.escalaNuvem * (1 + 0.15 * suave(faixa(p, 0.3, 0.9)));
    matNuvem.compose(centroNuvem, qNuvem, tmpS.setScalar(esN));

    const curvas = aCurva.array;
    for (let n = 0; n < N; n++) {
      const voa = pilhaDe[n] < 0;
      // posición en el caos
      const a = ang0[n] + vel[n] * tempo * (voa ? 0.6 : 1);
      const r = raio[n];
      C.set(Math.cos(a) * r, alt[n] + Math.sin(tempo * bobF[n] + fase[n]) * bobA[n], Math.sin(a) * r * 0.85).applyMatrix4(matNuvem);
      if (voa) {
        // en el orden, los que quedan en el aire salen de encima del celular (empujados fuera de una elipse a su alrededor)
        // y, en desktop, no quedan a la altura del texto de la izquierda
        const k = suave(faixa(p, 0.2, 0.8));
        const s = quadro.escalaCelular;
        const dx = (C.x - quadro.celular.x) / (2.9 * s), dy = (C.y - quadro.celular.y) / (2.6 * s);
        const d = Math.hypot(dx, dy) || 1;
        const f = Math.max(1, 1.5 / d);
        C.x = quadro.celular.x + dx * f * 2.9 * s * k + (C.x - quadro.celular.x) * (1 - k);
        C.y = quadro.celular.y + dy * f * 2.6 * s * k + (C.y - quadro.celular.y) * (1 - k);
        C.z -= 4 * k;
        if (!mobile && C.x < quadro.celular.x - 3.2 * s) {
          const alvoY = Math.sign(C.y || 1) * Math.max(Math.abs(C.y), 3.4);
          C.y += (alvoY - C.y) * k;
        }
      }
      tmpQ.setFromAxisAngle(eixo[n], giro[n] * tempo + fase[n]);
      Cq.copy(q0[n]).multiply(tmpQ).premultiply(qNuvem);
      const ondula = Math.sin(tempo * curvaF[n] + fase[n]);
      let curva = curva0[n] * (0.65 + 0.35 * ondula), tor = torcao[n] * ondula, voo = 0;

      if (voa) {
        P.copy(C); Q.copy(Cq); S.set(natW[n], natH[n], Math.max(natW[n], natH[n]));
      } else {
        // resorte críticamente amortiguado hasta el objetivo del scroll: retraso natural, sin pasarse
        const g = clamp01((p - inicio[n]) / 0.2);
        if (reduzido) { estado[n] = g; velEstado[n] = 0; }
        else {
          const k = mola[n];
          velEstado[n] += (k * (g - estado[n]) - 2 * Math.sqrt(k) * velEstado[n]) * dt;
          estado[n] += velEstado[n] * dt;
        }
        const e = clamp01(estado[n]);
        if (e <= 0.0005) {
          P.copy(C); Q.copy(Cq); S.set(natW[n], natH[n], Math.max(natW[n], natH[n]));
        } else if (e >= 0.9995) {
          P.copy(alvoPos[n]); Q.copy(alvoQ[n]); S.copy(alvoEsc[n]);
          curva = 0; tor = 0;
        } else {
          const ep = maisSuave(e);
          const er = 1 - Math.pow(1 - e, 2.6);
          P.lerpVectors(C, alvoPos[n], ep).addScaledVector(normalCelular, Math.sin(Math.PI * e) * arco[n] * quadro.escalaCelular * 0.5);
          Q.slerpQuaternions(Cq, alvoQ[n], er);
          S.set(natW[n], natH[n], Math.max(natW[n], natH[n])).lerp(alvoEsc[n], ep);
          // la hoja se aplana al aterrizar, pero conserva un respiro de aire al final
          const resto = 1 - er;
          curva = curva * resto + 0.25 * Math.sin(Math.PI * e) * Math.sign(curva0[n] || 1) * resto;
          tor *= resto;
          voo = 0.035 * Math.sin(Math.PI * e) * Math.sin(tempo * 9 + fase[n]);
        }
      }
      protegerTexto(P, S, voa ? 1 : 1 - suave(faixa(estado[n], 0.8, 1)), voa, n);
      tmpM.compose(P, Q, S);
      papeis.setMatrixAt(n, tmpM);
      curvas[n * 3] = curva;
      curvas[n * 3 + 1] = tor;
      curvas[n * 3 + 2] = voo;
    }
    papeis.instanceMatrix.needsUpdate = true;
    aCurva.needsUpdate = true;

    // el cuerpo de las pilas crece con lo que ya aterrizó
    let pousados = 0;
    const porPilha = new Float32Array(NP);
    for (let n = 0; n < N; n++) {
      const j = pilhaDe[n];
      if (j < 0) continue;
      const v = clamp01((estado[n] - 0.97) / 0.03);
      porPilha[j] += v;
      pousados += v;
    }
    pilhas.forEach((pl, j) => {
      const hgt = porPilha[j] * esp;
      // la pila vacía desaparece del todo (escala cero); si no, aparece un cuadrado plano en el piso
      if (hgt < esp * 0.5) tmpS.set(0, 0, 0);
      else tmpS.set(pl.w * 0.95, pl.h * 0.95, hgt - esp * 0.5);
      tmpM.compose(tmpV.set(pl.x, pl.y, tmpS.z / 2), tmpQ.identity(), tmpS);
      corposPilha.setMatrixAt(j, tmpM);
    });
    corposPilha.instanceMatrix.needsUpdate = true;
    const fracao = pousados / nEmpilhados;

    contato.material.opacity = 0.42 * fracao;
    chao.material.opacity = 0.12 + 0.12 * fracao;

    // el celular sube del piso y la pantalla se enciende
    const sobe = maisSuave(faixa(p, 0.34, 0.6));
    suporte.scale.set(1, 1, Math.max(0.001, sobe));
    suporte.visible = sobe > 0.002;
        planoTela.material.opacity = maisSuave(faixa(p, 0.48, 0.62));
    tela.desenhar(faixa(p, 0.55, 0.9));

    renderer.render(cena, camera);
    return { tempo, progresso: p, fracao };
  }

  // ---------- ciclo ----------
  let rodando = false;
  const ouvintes = [];
  function laco(agora) {
    const info = quadroA(agora);
    for (const f of ouvintes) f(info);
  }

  redimensionar();
  tela.desenhar(0);

  return {
    atlas: atlas.canvas,
    tipos: TIPOS,
    definirProgresso(p) { alvoProgresso = p; },
    apontar(x, y) { ponteiro.x = x; ponteiro.y = y; },
    redimensionar,
    aoQuadro(f) { ouvintes.push(f); },
    iniciar() {
      if (rodando) return;
      rodando = true;
      anterior = performance.now();
      renderer.setAnimationLoop(laco);
    },
    parar() { rodando = false; renderer.setAnimationLoop(null); },
    desenharUmaVez() { laco(performance.now()); },
  };
}

/** sombra de contacto: el contorno de las pilas y el celular, desenfocados, en un canvas */
function sombraContato() {
  const { W, H } = MOLDURA;
  const escala = 120, margem = 1.1;
  const cv = document.createElement('canvas');
  cv.width = Math.round((W + 2 * margem) * escala);
  cv.height = Math.round((H + 2 * margem) * escala);
  const g = cv.getContext('2d');
  // la forma queda fuera del canvas y solo entra la sombra desenfocada (funciona en todo navegador)
  const fora = cv.width * 2;
  g.shadowColor = 'rgba(255,255,255,1)';
  g.shadowBlur = 0.32 * escala;
  g.shadowOffsetX = fora;
  g.fillStyle = '#fff';
  g.beginPath();
  g.roundRect(margem * escala - fora, margem * escala, W * escala, H * escala, 0.32 * escala);
  g.fill();
  const tex = new THREE.CanvasTexture(cv);
  return tex;
}
