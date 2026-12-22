import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { DICT } from './src/i18n/dict.js';

// virtual:dict/<lang> → one complete dictionary: the language itself, then English, then Chinese for missing keys
const dictPlugin = {
  name: 'attune-dict',
  resolveId: (id) => (id.startsWith('virtual:dict/') ? '\0' + id : null),
  load(id) {
    if (!id.startsWith('\0virtual:dict/')) return null;
    return 'export default ' + JSON.stringify({ ...DICT.zh, ...DICT.en, ...DICT[id.split('/').pop()] });
  },
};
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), dictPlugin],
  build: { outDir: 'dist', emptyOutDir: true,
    rollupOptions: { output: {
      manualChunks: (id) => (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id) ? 'react' : undefined),
      chunkFileNames: (c) => `assets/${c.name.replace(/[^\w-]/g, '')}-[hash].js` } } },
  server: { proxy: { '/api': 'http://localhost:3000', '/media': 'http://localhost:3000', '/ws': { target: 'ws://localhost:3000', ws: true } } },
});
