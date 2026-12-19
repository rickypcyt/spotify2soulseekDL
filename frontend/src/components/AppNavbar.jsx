import AppControls from './AppControls'
import StatusMenu from './StatusMenu'
import { AudioLines, Bookmark, CheckCircle2, Cloud, Library, ListMusic, LoaderCircle, ScrollText, Search, Settings, Youtube } from 'lucide-react'

import { TAB_PATHS } from '../utils/tabs'

const TAB_ICONS = {
  spotify: ListMusic,
  soulseek: Search,
  youtube: Youtube,
  soundcloud: Cloud,
  library: Library,
  folders: Bookmark,
  settings: Settings,
  logs: ScrollText,
}

const FONT_MONO = "'IBM Plex Mono', 'SFMono-Regular', Menlo, monospace"

export default function AppNavbar({ activeTab, navigate, libraryCount, pendingDownloadCount, queuedDownloadCount, activeDownloadCount, activeSearchCount, statusProps }) {
  const tabButton = (tab, label) => {
    const Icon = TAB_ICONS[tab]
    return (
    <button
      key={tab}
      type="button"
      onClick={() => navigate(TAB_PATHS[tab])}
      aria-current={activeTab === tab ? 'page' : undefined}
      className={`btn-icon flex shrink-0 items-center gap-2 rounded !px-3.5 !py-2 text-sm transition-colors ${activeTab === tab ? '!bg-line font-medium text-fg shadow-[inset_0_-2px_0_rgb(var(--c-accent))]' : 'text-muted hover:text-fg'}`}
    >
      <Icon size={16} className={activeTab === tab ? 'text-accent' : ''} />
      {label}
    </button>
    )
  }

  return (
    <header className="border-b border-line bg-surface px-4 py-2 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {/* Izquierda: título */}
        <button
          type="button"
          onClick={() => navigate(TAB_PATHS.spotify)}
          className="btn-icon flex min-w-0 items-center gap-2.5 !p-0 text-left hover:!bg-transparent"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-accent text-sunken" aria-hidden="true">
            <AudioLines size={18} strokeWidth={2.2} />
          </span>
          <span className="truncate text-base font-semibold tracking-tight text-fg">Spotify → Soulseek</span>
        </button>

        {/* Centro: secciones */}
        <nav className="order-3 flex w-full items-center justify-center gap-1 overflow-x-auto 2xl:order-none 2xl:w-auto" aria-label="Secciones">
          {tabButton('spotify', 'Spotify')}
          {tabButton('soulseek', 'Soulseek')}
          {tabButton('youtube', 'YouTube')}
          {tabButton('soundcloud', 'SoundCloud')}
          <span className="mx-1.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
          {tabButton('library', 'Biblioteca')}
          {tabButton('folders', 'Carpetas')}
          {tabButton('logs', 'Logs')}
        </nav>

        {/* Derecha: estado, contadores y configuración */}
        <div className="ml-auto flex min-w-0 items-center justify-end gap-3">
          {statusProps && <StatusMenu {...statusProps} />}
          {/* Indicadores con menú on hover */}
          <div className="group relative hidden shrink-0 items-center gap-4 border-l border-line pl-4 lg:flex">
            <div className="flex items-center gap-1.5 text-sm text-muted">
              <CheckCircle2 size={15} className="text-accent" />
              <span style={{ fontFamily: FONT_MONO }}>{libraryCount}</span>
            </div>
            <div className="flex items-center gap-1.5 text-sm">
              <LoaderCircle size={15} className={pendingDownloadCount ? 'animate-spin text-[#FFFFFF]' : 'text-dim'} />
              <span className={pendingDownloadCount ? 'text-[#FFFFFF]' : 'text-dim'} style={{ fontFamily: FONT_MONO }}>
                {pendingDownloadCount}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-sm">
              <Search size={15} className={activeSearchCount ? 'animate-spin text-accent' : 'text-dim'} />
              <span className={activeSearchCount ? 'text-accent' : 'text-dim'} style={{ fontFamily: FONT_MONO }}>
                {activeSearchCount}
              </span>
            </div>

            {/* Menú on hover */}
            <div className="pointer-events-none invisible absolute right-0 top-full z-40 mt-2 w-64 rounded-lg border border-line bg-surface p-3 opacity-0 shadow-[0_14px_32px_rgba(0,0,0,0.35)] transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-hover:pointer-events-auto">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <span className="text-[10px] uppercase tracking-[0.14em] text-muted" style={{ fontFamily: FONT_MONO }}>resumen</span>
                <span className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-fg" style={{ fontFamily: FONT_MONO }}>{libraryCount}</span>
              </div>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex items-center gap-2 text-muted"><CheckCircle2 size={14} className="text-accent" /> canciones descargadas</span>
                  <strong className="text-fg">{libraryCount}</strong>
                </div>
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex items-center gap-2 text-muted"><LoaderCircle size={14} className={pendingDownloadCount ? 'animate-spin text-[#FFFFFF]' : 'text-dim'} /> pendientes o en cola</span>
                  <strong className={pendingDownloadCount ? 'text-[#FFFFFF]' : 'text-dim'}>{pendingDownloadCount}</strong>
                </div>
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex items-center gap-2 text-muted"><Search size={14} className={activeSearchCount ? 'animate-spin text-accent' : 'text-dim'} /> búsquedas activas en Soulseek</span>
                  <strong className={activeSearchCount ? 'text-accent' : 'text-dim'}>{activeSearchCount}</strong>
                </div>
                <div className="flex items-center justify-between pl-6 text-[10px] text-dim" style={{ fontFamily: FONT_MONO }}>
                  <span>en cola · {queuedDownloadCount}</span>
                  <span>descargando · {activeDownloadCount}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate(TAB_PATHS.library)}
                className="mt-3 w-full rounded border border-line px-2 py-1.5 text-[10px] text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
              >
                abrir biblioteca
              </button>
            </div>
          </div>
          <AppControls />
          <button
            type="button"
            onClick={() => navigate(TAB_PATHS.settings)}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            title="Configuración"
            aria-label="Configuración"
            className={`btn-icon flex h-9 shrink-0 items-center gap-2 rounded !px-3 text-sm transition-colors ${activeTab === 'settings' ? '!bg-line text-fg shadow-[inset_0_-2px_0_rgb(var(--c-accent))]' : 'text-muted hover:text-fg'}`}
          >
            <Settings size={16} className={activeTab === 'settings' ? 'text-accent' : ''} />
            <span className="hidden xl:inline">Configuración</span>
          </button>
        </div>
      </div>
    </header>
  )
}
