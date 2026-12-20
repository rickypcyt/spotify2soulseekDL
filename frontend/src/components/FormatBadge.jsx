import { FONT_MONO } from '../constants'

// Un color fijo por formato para reconocerlo de un vistazo. Fondo sólido con
// texto oscuro: se lee igual en cualquier tema. Las clases van completas
// (no se construyen) para que Tailwind las incluya.
const FORMAT_COLORS = {
  flac: 'bg-cyan-400',
  wav: 'bg-blue-400',
  aiff: 'bg-indigo-300',
  aif: 'bg-indigo-300',
  alac: 'bg-teal-300',
  ape: 'bg-violet-300',
  wv: 'bg-violet-300',
  mp3: 'bg-amber-400',
  m4a: 'bg-pink-400',
  aac: 'bg-pink-400',
  ogg: 'bg-lime-400',
  opus: 'bg-fuchsia-400',
  wma: 'bg-orange-400',
}

const FALLBACK_COLOR = 'bg-slate-400'

// Mismo tono en texto/borde, para chips sin rellenar.
const FORMAT_TEXT = {
  flac: 'text-cyan-300 hover:border-cyan-400/60',
  wav: 'text-blue-300 hover:border-blue-400/60',
  aiff: 'text-indigo-300 hover:border-indigo-300/60',
  aif: 'text-indigo-300 hover:border-indigo-300/60',
  alac: 'text-teal-300 hover:border-teal-300/60',
  ape: 'text-violet-300 hover:border-violet-300/60',
  wv: 'text-violet-300 hover:border-violet-300/60',
  mp3: 'text-amber-300 hover:border-amber-400/60',
  m4a: 'text-pink-300 hover:border-pink-400/60',
  aac: 'text-pink-300 hover:border-pink-400/60',
  ogg: 'text-lime-300 hover:border-lime-400/60',
  opus: 'text-fuchsia-300 hover:border-fuchsia-400/60',
  wma: 'text-orange-300 hover:border-orange-400/60',
}

/** Clases de texto + borde al pasar el ratón, en el color del formato. */
export function formatTextColor(ext) {
  const key = String(ext || '').toLowerCase().split('.').pop()
  return FORMAT_TEXT[key] || 'text-slate-300 hover:border-slate-400/60'
}

const SIZES = {
  sm: 'px-1.5 py-px text-[10px]',
  md: 'px-2 py-0.5 text-[12px]',
  lg: 'px-2.5 py-1 text-sm',
}

/** Clase de fondo del formato (``flac``, ``.MP3``, ``song.wav``…). */
export function formatColor(ext) {
  const key = String(ext || '').toLowerCase().split('.').pop()
  return FORMAT_COLORS[key] || FALLBACK_COLOR
}

/** Etiqueta del formato con su color: «FLAC», «MP3»… */
export default function FormatBadge({ ext, size = 'md', className = '', title }) {
  const label = String(ext || '?').split('.').pop().toUpperCase().slice(0, 4) || '?'
  return (
    <span
      className={`inline-flex items-center justify-center rounded font-bold leading-none tracking-wide text-[#0b0b0f] ${formatColor(ext)} ${SIZES[size] || SIZES.md} ${className}`}
      style={{ fontFamily: FONT_MONO }}
      title={title}
    >
      {label}
    </span>
  )
}
