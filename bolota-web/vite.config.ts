import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'BOLOTA_');
  const target = env.BOLOTA_API_TARGET || 'http://127.0.0.1:3000';
  return {
    plugins: [react()],
    server: { proxy: { '/api': { target } } },
    preview: { proxy: { '/api': { target } } },
  };
});
