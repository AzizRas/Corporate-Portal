import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Страница руководителя без входа: вторая сборка в тот же dist. Общих кусков с порталом нет, поэтому его стартовый пакет не меняется.
export default defineConfig({
  plugins: [svelte()],
  build: { target: 'es2020', emptyOutDir: false, copyPublicDir: false, rollupOptions: { input: 'rahbar.html' } },
});
