import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000, // rapier-compat inlines its wasm (~3 MB)
  },
});
