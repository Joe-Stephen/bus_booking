import type { IncomingMessage } from 'node:http';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiProxyTarget = 'http://localhost:3000';

function spaBypass(req: IncomingMessage): string | undefined {
  if (req.headers.accept?.includes('text/html')) {
    return '/index.html';
  }
  return undefined;
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/health': { target: apiProxyTarget, bypass: spaBypass },
      '/auth': { target: apiProxyTarget, bypass: spaBypass },
      '/operator': { target: apiProxyTarget, bypass: spaBypass },
      '/driver': { target: apiProxyTarget, bypass: spaBypass },
      '/tracking': { target: apiProxyTarget, bypass: spaBypass },
      '/track': { target: apiProxyTarget, bypass: spaBypass },
      '/trips': { target: apiProxyTarget, bypass: spaBypass },
      '/bookings': { target: apiProxyTarget, bypass: spaBypass },
      '/booking-groups': { target: apiProxyTarget, bypass: spaBypass },
      '/devices': { target: apiProxyTarget, bypass: spaBypass },
      '/notifications': { target: apiProxyTarget, bypass: spaBypass },
      '/me': { target: apiProxyTarget, bypass: spaBypass },
      '/payments': { target: apiProxyTarget, bypass: spaBypass },
      '/admin': { target: apiProxyTarget, bypass: spaBypass },
      '/q': { target: apiProxyTarget, bypass: spaBypass },
      '/t': { target: apiProxyTarget, bypass: spaBypass },
      '/socket.io': {
        target: apiProxyTarget,
        ws: true,
      },
    },
  },
});
