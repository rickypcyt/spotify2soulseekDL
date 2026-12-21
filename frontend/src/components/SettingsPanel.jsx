import { AppWindow, ExternalLink, FolderOpen, KeyRound, Music2, Save, Server } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'react-toastify'
import { requestJson } from '../api/client'
import { FONT_MONO } from '../constants'

const INPUT = 'mt-1.5 w-full rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70'

function Section({ icon: Icon, title, description, children }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-line text-accent">
          <Icon size={19} />
        </span>
        <div>
          <h3 className="text-base font-semibold text-fg">{title}</h3>
          {description && <p className="text-sm text-muted">{description}</p>}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">{children}</div>
    </section>
  )
}

function Field({ label, hint, wide = false, children }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label className="block text-sm font-medium text-fg">
        {label}
        {children}
      </label>
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  )
}

/** «Iniciar con Windows» (solo en el programa instalado). */
function AutostartSetting() {
  const [state, setState] = useState(null) // { available, enabled }
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    requestJson('/api/app/autostart').then(setState).catch(() => setState({ available: false, enabled: false }))
  }, [])

  if (!state?.available) return null
  const toggle = async () => {
    setBusy(true)
    try {
      setState(await requestJson('/api/app/autostart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !state.enabled }),
      }))
    } catch (err) {
      toast.error(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <label className="flex cursor-pointer items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-line text-accent">
          <AppWindow size={19} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-fg">Iniciar con Windows</span>
          <span className="block text-sm text-muted">Al encender el PC, el programa se abre minimizado en la barra de tareas.</span>
        </span>
        <input type="checkbox" checked={state.enabled} disabled={busy} onChange={toggle} className="h-5 w-5 accent-[rgb(var(--c-accent))]" />
      </label>
    </section>
  )
}

/** Ventana propia o solo servidor (se aplica al reiniciar el programa). */
function ModeSetting() {
  const [state, setState] = useState(null) // { available, mode }
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    requestJson('/api/app/mode').then(setState).catch(() => setState({ available: false }))
  }, [])

  if (!state?.available) return null
  const choose = async (mode) => {
    if (mode === state.mode) return
    try {
      setState(await requestJson('/api/app/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      }))
      setSaved(true)
    } catch (err) {
      toast.error(err.message)
    }
  }
  const option = (mode, title, text) => (
    <button
      type="button"
      onClick={() => choose(mode)}
      aria-pressed={state.mode === mode}
      className={`btn-icon flex-1 rounded-lg border !p-3 text-left transition-colors ${state.mode === mode ? '!border-accent !bg-accent/10' : '!border-line hover:!bg-surface-2'}`}
    >
      <span className={`block text-sm font-semibold ${state.mode === mode ? 'text-accent' : 'text-fg'}`}>{title}</span>
      <span className="mt-0.5 block text-xs text-muted">{text}</span>
    </button>
  )
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <h3 className="text-base font-semibold text-fg">Cómo se abre el programa</h3>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        {option('window', 'Ventana propia', 'Aparece en la barra de tareas; cerrarla cierra el programa.')}
        {option('server', 'Solo servidor', 'Sin ventana; lo usas desde el navegador en la web (/app).')}
      </div>
      {saved && <p className="mt-2 text-xs text-accent-2">Guardado. Se aplica la próxima vez que abras el programa (o con ⏻ → Reiniciar programa).</p>}
    </section>
  )
}

export default function SettingsPanel({ config, onChange, onSave, saving }) {
  const update = (key, value) => onChange((current) => ({ ...current, [key]: value }))

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        onSave()
      }}
    >
      <AutostartSetting />
      <ModeSetting />

      <Section icon={Music2} title="Spotify" description="Para leer tus playlists. Los secretos se guardan en el almacén seguro del sistema.">
        <Field label="Client ID">
          <input
            value={config.spotify_client_id || ''}
            onChange={(event) => update('spotify_client_id', event.target.value)}
            className={INPUT}
            style={{ fontFamily: FONT_MONO }}
          />
        </Field>
        <Field label="Client Secret" hint={config.spotify_client_secret_configured ? 'Guardado. Escribe para cambiarlo.' : undefined}>
          <input
            type="password"
            placeholder={config.spotify_client_secret_configured ? 'guardado' : ''}
            value={config.spotify_client_secret || ''}
            onChange={(event) => update('spotify_client_secret', event.target.value)}
            className={INPUT}
          />
        </Field>
        <details className="sm:col-span-2 rounded-lg border border-line bg-sunken p-4">
          <summary className="cursor-pointer text-sm font-medium text-fg">¿Cómo consigo estas credenciales?</summary>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted">
            <li>
              Abre{' '}
              <a href="https://developer.spotify.com/documentation/web-api/concepts/apps" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent underline-offset-2 hover:underline">
                developer.spotify.com <ExternalLink size={12} />
              </a>{' '}
              e inicia sesión.
            </li>
            <li>Crea una aplicación y copia el <strong className="text-fg">Client ID</strong>.</li>
            <li>En la aplicación, abre <strong className="text-fg">Settings</strong> y copia el <strong className="text-fg">Client Secret</strong>.</li>
            <li>Agrega esta Redirect URI exactamente como está escrita:</li>
          </ol>
          <code className="mt-2 block rounded-lg border border-line bg-surface px-3 py-2 text-xs text-fg" style={{ fontFamily: FONT_MONO }}>
            http://127.0.0.1:8080/callback
          </code>
          <p className="mt-3 text-xs text-muted">Después de guardar, pulsa <strong className="text-fg">Conectar Spotify</strong> para autorizar tus playlists.</p>
        </details>
      </Section>

      <Section icon={Server} title="slskd" description="El motor que conecta con Soulseek. La app lo arranca sola en 127.0.0.1:5030.">
        <Field label="API key de slskd" hint={config.slskd_api_key_configured ? 'Guardada. Escribe para cambiarla.' : undefined}>
          <input
            type="password"
            placeholder={config.slskd_api_key_configured ? 'guardada' : ''}
            value={config.slskd_api_key || ''}
            onChange={(event) => update('slskd_api_key', event.target.value)}
            className={INPUT}
          />
        </Field>
        <Field label="Ruta de slskd.exe" hint="Déjalo vacío para usar el que trae la app. Cámbialo solo si tienes uno propio.">
          <input
            value={config.slskd_path || ''}
            onChange={(event) => update('slskd_path', event.target.value)}
            placeholder="C:\ruta\a\slskd.exe"
            className={INPUT}
            style={{ fontFamily: FONT_MONO }}
          />
        </Field>
      </Section>

      <Section icon={FolderOpen} title="Descargas" description="Dónde se guardan las canciones y cuántas bajan a la vez.">
        <Field label="Carpeta de descargas" wide>
          <input
            value={config.downloads_dir || ''}
            onChange={(event) => update('downloads_dir', event.target.value)}
            placeholder="C:\Users\...\Music"
            className={INPUT}
            style={{ fontFamily: FONT_MONO }}
          />
        </Field>
        <Field label="Carpeta compartida en Soulseek" wide hint="Cualquier usuario de Soulseek podrá verla y descargarla. Muchos no te dejan descargar si no compartes nada. Vacío = no compartir.">
          <input
            value={config.shared_dir || ''}
            onChange={(event) => update('shared_dir', event.target.value)}
            placeholder="C:\Users\...\Music\Soulseek Downloads\FGM"
            className={INPUT}
            style={{ fontFamily: FONT_MONO }}
          />
        </Field>
        <Field label="Descargas simultáneas" hint="Limita las transferencias que inicia la app; slskd puede mantener otras en cola.">
          <select
            value={config.download_concurrency || 4}
            onChange={(event) => update('download_concurrency', Number(event.target.value))}
            className={INPUT}
          >
            {[1, 2, 4, 6, 8].map((value) => <option key={value} value={value}>{value} a la vez</option>)}
          </select>
        </Field>
      </Section>

      <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-sm text-muted">
          <KeyRound size={15} className="shrink-0 text-accent" />
          Los secretos no se vuelven a mostrar una vez guardados.
        </p>
        <button
          type="submit"
          disabled={saving}
          className="btn-primary px-6"
        >
          <Save size={16} />
          {saving ? 'Guardando…' : 'Guardar configuración'}
        </button>
      </div>
    </form>
  )
}
