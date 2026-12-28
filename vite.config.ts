import { defineConfig } from 'vite';

// Dev: /api (HTTP + WebSocket) goes to the local multiplayer server (`wrangler dev` on 8787, see `npm run dev:mp`).
// Production: the client talks to VITE_SERVER_URL (the deployed Worker).
export default defineConfig({
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true, changeOrigin: true } },
  },
  build: {
    target: 'es2022',
    // Cache the large physics runtime independently of edits to gameplay.
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'rapier', test: /@dimforge[\\/]rapier3d-compat/ }] } },
    },
    chunkSizeWarningLimit: 4000, // rapier-compat inlines its wasm (~3 MB)
  },
});
