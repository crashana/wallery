import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5173, proxy: { '/api': api, '/media': api } },
  build: { target: 'es2023', chunkSizeWarningLimit: 1200 },
});
