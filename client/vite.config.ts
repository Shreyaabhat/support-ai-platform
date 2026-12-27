import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The API only accepts requests from http://localhost:5173 (CLIENT_URL in server/.env),
    // so the dev server must never silently move to another port.
    port: 5173,
    strictPort: true,
  },
});