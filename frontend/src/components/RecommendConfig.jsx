import { MIN_BITRATES } from '../utils/storage'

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
      <div className="seg flex min-w-0 max-w-full flex-wrap items-center self-start">{children}</div>
    </div>
  )
}

/** Un botón de un grupo, con el estilo de los selectores segmentados (pestañas del navbar). */
function Option({ active, onClick, title, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className="seg-tab inline-flex items-center gap-1.5"
    >
      {children}
    </button>
  )
}

/** Check propio: círculo con trazo que se dibuja al activarse; apagado, solo un aro tenue. */
function FormatCheck({ on }) {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="7"
        className={`transition-colors duration-200 ${on ? 'fill-accent stroke-accent' : 'fill-transparent stroke-line-strong'}`}
        strokeWidth="1.25"
      />
      <path
        d="M4.6 8.3 7 10.6l4.4-5"
        fill="none"
        className="stroke-sunken"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength="1"
        strokeDasharray="1"
        strokeDashoffset={on ? 0 : 1}
        style={{ transition: 'stroke-dashoffset 260ms ease-out' }}
      />
    </svg>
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
  minBitrate,
  onMinBitrateChange,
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
    <div className="mt-6 border-t border-white/[0.07] pt-5">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-sm font-semibold text-fg">Resultado recomendado</h3>
        <span className="text-xs text-dim">Se guarda automáticamente</span>
      </div>

      <div className="mt-1 divide-y divide-white/[0.06]">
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

        <Row label="Calidad mínima">
          {MIN_BITRATES.map((kbps) => (
            <Option
              key={kbps}
              active={minBitrate === kbps}
              onClick={() => onMinBitrateChange(kbps)}
              title={kbps
                ? `No mostrar ni descargar de Soulseek archivos de menos de ${kbps} kbps o sin kbps conocidos. WAV, AIFF y FLAC siempre valen.`
                : 'Sin mínimo de kbps.'}
            >
              {kbps ? `${kbps} kbps` : 'Cualquiera'}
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
                className={`seg-tab seg-check inline-flex items-center gap-2 ${last ? 'cursor-not-allowed' : ''}`}
              >
                <FormatCheck on={on} />
                {label}
              </button>
            )
          })}
        </Row>
      </div>
    </div>
  )
}
