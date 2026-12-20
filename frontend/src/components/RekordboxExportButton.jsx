import { Disc3, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'react-toastify'
import { requestJson } from '../api/client'

function ExportedToast({ result }) {
  const reveal = () => {
    requestJson('/api/file/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: 'downloads', path: 'rekordbox.xml' }),
    }).catch((error) => toast.error(error.message))
  }
  const copy = () => {
    navigator.clipboard?.writeText(result.path).then(
      () => toast.info('Ruta copiada'),
      () => toast.error('No se pudo copiar la ruta'),
    )
  }
  return (
    <div className="space-y-1.5 text-sm">
      <p className="font-medium">
        rekordbox.xml listo: {result.tracks} {result.tracks === 1 ? 'canción' : 'canciones'} en {result.playlists} playlists
        {result.skipped ? ` (${result.skipped} en OGG/Opus/AAC no entran: rekordbox no los lee)` : ''}
      </p>
      <p className="break-all text-xs opacity-80">{result.path}</p>
      <p className="text-xs opacity-80">
        En rekordbox (solo la primera vez): Preferencias → Avanzado → Base de datos → rekordbox xml → elige este archivo.
        Luego en el árbol, «rekordbox xml» → clic derecho en la carpeta → Importar.
      </p>
      <div className="flex gap-3 pt-0.5 text-xs">
        <button type="button" onClick={copy} className="underline">Copiar ruta</button>
        <button type="button" onClick={reveal} className="underline">Mostrar en la carpeta</button>
      </div>
    </div>
  )
}

// Genera rekordbox.xml con la colección y las carpetas como playlists. BPM, grid y
// tono no van: los pone rekordbox al analizar.
export default function RekordboxExportButton() {
  const [busy, setBusy] = useState(false)

  const exportXml = async () => {
    setBusy(true)
    try {
      const result = await requestJson('/api/library/rekordbox/export', { method: 'POST' })
      toast.success(<ExportedToast result={result} />, { autoClose: 20000, closeOnClick: false })
    } catch (error) {
      toast.error(`No se pudo exportar a rekordbox: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={exportXml}
      disabled={busy}
      title="Crear rekordbox.xml con la biblioteca y sus playlists para importarlo en rekordbox"
      className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-muted transition-colors hover:bg-line hover:text-fg disabled:opacity-60"
    >
      {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Disc3 size={15} />} Exportar a rekordbox
    </button>
  )
}
