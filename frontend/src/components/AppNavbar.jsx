import AppControls from './AppControls'
import StatusMenu from './StatusMenu'
import ActivityMenu from './ActivityMenu'
import HScroll from './HScroll'
import PlaylistTabBar from './PlaylistTabBar'
import { AudioLines, Bookmark, Cloud, Disc3, Library, ListMusic, ScrollText, Search, Settings, Youtube } from 'lucide-react'

import { TAB_PATHS } from '../utils/tabs'

const TAB_ICONS = {
  spotify: ListMusic,
  soulseek: Search,
  youtube: Youtube,
  soundcloud: Cloud,
  library: Library,
  folders: Bookmark,
  mixer: Disc3,
  settings: Settings,
  logs: ScrollText,
}


export default function AppNavbar({ activeTab, navigate, libraryCount, queuedDownloadCount, activeSearchCount, activeTransfers = [], onCancelTransfer, statusProps, sectionTabs, activePlaylistKey, sessionMeta, selectPlaylistTab, closePlaylistTab, closeAllPlaylistTabs, refreshPlaylistTab, newPlaylistTab, reorderPlaylistTab }) {
  const tabButton = (tab, label) => {
    const Icon = TAB_ICONS[tab]
    return (
    <button
      key={tab}
      type="button"
      onClick={() => navigate(TAB_PATHS[tab])}
      aria-current={activeTab === tab ? 'page' : undefined}
      className="seg-tab flex shrink-0 items-center gap-2"
    >
      <Icon size={16} className={activeTab === tab ? 'text-accent' : ''} />
      {label}
    </button>
    )
  }

  return (
    <header className="border-b border-line bg-surface px-4 py-2 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {/* Izquierda: título + estado */}
        <div className="flex min-w-0 items-center gap-3">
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
          {statusProps && <StatusMenu {...statusProps} />}
        </div>

        {/* Centro: secciones */}
        <HScroll as="nav" outerClassName="seg order-3 mx-auto max-w-full 2xl:order-none" className="flex items-center" aria-label="Secciones">
          {tabButton('spotify', 'Spotify')}
          {tabButton('soulseek', 'Soulseek')}
          {tabButton('youtube', 'YouTube')}
          {tabButton('soundcloud', 'SoundCloud')}
          <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
          {tabButton('library', 'Biblioteca')}
          {tabButton('folders', 'Carpetas')}
          {tabButton('mixer', 'Mixer')}
          {tabButton('logs', 'Logs')}
        </HScroll>

        {/* Derecha: contadores y configuración */}
        <div className="ml-auto flex min-w-0 items-center justify-end gap-3">
          <ActivityMenu
            transfers={activeTransfers}
            queuedCount={queuedDownloadCount}
            searchCount={activeSearchCount}
            libraryCount={libraryCount}
            onCancelTransfer={onCancelTransfer}
            onOpenLibrary={() => navigate(TAB_PATHS.library)}
          />
          <AppControls />
          <button
            type="button"
            onClick={() => navigate(TAB_PATHS.settings)}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            title="Configuración"
            aria-label="Configuración"
            className="seg-tab flex h-9 shrink-0 items-center gap-2 !px-3"
          >
            <Settings size={16} className={activeTab === 'settings' ? 'text-accent' : ''} />
            <span className="hidden xl:inline">Configuración</span>
          </button>
        </div>
      </div>
      {/* Pestañas de playlists (Spotify, Soulseek, YouTube, SoundCloud) */}
      {sectionTabs && sectionTabs.length > 0 && (
        <div className="mt-2">
          <PlaylistTabBar
            tabs={sectionTabs}
            activeKey={activePlaylistKey}
            meta={sessionMeta}
            onSelect={selectPlaylistTab}
            onClose={closePlaylistTab}
            onCloseAll={closeAllPlaylistTabs}
            onRefresh={refreshPlaylistTab}
            onNew={newPlaylistTab}
            onReorder={reorderPlaylistTab}
          />
        </div>
      )}
    </header>
  )
}
