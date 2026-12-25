// Material del papel: MeshStandardMaterial con tres ajustes en el shader.
// 1. Curvatura por instancia (aCurva: doblez a lo largo, torsión y ondulación de vuelo).
// 2. Recorte del atlas por instancia (aUv).
// 3. Reverso liso con el contenido transparentándose, fibra del papel y borde un poco más oscuro.
import * as THREE from 'three';

const CURVA_DECL = /* glsl */ `
attribute vec4 aUv;
attribute vec3 aCurva;
varying vec2 vPapelUv;
float papelZ(vec2 p) {
  return aCurva.x * p.y * p.y + aCurva.y * p.x * p.y + aCurva.z * sin(p.y * 7.0 + p.x * 2.0);
}
`;

const CURVA_NORMAL = /* glsl */ `
float dzdx = aCurva.y * position.y + aCurva.z * 2.0 * cos(position.y * 7.0 + position.x * 2.0);
float dzdy = 2.0 * aCurva.x * position.y + aCurva.y * position.x + aCurva.z * 7.0 * cos(position.y * 7.0 + position.x * 2.0);
vec3 objectNormal = normalize(vec3(-dzdx, -dzdy, 1.0));
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

const CURVA_POS = /* glsl */ `
vec3 transformed = vec3(position);
transformed.z += papelZ(position.xy);
`;

const UV = /* glsl */ `
#include <uv_vertex>
vPapelUv = uv;
#ifdef USE_MAP
  vMapUv = aUv.xy + uv * aUv.zw;
#endif
`;

export function criarMaterialPapel(atlas, fibra) {
  const mat = new THREE.MeshStandardMaterial({
    map: atlas,
    roughness: 0.86,
    metalness: 0,
    side: THREE.DoubleSide,
    alphaTest: 0.5,
  });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uFibra = { value: fibra };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${CURVA_DECL}`)
      .replace('#include <beginnormal_vertex>', CURVA_NORMAL)
      .replace('#include <begin_vertex>', CURVA_POS)
      .replace('#include <uv_vertex>', UV);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uFibra;\nvarying vec2 vPapelUv;`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
#ifdef USE_MAP
  vec4 papel = texture2D(map, vMapUv);
  if (!gl_FrontFacing) papel.rgb = mix(vec3(0.95, 0.952, 0.955), papel.rgb, 0.08);
  float fibra = clamp((texture2D(uFibra, vPapelUv * 2.3).r - 0.9) * 10.0, 0.0, 1.0);
  papel.rgb *= mix(0.95, 1.025, fibra);
  vec2 borda = min(vPapelUv, 1.0 - vPapelUv);
  papel.rgb *= mix(0.94, 1.0, smoothstep(0.0, 0.035, min(borda.x, borda.y)));
  diffuseColor *= papel;
#endif
`
      );
  };
  return mat;
}

/** material de profundidad para que la sombra siga la misma curvatura y el mismo recorte */
export function criarDepthPapel(atlas) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: atlas, alphaTest: 0.5 });
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${CURVA_DECL}`)
      .replace('#include <begin_vertex>', CURVA_POS)
      .replace('#include <uv_vertex>', UV);
  };
  return mat;
}
