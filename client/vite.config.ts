import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8444',
      '/live': 'http://localhost:8444',
      '/hls': 'http://localhost:8444',
      '/packages': 'http://localhost:8444',
      '/uploads': 'http://localhost:8444',
      '/playlist.m3u': 'http://localhost:8444',
      '/epg.xml': 'http://localhost:8444',
      '/ws': {
        target: 'ws://localhost:8444',
        ws: true
      }
    }
  }
});
