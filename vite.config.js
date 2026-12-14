import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const outDir = process.env.VITE_OUT_DIR || 'dist';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir,
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
      },
    },
  },
});
