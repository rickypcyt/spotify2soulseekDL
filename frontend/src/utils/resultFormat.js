import { extOf } from './resultPicker'

const LOSSLESS_EXTS = new Set(['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv'])

export function splitPath(fullName) {
  const parts = String(fullName).split(/[\\/]/).filter(Boolean)
  const file = parts.pop() || String(fullName)
  const base = file.replace(/\.[a-z0-9]{2,5}$/i, '') || file
  // Solo las dos últimas carpetas: suelen ser "Artista\Álbum".
  const folder = parts.slice(-2).join(' / ')
  return { base, folder }
}

export function qualityTier(res) {
  const ext = extOf(res)
  const kbps = res.bitrate ? Math.round(res.bitrate / 1000) : null
  if (LOSSLESS_EXTS.has(ext)) {
    const depth = res.bitDepth || res.bit_depth
    const rate = res.sampleRate || res.sample_rate
    const sub = depth && rate ? `${depth}/${Math.round(rate / 100) / 10}` : 'lossless'
    return { sub, label: 'Sin pérdida', text: 'text-accent' }
  }
  if (kbps && kbps >= 256) {
    return { sub: `${kbps}k`, label: `${kbps} kbps`, text: 'text-fg' }
  }
  if (kbps) {
    return { sub: `${kbps}k`, label: `${kbps} kbps · calidad baja`, text: 'text-amber-300' }
  }
  return { sub: '—', label: 'Bitrate desconocido', text: 'text-muted' }
}

export function previewStatusLabel(preview) {
  const rawState = String(preview.transferState || '').toLowerCase()
  if (preview.state === 'encolando' || ['queued', 'queue', 'pending'].some((state) => rawState.includes(state))) {
    return 'en cola · esperando conexión'
  }
  if (['connecting', 'initializing', 'requested', 'negotiating'].some((state) => rawState.includes(state))) {
    return `conectando · ${Math.round(preview.percent || 0)}%`
  }
  if (rawState.includes('downloading') || rawState.includes('transferring')) {
    const speed = preview.transferSpeed ? formatSpeed(preview.transferSpeed) : 'sin velocidad todavía'
    const eta = preview.bytesRemaining && preview.transferSpeed
      ? formatEta(preview.bytesRemaining / preview.transferSpeed)
      : null
    return `descargando ${Math.round(preview.percent || 0)}% · ${speed}${eta ? ` · quedan ${eta}` : ''}`
  }
  if (rawState === 'unknown' || !rawState || rawState === 'starting') {
    return `consultando estado · ${Math.round(preview.percent || 0)}%`
  }
  return `${preview.transferState} · ${Math.round(preview.percent || 0)}%`
}

/** Carpeta remota de un resultado: la ruta sin el nombre del archivo. */
export function remoteDirectoryOf(filename) {
  const text = String(filename || '')
  const cut = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
  return cut > 0 ? text.slice(0, cut) : ''
}

/** Nombre del archivo sin carpeta ni extensión, en minúsculas: sirve para reconocer en la
 *  biblioteca un resultado de Soulseek ya descargado (al guardarse conserva su nombre). */
export function fileStem(path) {
  const name = String(path || '').split(/[\\/]/).pop() || ''
  return name.replace(/\.[a-z0-9]{2,5}$/i, '').trim().toLowerCase()
}
