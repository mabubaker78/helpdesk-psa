import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      // /api/* an die NestJS-API weiterleiten – wie später Nginx.
      // Der Browser sieht nur localhost:5173 (gleiche Origin, kein CORS).
      '/api': {
        target: 'http://localhost:3000',
        // X-Forwarded-For setzen, damit die API die Client-IP kennt (Rate Limiting)
        xfwd: true,
      },
    },
  },
})
