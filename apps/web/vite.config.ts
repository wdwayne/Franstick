import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser only ever talks to its own origin: Vite (dev) / Vercel rewrites (prod) forward /api to the API.
// That keeps the session cookie first-party (SameSite=Lax) and removes cross-site CSRF/CORS pitfalls.
const target = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { '/api': { target, changeOrigin: false } } },
  preview: { port: 5173, proxy: { '/api': { target, changeOrigin: false } } },
});
