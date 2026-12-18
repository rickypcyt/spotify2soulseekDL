import { Check } from 'lucide-react'

const PICK_MODES = [
  ['quality', 'Calidad', 'El resultado con mejor calidad de audio.'],
  ['speed', 'Velocidad', 'El que se descargará más rápido.'],
  ['longest', 'Duración', 'El de mayor duración (versiones extendidas).'],
  ['balanced', 'Equilibrado', 'Un equilibrio entre calidad y velocidad.'],
]

const FORMATS = [
  ['mp3', 'MP3', 'El más compatible.'],
  ['wav', 'WAV', 'Sin pérdida; archivos grandes.'],
  ['aiff', 'AIFF', 'Sin pérdida; el clásico para DJ.'],
  ['flac', 'FLAC', 'Sin pérdida y comprimido.'],
]

const FORMAT_PREFS = [['any', 'Cualquiera', 'Sin preferencia de formato.'], ...FORMATS]

function Row({ label, children }) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-6">
      <span className="w-40 shrink-0 text-sm text-muted">{label}</span>
      <div className="flex min-w-0 flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

/** Un botón de un grupo: activo = relleno claro; inactivo = solo borde. */
function Option({ active, onClick, title, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className="seg-option inline-flex items-center gap-1.5 rounded"
    >
      {children}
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

  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-sm font-semibold text-fg">Resultado recomendado</h3>
        <span className="text-xs text-dim">Se guarda automáticamente</span>
      </div>

      <div className="mt-1 divide-y divide-line">
        <Row label="Priorizar">
          {PICK_MODES.map(([value, label, desc]) => (
            <Option key={value} active={pickMode === value} onClick={() => onPickModeChange(value)} title={desc}>
              {label}
            </Option>
          ))}
        </Row>

        <Row label="Formato preferido">
          {FORMAT_PREFS.map(([value, label, desc]) => (
            <Option key={value} active={formatPref === value} onClick={() => onFormatPrefChange(value)} title={desc}>
              {label}
            </Option>
          ))}
        </Row>

        <Row label="Mostrar formatos">
          {FORMATS.map(([value, label, desc]) => {
            const on = formatFilters.includes(value)
            const last = on && formatFilters.length === 1
            return (
              <button
                key={value}
                type="button"
                onClick={() => toggleFormat(value)}
                aria-pressed={on}
                title={last ? 'Debe quedar al menos un formato' : `${on ? 'Ocultar' : 'Mostrar'} ${label}. ${desc}`}
                className={`seg-option seg-toggle inline-flex items-center gap-1.5 rounded ${last ? 'cursor-not-allowed' : ''}`}
              >
                <span
                  className={`flex h-3.5 w-3.5 items-center justify-center rounded-sm border ${
                    on ? 'border-accent bg-accent text-bg' : 'border-line-strong'
                  }`}
                >
                  {on && <Check size={10} strokeWidth={3} />}
                </span>
                {label}
              </button>
            )
          })}
        </Row>
      </div>
    </div>
  )
}
