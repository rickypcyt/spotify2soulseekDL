import { AudioLines, Check, Download, FileDown, Globe, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DEMO_FRAME_NAME } from '../api/client'
import { APP_BASE } from '../utils/tabs'

// Nombre del producto en un solo sitio (para renombrarlo fácilmente).
const BRAND = 'Spotify → Soulseek'
const REPO = 'rickypcyt/spotify2soulseekDL'
const RELEASES = `https://github.com/${REPO}/releases/latest/download`
// Lo que se descarga: el instalador (packaging/installer.iss). Sin admin, se
// instala en %LOCALAPPDATA%\Programs y se actualiza solo.
const DOWNLOAD_URL = `${RELEASES}/spotify2soulseek-setup.exe`
const SERVER_ZIP_URL = `${RELEASES}/spotify2soulseek-server-windows.zip`
const LAUNCH_URL = 'spotify2soulseek://open'

const FAQ = [
  { q: 'Is it free?', a: 'Yes. You only need Windows 10/11 and a Soulseek account (free; it is created the first time you enter a username and password).' },
  { q: 'Do I have to download it again to update?', a: 'No. When a new version comes out, the app lets you know and updates itself with one click.' },
  { q: 'Where do my music and data live?', a: 'Everything stays on your PC: the music in the folder you choose, the settings next to the program, and passwords in the Windows credential vault.' },
  { q: 'How do I uninstall it?', a: 'Like any other program: Windows Settings → Apps → spotify2soulseek → Uninstall. Your music is not touched.' },
]

// La app real en modo demo (datos de ejemplo, ver src/demo/demoApi.js): siempre
// muestra la interfaz actual, sin capturas que haya que rehacer en cada versión.
const DEMOS = [
  {
    path: '/',
    label: 'Spotify',
    title: 'Find it.',
    text: 'Open a Spotify playlist and every track is searched on Soulseek; the best result is picked for you.',
  },
  {
    path: '/library',
    label: 'Library',
    title: 'Keep it.',
    text: 'Your downloads land in a library built for DJs: playlists as folders, covers, BPM and a built-in player.',
  },
]

// Ancho de escritorio con el que se pinta la app; el iframe se escala para caber.
const DEMO_WIDTH = 1280
const DEMO_HEIGHT = 780

function DemoFrame({ path, label }) {
  const boxRef = useRef(null)
  const [scale, setScale] = useState(0)

  useEffect(() => {
    const box = boxRef.current
    if (!box) return undefined
    const update = () => setScale(Math.min(1, box.clientWidth / DEMO_WIDTH))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-sunken shadow-2xl">
      <div className="flex items-center gap-1.5 border-b border-line bg-surface-2 px-3 py-2">
        <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
        <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
        <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
        <span className="ml-3 truncate text-xs text-dim">{label} · live demo with sample data</span>
      </div>
      <div ref={boxRef} className="relative w-full overflow-hidden" style={{ height: DEMO_HEIGHT * scale || DEMO_HEIGHT / 2 }}>
        {scale > 0 && (
          <iframe
            name={DEMO_FRAME_NAME}
            src={`${APP_BASE}${path}?demo=1`}
            title={`${BRAND} · ${label} (demo)`}
            loading="lazy"
            className="absolute left-0 top-0 origin-top-left border-0 bg-bg"
            style={{ width: DEMO_WIDTH, height: DEMO_HEIGHT, transform: `scale(${scale})` }}
          />
        )}
      </div>
    </div>
  )
}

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

function DownloadButton({ large = false }) {
  return (
    <a
      href={DOWNLOAD_URL}
      className={`btn-primary ${large ? '!gap-3 !px-8 !py-4 !text-lg' : '!px-6 !py-3 !text-base'}`}
    >
      <Download size={large ? 22 : 18} /> Download for Windows
    </a>
  )
}

/* ---- Mini mockups of each installer step ---------------------------------- */

function MockWindow({ title, children, tone = 'default' }) {
  const bar = tone === 'blue' ? 'bg-[#1f4e8c] text-white' : 'bg-surface-2 text-muted'
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-sunken text-left text-[11px] leading-snug shadow-lg">
      <div className={`flex items-center gap-1.5 px-2.5 py-1.5 ${bar}`}>
        <span className="truncate font-medium">{title}</span>
        <span className="ml-auto flex gap-1 opacity-60">
          <span className="h-2 w-2 rounded-full bg-current" />
          <span className="h-2 w-2 rounded-full bg-current" />
        </span>
      </div>
      <div className="p-3">{children}</div>
    </div>
  )
}

function MockDownload() {
  return (
    <MockWindow title="Downloads">
      <div className="flex items-center gap-2.5 rounded border border-line bg-surface p-2">
        <FileDown size={18} className="shrink-0 text-accent" />
        <div className="min-w-0">
          <p className="truncate font-medium text-fg">spotify2soulseek-setup.exe</p>
          <p className="text-dim">Done · Open file</p>
        </div>
      </div>
    </MockWindow>
  )
}

function MockSmartScreen() {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-[#1f4e8c] p-3 text-left text-[11px] leading-snug text-white shadow-lg">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold"><ShieldAlert size={14} /> Windows protected your PC</p>
      <p className="mt-1.5 opacity-80">Microsoft Defender SmartScreen prevented an unrecognized app from starting…</p>
      <p className="mt-1.5 font-medium underline ring-2 ring-accent ring-offset-2 ring-offset-[#1f4e8c] inline-block rounded-sm px-0.5">More info</p>
      <div className="mt-3 flex justify-end gap-1.5">
        <span className="rounded-sm border border-white bg-white/10 px-2.5 py-1 ring-2 ring-accent">Run anyway</span>
        <span className="rounded-sm border border-white/50 px-2.5 py-1 opacity-70">Don't run</span>
      </div>
    </div>
  )
}

function Box({ checked }) {
  return (
    <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border ${checked ? 'border-accent bg-accent text-sunken' : 'border-line-strong'}`}>
      {checked && <Check size={10} strokeWidth={3} />}
    </span>
  )
}

function MockOptions() {
  return (
    <MockWindow title="Setup - spotify2soulseek">
      <p className="font-medium text-fg">Select additional tasks</p>
      <div className="mt-2 space-y-1.5 text-muted">
        <p className="flex items-center gap-2"><Box checked /> Create a desktop shortcut</p>
        <p className="flex items-center gap-2"><Box /> Start with Windows (in the background)</p>
      </div>
      <div className="mt-3 flex justify-end">
        <span className="rounded-sm bg-accent-2 px-3 py-1 font-medium text-white ring-2 ring-accent/60">Install</span>
      </div>
    </MockWindow>
  )
}

function MockFirstRun() {
  return (
    <MockWindow title="spotify2soulseek">
      <p className="font-medium text-fg">Connect to Soulseek</p>
      <div className="mt-2 space-y-1.5">
        <div className="rounded-sm border border-line bg-surface px-2 py-1 text-muted">username</div>
        <div className="rounded-sm border border-line bg-surface px-2 py-1 text-dim">••••••••</div>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-dim">Downloading engine… ✓</span>
        <span className="rounded-sm bg-accent-2 px-3 py-1 font-medium text-white">Connect</span>
      </div>
    </MockWindow>
  )
}

const STEPS = [
  {
    title: 'Download the installer',
    text: 'Click the button above. You get a single file: spotify2soulseek-setup.exe. Open it.',
    mock: MockDownload,
  },
  {
    title: 'Allow it to run',
    text: 'The app isn\'t code-signed yet, so Windows warns you the first time. Click "More info" → "Run anyway".',
    mock: MockSmartScreen,
  },
  {
    title: 'Pick options and install',
    text: 'No admin rights and no folder to choose. Tick a desktop shortcut or starting with Windows, then Install.',
    mock: MockOptions,
  },
  {
    title: 'Open it and connect',
    text: 'On first launch it downloads its Soulseek engine. Enter your Soulseek username, connect Spotify, done.',
    mock: MockFirstRun,
  },
]

/* ---- Page ----------------------------------------------------------------- */

export default function Landing() {
  const version = useLatestVersion()

  useEffect(() => {
    document.title = `${BRAND} · your DJ library`
  }, [])

  return (
    <div className="min-h-screen bg-bg text-fg">
      {/* Navbar */}
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-5 py-3">
          <a href="#" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded bg-accent text-sunken"><AudioLines size={18} strokeWidth={2.2} /></span>
            <span className="text-base font-semibold tracking-tight">{BRAND}</span>
          </a>
          <a href={`${APP_BASE}/`} className="ml-auto flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <Globe size={15} /> Open web app
          </a>
        </div>
      </header>

      {/* Hero: el botón de descarga es lo principal */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(50%_60%_at_50%_0%,rgb(var(--c-accent)/0.16),transparent)]" />
        <div className="relative mx-auto max-w-3xl px-5 pb-12 pt-20 text-center sm:pt-28">
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-6xl">
            Your Spotify playlists,{' '}
            <span className="bg-gradient-to-r from-accent to-accent-2 bg-clip-text text-transparent">on your disk.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
            Find every track on Soulseek, download it and keep it in a library built for DJs. All on your PC.
          </p>
          <div className="mt-10 flex flex-col items-center gap-3">
            <DownloadButton large />
            <p className="text-sm text-dim">
              Windows 10/11 · free{version ? ` · v${version}` : ''} · updates itself
            </p>
          </div>
        </div>
        <div className="relative mx-auto flex max-w-5xl flex-col gap-14 px-5 pb-16">
          {DEMOS.map(({ path, label, title, text }) => (
            <figure key={path}>
              <DemoFrame path={path} label={label} />
              <figcaption className="mt-4 text-center">
                <span className="font-semibold text-fg">{title}</span>{' '}
                <span className="text-muted">{text}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* Cómo funciona el instalador */}
      <section id="install" className="border-t border-line bg-surface/40">
        <div className="mx-auto max-w-5xl px-5 py-16 sm:py-20">
          <h2 className="text-center text-3xl font-bold tracking-tight sm:text-4xl">Installing takes a minute</h2>
          <p className="mx-auto mt-3 max-w-xl text-center text-muted">Here's exactly what you'll see.</p>
          <ol className="mx-auto mt-12 flex max-w-3xl flex-col gap-5">
            {STEPS.map(({ title, text, mock: Mock }, index) => (
              <li
                key={title}
                className="grid items-center gap-6 rounded-xl border border-line bg-surface p-6 sm:grid-cols-[1fr_280px]"
              >
                <div className="flex gap-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-accent-2 text-base font-bold text-sunken">{index + 1}</span>
                  <div>
                    <h3 className="text-lg font-semibold">{title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted">{text}</p>
                  </div>
                </div>
                <Mock />
              </li>
            ))}
          </ol>
          <div className="mt-14 flex flex-col items-center gap-3">
            <DownloadButton />
            <p className="text-sm text-muted">
              Already installed?{' '}
              <a href={LAUNCH_URL} className="text-accent underline-offset-2 hover:underline">Open the program</a>
            </p>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="border-t border-line">
        <div className="mx-auto max-w-3xl px-5 py-16">
          <h2 className="text-2xl font-bold tracking-tight">Questions</h2>
          <div className="mt-6 divide-y divide-line rounded-xl border border-line bg-surface">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="group px-5 py-4">
                <summary className="cursor-pointer list-none font-medium text-fg [&::-webkit-details-marker]:hidden">
                  <span className="mr-2 inline-block text-accent transition-transform group-open:rotate-90">›</span>{q}
                </summary>
                <p className="mt-2 pl-5 text-sm leading-relaxed text-muted">{a}</p>
              </details>
            ))}
          </div>
          <p className="mt-6 text-sm text-dim">
            Prefer it without a window, running in the background and used from the browser?{' '}
            <a href={SERVER_ZIP_URL} className="text-accent-2 underline-offset-2 hover:underline">Download the server-only ZIP</a>.
          </p>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-5 py-8 text-xs text-dim sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2">
            <ShieldCheck size={14} className="shrink-0 text-accent" />
            Download and keep only content you have the right to use. Not affiliated with Spotify or Soulseek.
          </p>
          <a href={`https://github.com/${REPO}`} className="hover:text-muted">GitHub{version ? ` · v${version}` : ''}</a>
        </div>
      </footer>
    </div>
  )
}
