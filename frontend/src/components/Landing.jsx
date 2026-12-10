import {
  AppWindow,
  AudioLines,
  Download,
  FolderTree,
  Globe,
  ListMusic,
  Play,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Tags,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { APP_BASE } from '../utils/tabs'

// Nombre del producto en un solo sitio (para renombrarlo fácilmente).
const BRAND = 'Spotify → Soulseek'
const REPO = 'rickypcyt/spotify2soulseekDL'
const RELEASES = `https://github.com/${REPO}/releases/latest/download`
const DOWNLOADS = {
  windowZip: `${RELEASES}/spotify2soulseek-windows.zip`,
  windowSetup: `${RELEASES}/spotify2soulseek-setup.exe`,
  serverZip: `${RELEASES}/spotify2soulseek-server-windows.zip`,
}
const LAUNCH_URL = 'spotify2soulseek://open'

const FEATURES = [
  { icon: ListMusic, title: 'De tus playlists a tu disco', text: 'Pega una playlist de Spotify y busca cada canción en Soulseek, con el mejor resultado recomendado según calidad, formato y velocidad.' },
  { icon: FolderTree, title: 'Biblioteca para DJs', text: 'Playlists y carpetas en un árbol, selección múltiple y arrastrar para mover. Tus crates, ordenados como en tu cabeza.' },
  { icon: Play, title: 'Reproductor integrado', text: 'Escucha antes de descargar y repasa tus sets con cola, anterior y siguiente, sin salir de la app.' },
  { icon: Search, title: 'Soulseek, YouTube y SoundCloud', text: 'Búsqueda directa en Soulseek y descargas desde YouTube y SoundCloud, incluidas las listas.' },
  { icon: Tags, title: 'Portadas y metadatos', text: 'Añade portadas, corrige título y artista, renombra archivos y sincroniza el BPM.' },
  { icon: RefreshCw, title: 'Se actualiza solo', text: 'Las versiones nuevas se instalan con un clic desde la propia app. Lo descargas una vez.' },
]

const STEPS = [
  { title: 'Descarga', text: 'Elige la app de escritorio o solo el servidor y descomprime el ZIP en una carpeta fija.' },
  { title: 'Abre', text: 'Ejecuta spotify2soulseek.exe. La primera vez descarga su motor de Soulseek (slskd).' },
  { title: 'Conecta', text: 'Escribe tu usuario de Soulseek y conecta Spotify. Desde ahí, a llenar tus crates.' },
]

const FAQ = [
  { q: '¿Por qué Windows dice «Windows protegió tu PC»?', a: 'El programa no está firmado digitalmente (cuesta dinero). Pulsa «Más información» → «Ejecutar de todas formas». Solo pasa la primera vez.' },
  { q: '¿Qué diferencia hay entre la app de escritorio y solo servidor?', a: 'Hacen lo mismo. La app de escritorio abre su propia ventana y aparece en la barra de tareas. Solo servidor corre sin ventana y la usas desde el navegador en esta web (/app). Puedes cambiar de modo después en Configuración.' },
  { q: '¿Qué necesito?', a: 'Windows 10 u 11 y una cuenta de Soulseek (gratis; se crea sola con el primer usuario y contraseña). Para leer playlists de Spotify hace falta crear una app gratuita en su panel de desarrolladores: el asistente te guía.' },
  { q: '¿Dónde quedan mi música y mis datos?', a: 'Todo en tu PC: la música en la carpeta que elijas y la configuración junto al programa. Las contraseñas se guardan en el almacén seguro de Windows.' },
  { q: '¿Tengo que volver a descargarlo para actualizar?', a: 'No. Cuando hay una versión nueva, la app te avisa y se actualiza con un clic.' },
]

const shot = (name) => `${import.meta.env.BASE_URL}landing/${name}`

function useLatestVersion() {
  const [version, setVersion] = useState('')
  useEffect(() => {
    fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setVersion((data?.tag_name || '').replace(/^v/, '')))
      .catch(() => {})
  }, [])
  return version
}

function Section({ id, eyebrow, title, children, className = '' }) {
  return (
    <section id={id} className={`mx-auto w-full max-w-6xl px-5 py-16 sm:py-20 ${className}`}>
      {eyebrow && <p className="text-sm font-medium uppercase tracking-widest text-accent">{eyebrow}</p>}
      {title && <h2 className="mt-2 text-3xl font-bold tracking-tight text-fg sm:text-4xl">{title}</h2>}
      {children}
    </section>
  )
}

export default function Landing() {
  const version = useLatestVersion()

  useEffect(() => {
    document.title = `${BRAND} · tu biblioteca de DJ`
  }, [])

  return (
    <div className="min-h-screen bg-bg text-fg">
      {/* Navbar */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-5 py-3">
          <a href="#" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded bg-accent text-sunken"><AudioLines size={18} strokeWidth={2.2} /></span>
            <span className="text-base font-semibold tracking-tight">{BRAND}</span>
          </a>
          <nav className="ml-auto hidden items-center gap-6 text-sm text-muted md:flex">
            <a href="#funciones" className="hover:text-fg">Funciones</a>
            <a href="#descargar" className="hover:text-fg">Descargar</a>
            <a href="#preguntas" className="hover:text-fg">Preguntas</a>
          </nav>
          <a href={`${APP_BASE}/`} className="btn-secondary ml-auto md:ml-0">
            <Globe size={15} /> Abrir app web
          </a>
        </div>
      </header>

      {/* Hero */}
      <div className="relative overflow-hidden border-b border-line">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_60%_at_20%_0%,rgb(var(--c-accent)/0.18),transparent),radial-gradient(50%_50%_at_90%_10%,rgb(var(--c-accent-2)/0.18),transparent)]" />
        <Section className="relative !pb-12 !pt-16 sm:!pt-24">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">
              <Sparkles size={13} /> Biblioteca + descargador, todo en uno
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight sm:text-6xl">
              Tu biblioteca de DJ.{' '}
              <span className="bg-gradient-to-r from-accent to-accent-2 bg-clip-text text-transparent">Encuentra, descarga y organiza</span>{' '}
              tu música.
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
              De tus playlists de Spotify a canciones en tu disco vía Soulseek, con un reproductor y una biblioteca pensada
              para preparar tus sets. Todo en tu PC.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href={DOWNLOADS.windowZip} className="btn-primary !px-6 !py-3 !text-base">
                <Download size={18} /> Descargar para Windows
              </a>
              <a href="#descargar" className="btn-secondary !px-5 !py-3">Ver opciones</a>
            </div>
            <p className="mt-3 text-xs text-dim">
              Windows 10/11 · gratis{version ? ` · v${version}` : ''} · se actualiza solo
            </p>
          </div>
          <div className="relative mt-14">
            <div className="absolute -inset-4 rounded-2xl bg-gradient-to-r from-accent/25 to-accent-2/25 blur-2xl" aria-hidden="true" />
            <img
              src={shot('library.webp')}
              alt="La biblioteca: árbol de playlists, lista de canciones, portada y reproductor"
              className="relative w-full rounded-xl border border-line shadow-2xl"
            />
          </div>
        </Section>
      </div>

      {/* Funciones */}
      <Section id="funciones" eyebrow="Funciones" title="Todo lo que un DJ necesita para su música">
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-xl border border-line bg-surface p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/10 text-accent"><Icon size={20} /></span>
              <h3 className="mt-4 text-base font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{text}</p>
            </div>
          ))}
        </div>
        <img
          src={shot('library-all.webp')}
          alt="Todas las canciones de la biblioteca con su playlist, formato y duración"
          className="mt-10 w-full rounded-xl border border-line"
        />
      </Section>

      {/* Descargar */}
      <div className="border-y border-line bg-surface/50">
        <Section id="descargar" eyebrow="Descargar" title="Elige cómo quieres usarlo">
          <p className="mt-3 max-w-2xl text-muted">
            Es el mismo programa con las mismas funciones; cambia dónde ves la interfaz. Puedes cambiar de modo cuando
            quieras desde Configuración.
          </p>
          <div className="mt-10 grid gap-5 lg:grid-cols-2">
            <div className="relative flex flex-col rounded-xl border border-accent/50 bg-surface p-6 shadow-[0_0_0_1px_rgb(var(--c-accent)/0.15)]">
              <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-0.5 text-xs font-semibold text-sunken">Recomendado</span>
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-accent/10 text-accent"><AppWindow size={22} /></span>
              <h3 className="mt-4 text-xl font-bold">App de escritorio</h3>
              <p className="mt-1 text-sm text-muted">Servidor + ventana propia</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-fg">
                <li>• Se abre en su propia ventana, como cualquier programa.</li>
                <li>• Aparece en la barra de tareas; puedes anclarla.</li>
                <li>• Cerrar la ventana cierra el programa.</li>
              </ul>
              <div className="mt-6 flex flex-wrap gap-2">
                <a href={DOWNLOADS.windowZip} className="btn-primary"><Download size={16} /> Descargar (ZIP)</a>
                <a href={DOWNLOADS.windowSetup} className="btn-secondary">Instalador (.exe)</a>
              </div>
            </div>
            <div className="flex flex-col rounded-xl border border-line bg-surface p-6">
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-accent-2/10 text-accent-2"><Server size={22} /></span>
              <h3 className="mt-4 text-xl font-bold">Solo servidor</h3>
              <p className="mt-1 text-sm text-muted">Sin ventana · la interfaz en tu navegador</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-fg">
                <li>• Corre en segundo plano, sin ventana.</li>
                <li>• Lo usas desde esta web, en «Abrir app web».</li>
                <li>• Para quien prefiere el navegador a una ventana más.</li>
              </ul>
              <div className="mt-6 flex flex-wrap gap-2">
                <a href={DOWNLOADS.serverZip} className="btn-secondary"><Download size={16} /> Descargar servidor (ZIP)</a>
              </div>
            </div>
          </div>
          <p className="mt-6 text-sm text-muted">
            ¿Ya lo tienes?{' '}
            <a href={LAUNCH_URL} className="text-accent underline-offset-2 hover:underline">Abrir el programa</a>
            {' '}·{' '}
            <a href={`${APP_BASE}/`} className="text-accent-2 underline-offset-2 hover:underline">Abrir la app web</a>
          </p>
        </Section>
      </div>

      {/* Cómo funciona */}
      <Section eyebrow="Cómo funciona" title="En marcha en tres pasos">
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="rounded-xl border border-line bg-surface p-5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-accent to-accent-2 text-sm font-bold text-sunken">{index + 1}</span>
              <h3 className="mt-4 text-base font-semibold">{step.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{step.text}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* Preguntas */}
      <div className="border-t border-line">
        <Section id="preguntas" eyebrow="Preguntas" title="Preguntas frecuentes">
          <div className="mt-8 divide-y divide-line rounded-xl border border-line bg-surface">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="group px-5 py-4">
                <summary className="cursor-pointer list-none font-medium text-fg [&::-webkit-details-marker]:hidden">
                  <span className="mr-2 inline-block text-accent transition-transform group-open:rotate-90">›</span>{q}
                </summary>
                <p className="mt-2 pl-5 text-sm leading-relaxed text-muted">{a}</p>
              </details>
            ))}
          </div>
        </Section>
      </div>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-8 text-xs text-dim sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2">
            <ShieldCheck size={14} className="shrink-0 text-accent" />
            Descarga y conserva solo contenido que tengas derecho a usar. No está afiliado a Spotify ni a Soulseek.
          </p>
          <a href={`https://github.com/${REPO}`} className="hover:text-muted">GitHub{version ? ` · v${version}` : ''}</a>
        </div>
      </footer>
    </div>
  )
}
