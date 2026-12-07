import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000', '/assist': 'http://localhost:3000' } },
  build: {
    target: 'es2020', chunkSizeWarningLimit: 400,
    // общие ленивые куски из пакетов (например, анимации Svelte для чата и найма) называются «index» —
    // даём им своё имя, чтобы не путать со стартовым index-*.js (по нему CI меряет бюджет скорости)
    rollupOptions: { output: { chunkFileNames: (c) => (c.name === 'index' ? 'assets/shared-[hash].js' : 'assets/[name]-[hash].js') } },
  },
});
