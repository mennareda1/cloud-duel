import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// During development, Vite forwards /api/* to the API, so the browser sees a
// single origin, exactly like production behind the Cloudflare Worker.
// API_URL can point the dev server at another API, e.g. a cloud deployment.
const target = process.env.API_URL ?? 'http://localhost:3000';
const apiProxy = {
  '/api': { target, changeOrigin: true },
  '/edge': { target, changeOrigin: true }, // edge router status for the dashboard
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: { port: 4173, strictPort: true, proxy: apiProxy },
  build: { outDir: 'dist', sourcemap: true },
});
