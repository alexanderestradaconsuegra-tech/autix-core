# Estilo "glass cálido sobre foto"

Lenguaje visual de `glassy-dashboard`: paneles de vidrio esmerilado flotando sobre una fotografía a pantalla completa, con tinta marrón cálida, acentos verde/coral y mucho aire. Se siente "espacial": nada está pegado al borde, todo flota.

Fuente de verdad: `src/glassy-dashboard.tsx` (CSS dentro del componente). `tokens.css` es la misma paleta y las recetas, sin React.

## Principios
1. **La foto es el fondo, el vidrio es la interfaz.** El contenido nunca va directo sobre la foto: siempre sobre una capa de vidrio con tinta de alto contraste.
2. **Cálido, no frío.** Neutros marrones/beige (nunca grises azulados). La foto se virá a sepia suave para unificarla.
3. **Dos acentos con significado.** Teal = bien/avance/activo. Coral = atención/riesgo. Ocre = pendiente/programado. No se usan como decoración.
4. **Números grandes, etiquetas pequeñas.** Cifras con `tabular-nums` y tracking negativo; etiquetas de 9 a 11 px en peso 700+.
5. **Blanco/crema para lo seleccionado.** El elemento activo (dock, píldoras) es una píldora clara, no un color de marca.
6. **Movimiento con propósito.** Entrada escalonada, contadores, barras que crecen, línea que se dibuja; nada decorativo en bucle.

## Tokens (claro / oscuro)
| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--gd-ink` | `#25201e` | `#fff6e9` | texto principal |
| `--gd-muted` | `#423731` | `#e5d5c7` | texto secundario |
| `--gd-surface` | `#f6ece2` | `#3b302c` | superficies sólidas (tooltips, diálogos, fallback) |
| `--gd-primary` / `-ink` | `#261e1b` / `#fffaf5` | `#f3ddca` / `#231a16` | botón principal y periodo activo |
| `--gd-pick` / `-ink` | `#fff9f3` / `#241b17` | `#f9eee0` / `#241b17` | elemento seleccionado (dock) |
| `--gd-teal` | `#09644f` | `#75dac0` | positivo, activo, avance |
| `--gd-coral` | `#a43c27` | `#ff9177` | atención, riesgo, caída |
| `--gd-ochre` | `#996300` | `#f1be58` | programado, pendiente |
| `--gd-focus` | `#194b48` | `#f9bf9b` | anillo de foco (2 px, offset 3) |
| `--gd-card`, `--gd-inner`, `--gd-raised`, `--gd-frame`, `--gd-rail` | translúcidos | translúcidos | capas de vidrio, de la más tenue a la más sólida |
| `--gd-rim`, `--gd-edge-light`, `--gd-edge-shade`, `--gd-gloss` | blancos/marrones con alfa | | borde, luz superior, sombra inferior y brillo del vidrio |
| `--gd-panel-frost` | `12px` (0 a 36) | | desenfoque del escenario principal |

## Receta del vidrio
- **Borde:** 1 px `--gd-rim`.
- **Relleno:** gradiente diagonal `--gd-card-light` a transparente sobre `--gd-card`.
- **Volumen:** `inset 0 1px 1px --gd-edge-light` (luz arriba) + `inset 0 -1px 1px --gd-edge-shade` (sombra abajo) + sombra exterior suave `0 6px 18px`.
- **Desenfoque:** solo en el escenario grande y en las píldoras (`blur 12 a 15 px` + `saturate 1.24 a 1.35`). Los paneles internos NO desenfocan: son translúcidos sobre el escenario ya desenfocado (mucho más barato).
- **Radios:** escenario 34 px, panel 20 px, tarjeta interna 11 a 15 px, píldoras y botones 999 px.

## Tipografía
Manrope Variable, peso base 550. Títulos 760 a 850 con tracking `-.05em` a `-.077em`. Etiquetas 9 a 11 px. Siempre `font-variant-numeric: tabular-nums`.

## Layout
- Superficie centrada, `min(100% - 100px, 1380px)`.
- Barra superior flotante (píldora) con marca, buscador tipo "preguntar" y acciones.
- Escenario con scroll interno; navegación en dock flotante: **lateral** en escritorio, **inferior fija** en móvil (<760 px, 4 destinos máximo).
- Rejillas de 12 px de separación; en móvil todo a una columna y el dock pasa abajo.

## Movimiento (GSAP)
- Cambio de vista: salida 0,14 s con `blur(8px)`, entrada 0,32 s.
- Paneles: `y:18` + fade, escalonado 0,045 s.
- Barras `scaleY` desde la base; línea con `clipPath`; anillo con máscara de `stroke-dasharray`; medidores `scaleX`.
- Contadores animados de 0 al valor en 0,75 s (con texto equivalente para lectores de pantalla).
- Indicador del dock con transición de transform/size de 0,36 s.

## Accesibilidad (ya resuelta en el componente)
- `prefers-reduced-motion`: sin animaciones, valores finales de inmediato.
- `prefers-reduced-transparency`, `prefers-contrast: more` y `forced-colors`: el vidrio pasa a superficie sólida.
- Objetivos táctiles de 44 px (41 en la barra móvil), foco visible, roles/aria en gráficos y tablas, diálogos nativos `<dialog>`.

## Cuándo NO usarlo
- Pantallas que se leen de lejos o en equipos modestos (cocina, kioscos): el `backdrop-filter` pesa y el contraste sobre foto es variable. Ahí usa `--gd-surface` sólido (las reglas de transparencia reducida ya lo hacen).
- Más de 4 destinos de navegación en el dock: agrupa o usa un riel lateral con etiquetas.
- Contenido denso de formularios largos: el vidrio funciona mejor en paneles de lectura y resumen.

## Cómo aplicarlo a otro proyecto
1. Importa `tokens.css` (o copia el componente).
2. Pon `data-theme="light|dark"` en el contenedor `.gd-app`.
3. Usa una foto propia y de calidad (mín. 1920 px de ancho), cálida y con zonas medias; evita fotos con mucho contraste local.
4. Construye con `.glass-stage` > `.glass-panel`; botones `.glass-btn-primary|secondary`.
5. Comprueba contraste de texto (4.5:1) sobre cada panel con la foto real.
