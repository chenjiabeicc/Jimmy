import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  css: { postcss: { plugins: [] } },
  build: { outDir: 'dist/client', emptyOutDir: true, target: 'es2022' },
  server: { host: '127.0.0.1', port: 5174, proxy: { '/api/comms': { target: 'http://127.0.0.1:3000', changeOrigin: false, ws: true }, '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false }, '/healthz': { target: 'http://127.0.0.1:3000', changeOrigin: false } } }
});
