# @autix/glass-ui

Estilo "glass cálido sobre foto" listo para reutilizar en otros proyectos de Autix: un dashboard de ejemplo (`GlassyDashboard`) con 4 vistas, gráficos SVG, tablero, buscador, diálogos y modo claro/oscuro, más los tokens en CSS puro.

- Guía visual completa: [`STYLE-GUIDE.md`](./STYLE-GUIDE.md)
- Tokens y recetas sin React: [`tokens.css`](./tokens.css)
- Componente (fuente de verdad): [`src/glassy-dashboard.tsx`](./src/glassy-dashboard.tsx)
- Ejemplo de uso con tema automático: [`examples/demo.tsx`](./examples/demo.tsx)

Esta carpeta **no es parte del workspace pnpm** de `autix-core` (no está en `packages/*`): así no toca `pnpm-lock.yaml` ni el build de Docker. Se copia a cada proyecto.

## Requisitos
- React 18.3 o 19, TypeScript (opcional: en Vite basta con `.tsx`; solo `tsc` necesita `typescript`).
- **No necesita Tailwind ni shadcn**: todo el CSS va dentro del componente (`<style>`) con clases `gd-*`.
- Dependencias: `gsap`, `@gsap/react`, `lucide-react`, `@fontsource-variable/manrope`.

```bash
npm i gsap @gsap/react lucide-react @fontsource-variable/manrope
```

## Instalación en un proyecto
1. Copia `src/glassy-dashboard.tsx` a tu proyecto.
2. **Proyecto con shadcn/ui:** cópialo a `components/ui/glassy-dashboard.tsx` e impórtalo como `@/components/ui/glassy-dashboard`.
   - Por qué `components/ui`: es la carpeta que shadcn declara como alias `ui` en `components.json`; la CLI, la documentación y los asistentes de código asumen esa ruta para componentes de interfaz reutilizables. Si tu proyecto no la tiene, créala y confirma que el alias `@/` existe en `tsconfig.json` y en el bundler.
3. **Proyecto sin shadcn (Vite, Next, etc.):** cualquier carpeta sirve (`src/components/`), ajusta el import.
4. Usa el componente:

```tsx
import GlassyDashboard from "@/components/ui/glassy-dashboard";

export default function Page() {
  return <GlassyDashboard workspaceName="HOLU" backgroundImage="/fondo.jpg" initialTheme="dark" panelFrost={12} />;
}
```

El componente lleva `"use client"` (Next App Router). Para un tema que siga el sitio, copia `examples/demo.tsx`.

## Props
| Prop | Tipo | Por defecto | Descripción |
|---|---|---|---|
| `backgroundImage` | `string` | foto de ejemplo (CDN de 21st.dev) | **Pasa siempre una propia**: la URL por defecto es externa y puede dejar de existir. |
| `backgroundCredit` | `{ label, href }` | crédito de la foto de ejemplo | Pie con el crédito de tu foto; omítelo si no aplica. |
| `workspaceName` | `string` | `"ATLAS"` | Nombre en la barra y el buscador. |
| `panelFrost` | `number` (0 a 36) | `12` | Desenfoque del escenario principal, en px. |
| `initialTheme` | `"light" \| "dark"` | `"light"` | Tema inicial (hay botón para cambiarlo). |

## Los datos son de ejemplo
Las vistas muestran datos ficticios definidos arriba en el archivo (`analytics`, `automationActivity`, `initialWork`, `recentActivity`, y los textos de `views`). Para usarlo en un sistema real hay que sustituir esos arreglos por datos reales (props o hooks) y traducir los textos, que están en inglés. El estilo no cambia.

## Solo el estilo, sin React
```css
@import "./tokens.css";
```
```html
<div class="gd-app" data-theme="dark">
  <img class="gd-background" src="/fondo.jpg" alt="">
  <main class="glass-stage"><section class="glass-panel">…</section></main>
</div>
```

## Verificación
```bash
npm i && npm run typecheck   # tsc --noEmit
```
Probado: compila sin errores de tipos, renderiza en escritorio (claro y oscuro) y móvil sin desbordamiento horizontal, y la exportación CSV funciona.

## Cambios respecto del código original
- `saveCsv`: el salto de línea del `join` venía partido dentro del string y no compilaba; ahora usa `"\r\n"`.
- Genéricos de TypeScript sin espacios (`useState<View>`); sin cambios de comportamiento.

## Límites conocidos
- El dock admite 4 destinos (el original lo diseña así); más destinos requieren agrupar o rediseñar la navegación.
- `backdrop-filter` pesa en equipos modestos. No lo uses en pantallas de cocina ni kioscos (ver la guía).
- Origen y licencia: el componente se recibió del catálogo 21st.dev junto con su foto de ejemplo (crédito: GoodLifeConstruction, Unsplash). Confirma su licencia antes de publicarlo en un producto comercial; para uso interno y prototipos basta con respetar el crédito de la foto.
