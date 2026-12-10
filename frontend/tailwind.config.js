/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // Paleta del tema: valores en src/index.css (:root --c-*). Cambiar ahí la paleta
      // la cambia en toda la app; <alpha-value> permite clases como bg-accent/10.
      colors: {
        bg: 'rgb(var(--c-bg) / <alpha-value>)',
        sunken: 'rgb(var(--c-sunken) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        'surface-2': 'rgb(var(--c-surface-2) / <alpha-value>)',
        line: 'rgb(var(--c-line) / <alpha-value>)',
        'line-strong': 'rgb(var(--c-line-strong) / <alpha-value>)',
        fg: 'rgb(var(--c-fg) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        dim: 'rgb(var(--c-dim) / <alpha-value>)',
        accent: 'rgb(var(--c-accent) / <alpha-value>)',
        'accent-2': 'rgb(var(--c-accent-2) / <alpha-value>)',
      },
      // Diseño menos redondeado: misma escala de clases, radios más contenidos.
      borderRadius: {
        DEFAULT: '2px',
        md: '3px',
        lg: '4px',
        xl: '5px',
        '2xl': '6px',
      },
    },
  },
  plugins: [],
}

