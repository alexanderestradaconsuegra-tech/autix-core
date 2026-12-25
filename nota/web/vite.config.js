import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// <!-- @seccion nombre --> en index.html se reemplaza por src/sections/nombre.html
const secciones = {
  name: 'secciones',
  transformIndexHtml: { order: 'pre', handler: h => h.replace(/<!-- @seccion (\w+) -->/g, (_, n) => readFileSync(resolve(import.meta.dirname, `src/sections/${n}.html`), 'utf8')) },
  handleHotUpdate({ file, server }) { if (file.includes('/sections/') && file.endsWith('.html')) server.ws.send({ type: 'full-reload' }); },
};

export default {
  plugins: [secciones],
  build: { rolldownOptions: { input: ['index.html', 'listo.html'] }, chunkSizeWarningLimit: 900 },
  server: { proxy: { '/webhook': 'http://127.0.0.1:8099' } },
  preview: { proxy: { '/webhook': 'http://127.0.0.1:8099' } },
};
