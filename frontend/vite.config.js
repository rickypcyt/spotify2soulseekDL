import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// En Vercel (VERCEL=1) se construye la versión web, que habla con el servidor
// del PC del usuario. El build del exe no define VITE_API_BASE: rutas relativas.
if (process.env.VERCEL) process.env.VITE_API_BASE ??= 'http://127.0.0.1:5000'

// https://vite.dev/config/
// VITE_BASE: subruta donde se publica, si no es la raíz.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  server: {
    // Puerto propio (no el 5173 por defecto) para no chocar con otros proyectos con Vite.
    // strictPort: si está ocupado, error en vez de saltar a otro (la ventana de dev.ps1 -Window apunta aquí).
    port: 5317,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:5000',
    },
  },
})
