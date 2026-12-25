import { useState } from 'react'
import { useConfirm } from './ConfirmDialog.jsx'
import HScroll from './HScroll'
import { isImportUrl } from '../utils/listImport'
import { LoaderCircle, Plus, RefreshCw, Trash2, X } from 'lucide-react'

const FONT_MONO = "'IBM Plex Mono', 'SFMono-Regular', Menlo, monospace"

export default function PlaylistTabBar({ tabs, activeKey, meta = {}, onSelect, onClose, onCloseAll, onRefresh, onNew, onReorder }) {
  const confirm = useConfirm()
  const [draggedKey, setDraggedKey] = useState(null)
  const [dragOverKey, setDragOverKey] = useState(null)

  if (tabs.length === 0) return null

  const handleDragStart = (e, key) => {
    setDraggedKey(key)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', key)
  }

  const handleDragOver = (e, key) => {
    e.preventDefault()
    if (key !== draggedKey) {
      setDragOverKey(key)
    }
  }

  const handleDragEnd = () => {
    setDraggedKey(null)
    setDragOverKey(null)
  }

  const handleDrop = (e, targetKey) => {
    e.preventDefault()
    if (draggedKey && targetKey && draggedKey !== targetKey && onReorder) {
      onReorder(draggedKey, targetKey)
    }
    setDraggedKey(null)
    setDragOverKey(null)
  }

  return (
    <HScroll
      outerClassName="seg mt-2"
      className="flex items-center"
      role="tablist"
      aria-label="Playlists abiertas"
    >
      {tabs.map((tab, index) => {
        const isActive = tab.key === activeKey
        const info = meta[tab.key] || {}
        // En Soulseek el título es siempre el texto buscado (la pestaña se identifica por él).
        const label = tab.provider === 'soulseek' ? tab.url : (info.name || tab.name || tab.url)
        const busy = Boolean(info.loading)
        const activity = (info.queued || 0) + (info.active || 0) + (info.searches || 0)
        const isDragging = draggedKey === tab.key
        const isDragOver = dragOverKey === tab.key

        return (
          <div
            key={tab.key}
            role="tab"
            aria-selected={isActive}
            draggable
            onDragStart={(e) => handleDragStart(e, tab.key)}
            onDragOver={(e) => handleDragOver(e, tab.key)}
            onDragEnd={handleDragEnd}
            onDrop={(e) => handleDrop(e, tab.key)}
            className={`seg-tab group flex shrink-0 cursor-pointer items-center gap-2.5 !py-1.5 !pr-1.5 ${
              isDragging ? 'opacity-50' : ''
            } ${isDragOver ? 'border-accent' : ''}`}
            onClick={() => onSelect(tab.key)}
            // Click con la rueda (botón central) cierra la pestaña, como en el navegador.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault() // evita el autoscroll
            }}
            onAuxClick={(event) => {
              if (event.button !== 1) return
              event.preventDefault()
              event.stopPropagation()
              onClose(tab.key)
            }}
            title={isImportUrl(tab.url) ? label : tab.url}
          >
            {busy
              ? <LoaderCircle size={15} className="shrink-0 animate-spin text-accent" />
              : activity > 0
                ? <LoaderCircle size={15} className="shrink-0 animate-spin text-muted" />
                : null}
            <span style={{ fontFamily: FONT_MONO }}>
              {label}
            </span>
            {typeof info.trackCount === 'number' && info.trackCount > 0 && (
              <span className="shrink-0 rounded-full border border-line-strong px-2 py-0.5 text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
                {info.trackCount}
              </span>
            )}
            {/* Una lista importada no tiene origen desde el que refrescarse. */}
            {!isImportUrl(tab.url) && (
              <button
                type="button"
                title="Refrescar playlist"
                aria-label={`Refrescar ${label}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onRefresh(tab.key)
                }}
                className="btn-icon flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-line-strong hover:text-[#FFFFFF]"
              >
                <RefreshCw size={14} />
              </button>
            )}
            <button
              type="button"
              title="Cerrar pestaña"
              aria-label={`Cerrar ${label}`}
              onClick={(event) => {
                event.stopPropagation()
                onClose(tab.key)
              }}
              className="btn-icon flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-line-strong hover:text-[#FFFFFF]"
            >
              <X size={14} />
            </button>
          </div>
        )
      })}
      {onNew && (
        <button
          type="button"
          onClick={onNew}
          title="Nueva pestaña"
          aria-label="Nueva pestaña"
          aria-selected={!activeKey}
          className="seg-tab flex h-9 w-9 shrink-0 items-center justify-center !p-0"
        >
          <Plus size={18} />
        </button>
      )}
      {onCloseAll && tabs.length > 1 && (
        <button
          type="button"
          onClick={async () => {
            if (await confirm(`¿Cerrar las ${tabs.length} pestañas? Se borra su estado guardado.`, { title: 'Cerrar pestañas', confirmLabel: 'Cerrar todas' })) onCloseAll()
          }}
          title="Cerrar todas las pestañas y limpiar su estado guardado"
          className="btn-icon ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[0.625rem] !px-3.5 !py-1.5 text-sm text-muted transition-colors hover:text-red-300"
        >
          <Trash2 size={15} />
          Cerrar todas
        </button>
      )}
    </HScroll>
  )
}
