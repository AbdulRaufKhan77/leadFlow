import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: `npm run dev` serves the dashboard at http://localhost:5173 and forwards /api to the
// backend on :5000, so the browser sees one origin (cookies just work, no CORS).
// The backend checks the Origin header on changes (CSRF protection); the proxy rewrites it
// to the backend's own origin so dev requests pass that check.
//
// Production: `npm run build` writes dist/, which the backend serves at / itself.
const BACKEND = 'http://localhost:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '^/f/': BACKEND, // lead form page hosted by the backend (regex: not /favicon...)
      '/api': {
        target: BACKEND,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin')) proxyReq.setHeader('origin', BACKEND);
          });
        },
      },
    },
  },
});
