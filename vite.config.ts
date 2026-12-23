import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import cesium from 'vite-plugin-cesium';

// Use VITE_BASE_PATH when deploying to a GitHub Pages subpath (e.g. /<repo-name>/)
const base = process.env.VITE_BASE_PATH || './';

export default defineConfig({
  base,
  plugins: [react(), cesium()],
  server: {
    port: 5173,
    open: false,
  },
  build: {
    chunkSizeWarningLimit: 4000,
  },
});
