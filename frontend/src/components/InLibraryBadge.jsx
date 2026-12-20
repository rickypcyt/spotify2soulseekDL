import { CheckCircle2 } from 'lucide-react'

/** Etiqueta «En tu biblioteca»: el archivo ya está descargado. */
export default function InLibraryBadge({ className = '' }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded border border-emerald-400/40 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300 ${className}`}
      title="Ya tienes un archivo con este nombre en la biblioteca"
    >
      <CheckCircle2 size={11} /> En tu biblioteca
    </span>
  )
}
