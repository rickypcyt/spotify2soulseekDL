import {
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
// Por ahora solo se distribuye la versión web: el programa corre en segundo
// plano en el PC y la interfaz se usa desde el navegador.
const DOWNLOAD_URL = `${RELEASES}/spotify2soulseek-server-windows.zip`
const LAUNCH_URL = 'spotify2soulseek://open'

const FEATURES = [
  { icon: ListMusic, title: 'From your playlists to your disk', text: 'Paste a Spotify playlist and find every track on Soulseek, with the best result recommended by quality, format and speed.' },
  { icon: FolderTree, title: 'A library built for DJs', text: 'Playlists and folders in a tree, multi-select and drag to move. Your crates, organized the way you think.' },
  { icon: Play, title: 'Built-in player', text: 'Listen before you download and rehearse your sets with queue, previous and next, without leaving the app.' },
  { icon: Search, title: 'Soulseek, YouTube and SoundCloud', text: 'Direct Soulseek search plus downloads from YouTube and SoundCloud, including playlists.' },
  { icon: Tags, title: 'Covers and metadata', text: 'Add artwork, fix title and artist, rename files and sync the BPM.' },
  { icon: RefreshCw, title: 'Updates itself', text: 'New versions install with one click from inside the app. You only download it once.' },
]

const STEPS = [
  { title: 'Download', text: 'Download the ZIP and unzip it to a fixed folder (for example, Downloads).' },
  { title: 'Open', text: 'Run spotify2soulseek.exe. The first time it downloads its Soulseek engine (slskd).' },
  { title: 'Connect', text: 'Enter your Soulseek username and connect Spotify. From there, start filling your crates.' },
]

const FAQ = [
  { q: 'Why does Windows say "Windows protected your PC"?', a: 'The app is not digitally signed (it costs money). Click "More info" → "Run anyway". It only happens the first time.' },
  { q: 'Why is there only a web version?', a: 'For now we only ship the web version: the same program runs in the background on your PC, with no window, and you use the interface from the browser via "Open web app".' },
  { q: 'What do I need?', a: 'Windows 10 or 11 and a Soulseek account (free; one is created the first time you enter a username and password). To read Spotify playlists you need a free app in their developer dashboard: the wizard walks you through it.' },
  { q: 'Where do my music and data live?', a: 'Everything stays on your PC: the music in the folder you choose and the settings next to the program. Passwords are kept in the Windows credential vault.' },
  { q: 'Do I have to download it again to update?', a: 'No. When a new version comes out, the app lets you know and updates itself with one click.' },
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
    document.title = `${BRAND} · your DJ library`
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
            <a href="#features" className="hover:text-fg">Features</a>
            <a href="#download" className="hover:text-fg">Download</a>
            <a href="#faq" className="hover:text-fg">FAQ</a>
          </nav>
          <a href={`${APP_BASE}/`} className="btn-secondary ml-auto md:ml-0">
            <Globe size={15} /> Open web app
          </a>
        </div>
      </header>

      {/* Hero */}
      <div className="relative overflow-hidden border-b border-line">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_60%_at_20%_0%,rgb(var(--c-accent)/0.18),transparent),radial-gradient(50%_50%_at_90%_10%,rgb(var(--c-accent-2)/0.18),transparent)]" />
        <Section className="relative !pb-12 !pt-16 sm:!pt-24">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">
              <Sparkles size={13} /> Library + downloader, all in one
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight sm:text-6xl">
              Your DJ library.{' '}
              <span className="bg-gradient-to-r from-accent to-accent-2 bg-clip-text text-transparent">Find, download and organize</span>{' '}
              your music.
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
              From your Spotify playlists to tracks on your disk via Soulseek, with a player and a library
              built for preparing your sets. Everything runs on your PC.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href={DOWNLOAD_URL} className="btn-primary !px-6 !py-3 !text-base">
                <Download size={18} /> Download for Windows
              </a>
              <a href="#download" className="btn-secondary !px-5 !py-3">See options</a>
            </div>
            <p className="mt-3 text-xs text-dim">
              Windows 10/11 · free{version ? ` · v${version}` : ''} · updates itself
            </p>
          </div>
          <div className="relative mt-14">
            <div className="absolute -inset-4 rounded-2xl bg-gradient-to-r from-accent/25 to-accent-2/25 blur-2xl" aria-hidden="true" />
            <img
              src={shot('library.webp')}
              alt="The library: playlist tree, track list, cover art and player"
              className="relative w-full rounded-xl border border-line shadow-2xl"
            />
          </div>
        </Section>
      </div>

      {/* Features */}
      <Section id="features" eyebrow="Features" title="Everything a DJ needs for their music">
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
          alt="Every track in the library with its playlist, format and duration"
          className="mt-10 w-full rounded-xl border border-line"
        />
      </Section>

      {/* Download */}
      <div className="border-y border-line bg-surface/50">
        <Section id="download" eyebrow="Download" title="Pick how you want to use it">
          <p className="mt-3 max-w-2xl text-muted">
            It's the same program with the same features; what changes is where you see the interface.
            For now only the web version is distributed.
          </p>
          <div className="mt-10">
            <div className="relative flex max-w-2xl flex-col rounded-xl border border-accent/50 bg-surface p-6 shadow-[0_0_0_1px_rgb(var(--c-accent)/0.15)]">
              <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-0.5 text-xs font-semibold text-sunken">Recommended</span>
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-accent/10 text-accent"><Server size={22} /></span>
              <h3 className="mt-4 text-xl font-bold">Web version</h3>
              <p className="mt-1 text-sm text-muted">No window · the interface in your browser</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-fg">
                <li>• Runs in the background on your PC, with no window.</li>
                <li>• You use it from this site, via "Open web app".</li>
                <li>• Same program, all features; it updates itself.</li>
              </ul>
              <div className="mt-6 flex flex-wrap gap-2">
                <a href={DOWNLOAD_URL} className="btn-primary"><Download size={16} /> Download (ZIP)</a>
              </div>
            </div>
          </div>
          <p className="mt-6 text-sm text-muted">
            Already have it?{' '}
            <a href={LAUNCH_URL} className="text-accent underline-offset-2 hover:underline">Open the program</a>
            {' '}·{' '}
            <a href={`${APP_BASE}/`} className="text-accent-2 underline-offset-2 hover:underline">Open the web app</a>
          </p>
        </Section>
      </div>

      {/* How it works */}
      <Section eyebrow="How it works" title="Up and running in three steps">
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

      {/* FAQ */}
      <div className="border-t border-line">
        <Section id="faq" eyebrow="FAQ" title="Frequently asked questions">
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
            Download and keep only content you have the right to use. Not affiliated with Spotify or Soulseek.
          </p>
          <a href={`https://github.com/${REPO}`} className="hover:text-muted">GitHub{version ? ` · v${version}` : ''}</a>
        </div>
      </footer>
    </div>
  )
}
