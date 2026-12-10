import { Check, SlidersHorizontal } from 'lucide-react'

const PICK_MODES = [
  ['quality', 'Mejor calidad', 'El resultado con mejor calidad de audio.'],
  ['speed', 'Más rápido', 'El que se descargará más rápido.'],
  ['longest', 'Más largo', 'El de mayor duración.'],
  ['balanced', 'Balanceado', 'Un equilibrio entre calidad y velocidad.'],
]

const FORMATS = [
  ['mp3', 'MP3', 'El más compatible: suena en cualquier aparato.'],
  ['wav', 'WAV', 'Sin pérdida; archivos más grandes.'],
  ['aiff', 'AIFF', 'Sin pérdida; el formato clásico de audio profesional.'],
  ['flac', 'FLAC', 'Sin pérdida y comprimido: calidad de WAV ocupando menos.'],
]

// Mismos formatos que los visibles, más "Cualquiera".
const FORMAT_PREFS = [
  ['any', 'Cualquiera', 'Sin preferencia: se elige solo por el criterio anterior.'],
  ...FORMATS.map(([value, label, desc]) => [value, label, `Prioriza ${label}: ${desc}`]),
]

function Step({ number, title, hint, cols = 'xl:grid-cols-4', children }) {
  return (
    <div className="flex gap-4">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-line text-sm font-semibold text-accent">
        {number}
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="text-base font-semibold text-fg">{title}</h4>
        <div className={`mt-3 grid gap-2.5 sm:grid-cols-2 ${cols}`}>{children}</div>
        {hint && <p className="mt-3 text-sm text-muted">{hint}</p>}
      </div>
    </div>
  )
}

function OptionCard({ active, onClick, title, desc }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-colors ${
        active
          ? 'border-accent/60 bg-accent/10'
          : 'border-line bg-surface hover:border-line-strong'
      }`}
    >
      <span className="flex items-center gap-1.5 text-sm font-semibold text-fg">
        {active && <Check size={15} className="shrink-0 text-accent" />}
        {title}
      </span>
      {desc && <span className="text-xs leading-relaxed text-muted">{desc}</span>}
    </button>
  )
}

/** Preferencias del resultado recomendado; viven dentro de la card de búsqueda. */
export default function RecommendConfig({
  pickMode,
  onPickModeChange,
  formatPref,
  onFormatPrefChange,
  formatFilters,
  onFormatFiltersChange,
}) {
  const toggleFormat = (format) => {
    if (formatFilters.includes(format)) {
      if (formatFilters.length === 1) return
      onFormatFiltersChange(formatFilters.filter((item) => item !== format))
    } else {
      onFormatFiltersChange([...formatFilters, format])
    }
  }

  const mode = PICK_MODES.find(([value]) => value === pickMode) || PICK_MODES[0]

  return (
    <div className="mt-6 border-t border-line pt-6">
      <div className="mb-6 flex items-center gap-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-line text-accent">
          <SlidersHorizontal size={20} />
        </span>
        <div>
          <h3 className="text-lg font-semibold text-fg">Preferencias de resultados</h3>
          <p className="text-sm text-muted">
            Para cada canción marcamos un resultado como <strong className="font-medium text-fg">recomendado</strong>.
            Estos ajustes deciden cuál. Se guardan solos.
          </p>
        </div>
      </div>

      <div className="space-y-7 rounded-2xl border border-line bg-surface p-6">
        <Step number="1" title="¿Qué priorizar al recomendar?" hint={mode[2]}>
          {PICK_MODES.map(([value, label, desc]) => (
            <OptionCard key={value} active={pickMode === value} onClick={() => onPickModeChange(value)} title={label} desc={desc} />
          ))}
        </Step>

        <Step number="2" title="¿Tienes un formato favorito?" cols="xl:grid-cols-5">
          {FORMAT_PREFS.map(([value, label, desc]) => (
            <OptionCard key={value} active={formatPref === value} onClick={() => onFormatPrefChange(value)} title={label} desc={desc} />
          ))}
          <p className="text-sm text-muted sm:col-span-2 xl:col-span-5">
            {formatPref === 'any' ? 'Sin preferencia: se elige solo por el criterio anterior.' : `Si hay un ${FORMAT_PREFS.find(([v]) => v === formatPref)?.[1]}, tendrá prioridad.`}
          </p>
        </Step>

        <Step number="3" title="¿Qué formatos quieres ver?" hint="Los desactivados no aparecen en los resultados ni se recomiendan. Debe quedar al menos uno.">
          {FORMATS.map(([value, label, desc]) => (
            <OptionCard
              key={value}
              active={formatFilters.includes(value)}
              onClick={() => toggleFormat(value)}
              title={label}
              desc={formatFilters.includes(value) ? desc : `Oculto: ${desc}`}
            />
          ))}
        </Step>
      </div>
    </div>
  )
}
