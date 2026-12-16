import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiProxyTarget = 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/health': apiProxyTarget,
      '/auth': apiProxyTarget,
      '/operator': apiProxyTarget,
      '/trips': apiProxyTarget,
      '/bookings': apiProxyTarget,
      '/me': apiProxyTarget,
      '/payments': apiProxyTarget,
      '/admin': apiProxyTarget,
      '/socket.io': {
        target: apiProxyTarget,
        ws: true,
      },
    },
  },
});
