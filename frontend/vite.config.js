import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Versión de la app (backend/version.py), para avisar si web y servidor no coinciden.
try {
  const source = readFileSync(new URL('../backend/version.py', import.meta.url), 'utf8')
  const version = source.match(/^APP_VERSION = "(.+)"/m)?.[1]
  if (version) process.env.VITE_APP_VERSION ??= version
} catch {
  // sin acceso a backend/: la web no mostrará el aviso de versión
}

// En Vercel (VERCEL=1) se construye la versión web, que habla con el servidor
// del PC del usuario. El build del exe no define VITE_API_BASE: rutas relativas.
if (process.env.VERCEL) process.env.VITE_API_BASE ??= 'http://127.0.0.1:5000'

// https://vite.dev/config/
// VITE_BASE: subruta donde se publica, si no es la raíz.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:5000',
    },
  },
})
