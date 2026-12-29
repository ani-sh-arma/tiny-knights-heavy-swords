import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  optimizeDeps: {
    exclude: ['@dimforge/rapier2d-compat'],
  },
  server: {
    port: 5173,
  },
});
