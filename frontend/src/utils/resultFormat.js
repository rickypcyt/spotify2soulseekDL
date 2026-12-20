import { formatSpeed } from '../constants'
import { extOf } from './resultPicker'

/** «45s», «3m 20s», «1h 5m»: tiempo restante estimado (null si no se sabe). */
export function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const total = Math.ceil(seconds)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const remainingSeconds = total % 60
  if (minutes < 60) return remainingSeconds ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`
}

const LOSSLESS_EXTS = new Set(['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv'])

export function splitPath(fullName) {
  const parts = String(fullName).split(/[\\/]/).filter(Boolean)
  const file = parts.pop() || String(fullName)
  const base = file.replace(/\.[a-z0-9]{2,5}$/i, '') || file
  // Solo las dos últimas carpetas: suelen ser "Artista\Álbum".
  const folder = parts.slice(-2).join(' / ')
  return { base, folder }
}

/** Quita ruido de un nombre de Soulseek: nº de pista, [etiquetas], (año), guiones bajos. */
function cleanName(text) {
  return String(text || '')
    .replace(/_/g, ' ')
    .replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:[^)]*\b(?:flac|mp3|kbps|320|v0|web|vinyl|lossless|24bit|16bit)\b[^)]*)\)/gi, ' ')
    .replace(/^\s*(?:cd\s*\d+\s*)?(?:[a-d]?\d{1,3}(?:[-.]\d{1,3})?)\s*[-._)]?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Artista y título de un archivo de Soulseek, para buscarlo en Spotify.
 * «02. Artista - Canción (X Edit).flac» → { artist: 'Artista', title: 'Canción (X Edit)' };
 * «Artista/Álbum/01 Canción.flac» → { artist: 'Artista', title: 'Canción', artistGuess: true }.
 * ``artistGuess``: el artista sale de una carpeta y puede no ser el real.
 */
export function spotifyGuessFor(fullName) {
  const parts = String(fullName).split(/[\\/]/).filter(Boolean)
  const file = parts.pop() || ''
  const base = cleanName(file.replace(/\.[a-z0-9]{2,5}$/i, ''))
  if (!base) return null
  const pieces = base.split(/\s+-\s+/)
  if (pieces.length >= 2) {
    // «Artista - Título - Remix»: el resto del guion es parte del título (la versión).
    return { artist: pieces[0], title: pieces.slice(1).join(' - '), artistGuess: false }
  }
  // Sin «Artista - Título» en el archivo: el artista suele ser la carpeta de arriba,
  // o lo que va antes del guion en «Artista - Álbum».
  const album = cleanName(parts[parts.length - 1])
  const artist = album.includes(' - ')
    ? album.split(' - ')[0]
    : cleanName(parts[parts.length - 2])
  return { artist, title: base, artistGuess: true }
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

/** «1:05», «12 s»: tiempo transcurrido desde ``since`` (ms). */
export function formatElapsed(since) {
  if (!since) return ''
  const seconds = Math.max(0, Math.round((Date.now() - since) / 1000))
  if (seconds < 60) return `${seconds} s`
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Fase de espera de una transferencia según el estado de slskd. */
export function transferPhase(rawState) {
  const s = String(rawState || '').toLowerCase()
  if (s.includes('queued') && s.includes('locally')) return 'local-queue'
  if (s.includes('queued')) return 'remote-queue'
  if (s.includes('requested')) return 'requested'
  if (s.includes('initializing') || s.includes('connecting') || s.includes('negotiating')) return 'connecting'
  if (s.includes('inprogress') || s.includes('downloading') || s.includes('transferring')) return 'downloading'
  return 'unknown'
}

/** Explica en palabras por qué falló una transferencia (estado + excepción de slskd). */
export function transferFailureReason({ transferState, exception, username, userStatus }) {
  const s = String(transferState || '').toLowerCase()
  const ex = String(exception || '').toLowerCase()
  const who = username || 'el usuario'
  if (userStatus === 'Offline' || s.includes('offline') || ex.includes('offline')) {
    return `${who} se desconectó de Soulseek`
  }
  if (s.includes('rejected') || ex.includes('reject')) {
    if (/queue.*full|too many|limit/.test(ex)) return `${who} lo rechazó: su cola está llena`
    if (/not shared|file not|no such|not found|unavailable/.test(ex)) return `${who} ya no comparte ese archivo`
    if (/banned|not allowed|denied|privileges|friends/.test(ex)) return `${who} no permite descargas a tu usuario (solo amigos o quien comparte)`
    return `${who} rechazó la descarga${exception ? ` (${exception})` : ''}`
  }
  if (s.includes('timedout') || ex.includes('timed out') || ex.includes('timeout')) {
    return `Sin respuesta de ${who}: la conexión caducó (puede que alguno de los dos tenga el puerto cerrado)`
  }
  if (s.includes('cancel')) return 'Cancelada'
  if (s.includes('errored') || s.includes('failed') || exception) {
    return `Fallo en la transferencia con ${who}${exception ? `: ${exception}` : ''}`
  }
  return transferState || 'Error desconocido'
}

export function previewStatusLabel(preview) {
  const rawState = String(preview.transferState || '').toLowerCase()
  const who = preview.username || 'el usuario'
  const elapsed = formatElapsed(preview.waitingSince)
  const time = elapsed ? ` · ${elapsed}` : ''
  const away = preview.userStatus === 'Away' ? ' · usuario ausente' : ''
  if (preview.state === 'encolando') return `pidiendo el archivo a ${who}…`
  const phase = transferPhase(rawState)
  if (phase === 'local-queue') return `en cola en tu PC · esperando un hueco libre${time}`
  if (phase === 'remote-queue') {
    const place = Number.isInteger(preview.placeInQueue) ? preview.placeInQueue : null
    const placeText = place === null ? 'esperando turno' : place === 0 ? 'eres el siguiente' : `puesto ${place}`
    const trend = preview.queueAdvancing ? ' · avanzando' : ''
    return `en la cola de ${who} · ${placeText}${trend}${away}${time}`
  }
  if (phase === 'requested') return `esperando respuesta de ${who}${away}${time}`
  if (phase === 'connecting') return `conectando con ${who}${away}${time}`
  if (['queue', 'pending'].some((state) => rawState.includes(state))) return `en cola${time}`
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

/** Consejo cuando una espera se alarga; vacío si todo va normal. */
export function previewHint(preview) {
  if (preview.state !== 'descargando') return ''
  const waited = preview.waitingSince ? (Date.now() - preview.waitingSince) / 1000 : 0
  const phase = transferPhase(preview.transferState)
  if (phase === 'local-queue') return 'Tu programa ya está bajando otros archivos; este empieza cuando acabe alguno.'
  if (phase === 'connecting' && waited > 20) {
    return 'Tarda en conectar. Si te pasa a menudo, abre el puerto de Soulseek en el router.'
  }
  if (phase === 'remote-queue') {
    if (preview.placeInQueue > 10) return 'Hay mucha gente delante: otra fuente puede ser más rápida.'
    if (waited > 45 && !preview.queueAdvancing) return 'La cola no avanza: si tienes prisa, prueba otra fuente.'
  }
  return ''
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
