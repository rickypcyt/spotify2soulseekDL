# Spotify → Soulseek

Aplicación web local para convertir una fuente de Spotify en búsquedas de Soulseek, revisar resultados y administrar una biblioteca de audio descargada.

El proyecto está diseñado para ejecutarse en el equipo del usuario. El backend, la interfaz, la base de datos, `slskd` y los archivos descargados permanecen bajo control local.

> La aplicación no está afiliada a Spotify ni a Soulseek. Descarga y conserva únicamente contenido que tengas derecho a utilizar.

## Funcionalidades

### Buscar

- **Spotify**: playlists, álbumes, artistas y canciones por enlace, o tus propias playlists iniciando sesión. Cada fuente se abre en su propia pestaña y conserva su progreso.
- **Playlists de YouTube y SoundCloud**: pega el enlace y se abren como una playlist más, sin credenciales. Cada canción (o todas las seleccionadas) se busca en Soulseek o se baja directamente con `yt-dlp`.
- **Importar lista (sin Spotify)**: pega una canción por línea (`Artista - Canción`) o carga un CSV exportado de otro servicio (Exportify, TuneMyMusic, Soundiiz…) con columnas de título y artista. Se abre como una playlist más y no necesita credenciales de Spotify.
- **Soulseek directo**: búsqueda por texto sin pasar por Spotify; las pestañas se titulan con lo buscado.
- **YouTube y SoundCloud**: para lo que no está en Soulseek: el mejor audio disponible, convertido a AIFF 16 bits · 44,1 kHz con tags y portada, listo para mixers y CDJ. La búsqueda en YouTube tarda 1-2 s (lee la página de resultados y solo recurre a `yt-dlp` si falla).
- **Bandcamp**: busca temas y álbumes, escúchalos con el reproductor oficial de Bandcamp y ábrelos allí para comprarlos en calidad completa. Solo búsqueda y escucha: Bandcamp no permite la descarga automática.
- **Carpetas de usuarios**: abrir la carpeta de la que viene un archivo, guardarla y volver a ella para escuchar o descargar más.

### Elegir el archivo correcto

- **Mejor resultado automático**: sin duplicados, comprobando duración y título, con ranking por calidad, velocidad o equilibrado, y las mejores fuentes destacadas.
- **Calidad mínima**: 128, 192, 256 o 320 kbps; lo que no llegue no se muestra ni se descarga de Soulseek (WAV, AIFF y FLAC siempre valen).
- **Filtros de formato**: MP3, WAV, AIFF y FLAC, cada uno con su color.
- **Preview antes de guardar**: varios a la vez, con estado en vivo (en cola, conectando, descargando, usuario offline…).
- **Comprobar en Spotify**: un botón busca el archivo en Spotify por artista y título y abre el embed para comparar.

### Descargar en lote

- **Descargas por lotes con fallback**: playlists enteras; si una fuente falla, se prueba la siguiente.
- **Revisión rápida**: repasar las descargas una a una con el teclado (Enter = guardar, Supr = eliminar, → = después).
- **Transferencias en vivo** y riel verde en las pistas ya descargadas.

### Biblioteca para DJs

- **Playlists como carpetas**, también unas dentro de otras: crear, renombrar, reordenar, borrar y mover carpetas y pistas; los archivos siguen siendo archivos normales.
- **Reproductor integrado**: barra estilo Spotify con shuffle; play directo desde la portada de cada playlist. Si mueves o renombras la canción que suena, sigue sonando sin cortes.
- **Onda con colores por frecuencia**: encima del reproductor, a todo el ancho, al estilo RGB de los programas de DJ (rojo graves, verde medios, azul agudos). Clic o arrastre para saltar. Se analiza en segundo plano (FFT en un Web Worker) sin cortar la música, y se guarda en la base de datos: cada canción se analiza una sola vez.
- **Mixer de dos decks**: carga pistas desde la biblioteca en dos decks con EQ de 3 bandas, volumen, crossfader, cue, sincronía de BPM y ondas completa y con zoom.
- **Exportar a rekordbox**: genera un `rekordbox.xml` con tus tags y tus carpetas como playlists, para importarlo en rekordbox.
- **Buscador global** en toda la biblioteca, con formato, BPM y origen en Soulseek de cada pista.
- **BPM**: desde Deezer o analizando el audio; corregir mitad/doble, escribirlo a mano o tap tempo.
- **Corrector de metadata**: completa título, artista, álbum y portada desde Spotify, con vista previa de los cambios.
- **Portadas**: elegir e incrustar artwork en MP3, FLAC, M4A/MP4 y OGG/Opus; lightbox a tamaño completo.

### Además

- Todo corre en tu PC; las contraseñas se guardan en el almacén de credenciales de Windows.
- Auto-actualización con un clic.
- Comprobación de conexión con la red de Soulseek y visor de logs.
- Ventana propia (WebView2) o navegador, con icono en la bandeja del sistema e inicio con Windows opcional. F11 pone la ventana en pantalla completa.
- Diseño responsive: en pantallas medianas las listas van en una sola columna.

## Uso (Windows)

1. Entra en <https://spotify2soulseek-dl.vercel.app/> y pulsa **Descargar (ZIP)**.
2. Descomprime el ZIP en una carpeta fija (por ejemplo, Documentos) y abre `spotify2soulseek.exe`. Si Windows muestra «Windows protegió tu PC», pulsa «Más información» → «Ejecutar de todas formas».
3. Se abre la web ya conectada. La app vive en la **bandeja del sistema** (junto al reloj): desde ahí se abre, se activa el inicio con Windows, se ve el registro o se cierra.

**Solo se descarga una vez.** Al abrirse, la app registra el protocolo `spotify2soulseek://` en Windows (para tu usuario, sin administrador), así que las próximas veces basta con pulsar **Abrir spotify2soulseek** en la web. Si mueves la carpeta, abre el exe a mano una vez y se vuelve a registrar. Las versiones nuevas se instalan solas (auto-actualización).

¿Prefieres un instalador con acceso directo y desinstalador? Está en el mismo release: `spotify2soulseek-setup.exe`.

El paquete pesa pocos MB: `slskd` se descarga en el primer arranque, y ffmpeg, yt-dlp y deno la primera vez que usas YouTube, SoundCloud o la conversión a FLAC.

## Desarrollo: instalación paso a paso (Windows)

Solo necesitas Windows 10/11 con PowerShell y `winget` (App Installer, incluido en la mayoría de instalaciones de Windows). El script instala automáticamente Python 3.13, Node.js y `slskd` si faltan.

### 1. Abrir una terminal

Pulsa la tecla **Windows**, escribe `PowerShell` y pulsa **Enter**. No hace falta ejecutarla como administrador.

### 2. Elegir dónde instalar

Por ejemplo, en la carpeta Documentos:

```powershell
cd Documents
```

### 3. Descargar el proyecto

Con `git` instalado:

```powershell
git clone https://github.com/rickypcyt/spotify2soulseekDL.git
cd spotify2soulseekDL
```

Sin `git`, este bloque descarga el ZIP y lo descomprime (todo desde PowerShell):

```powershell
Invoke-WebRequest -Uri "https://github.com/rickypcyt/spotify2soulseekDL/archive/refs/heads/main.zip" -OutFile "soulseek.zip"
Expand-Archive soulseek.zip -DestinationPath .
cd spotify2soulseekDL-main
```

### 4. Ejecutar

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\dev.ps1      # desarrollo: corre desde fuente, arranque rápido
.\build.ps1    # build final: genera dist\spotify2soulseek.exe
```

`Set-ExecutionPolicy` solo es necesario en cada terminal nueva para permitir ejecutar el script.

En la primera ejecución, `build.ps1`:

1. Comprueba si existen Python 3.13 y Node.js; si faltan, pregunta si quieres instalarlos automáticamente con `winget`.
2. Instala las dependencias de Python (`config/requirements.txt`).
3. Descarga `slskd` y lo empaqueta junto a la aplicación.
4. Genera el ejecutable `dist\spotify2soulseek\spotify2soulseek.exe` con PyInstaller.

La interfaz no va dentro del exe: es la web publicada en Vercel (ver [Versión web](#versión-web)). Node.js solo hace falta para `dev.ps1`.

La primera vez puede tardar varios minutos (descargas y empaquetado). Las siguientes ejecuciones solo recompilan lo que haya cambiado.

### 5. Qué debería pasar

Al terminar, `spotify2soulseek.exe` abre una **consola con los logs** de la aplicación y el navegador se abre automáticamente en la web, ya conectada a tu PC:

```text
https://spotify2soulseek-dl.vercel.app/
```

**Cerrar la consola detiene el programa.** Cuando se ejecuta como `.exe`, los logs también se guardan en `data/spotify2soulseek.log` junto al ejecutable.

Para volver a abrir la app más tarde puedes:

- Ejecutar `.\dev.ps1` otra vez, o
- Hacer doble clic en `dist\spotify2soulseek.exe`.

### 6. Configuración inicial

Crea una aplicación en el [dashboard de Spotify Developer](https://developer.spotify.com/dashboard) y registra esta Redirect URI:

```text
http://127.0.0.1:8080/callback
```

Después, dentro de la aplicación, abre **Settings** y completa:

- Spotify Client ID.
- Spotify Client Secret.
- Redirect URI.
- Usuario de Soulseek.
- Contraseña de Soulseek.
- Carpeta local de descargas.

La URL interna habitual de `slskd` es `http://127.0.0.1:5030`; su API key se genera y administra internamente, no hace falta editar `slskd.yml`.

### Scripts

```powershell
.\dev.ps1           # desde fuente, misma base de datos que el exe (dist/data)
.\build.ps1         # empaqueta el exe (no lo abre)
.\build.ps1 -Force  # reinstala dependencias y recompila todo
```

Con `-SkipBuild` no se compila el frontend ni se empaqueta: el backend corre directamente con `py -3.13 -m backend.spotify_web` y sirve el último `frontend/dist` disponible. Usa la misma base de datos que el exe (`dist/data`), así que la configuración y la biblioteca se comparten entre ambos modos. Si nunca se ha compilado el frontend, se compila una única vez.

## Versión web

Hay dos formas de usar la interfaz:

| | Dónde | Para qué |
|---|---|---|
| **Release** | <https://spotify2soulseek-dl.vercel.app/> | Usuarios: la web pública + el exe como motor en el PC |
| **Dev interna** | `http://localhost:5317` (`.\dev.ps1`) | Desarrollo: Vite con hot reload y backend desde fuente |

El exe no trae interfaz propia: si alguien abre `http://127.0.0.1:5000`, lo redirige a la web.
Soulseek no puede funcionar dentro de un navegador, así que la web se conecta al servidor que corre en tu PC:

1. Si la web no encuentra el programa, ofrece **Descargar (ZIP)**; si ya se conectó antes en ese navegador, **Abrir spotify2soulseek** (protocolo `spotify2soulseek://`).
2. Al ejecutar `spotify2soulseek.exe`, se abre la web ya emparejada con tu servidor.
3. Si abres la web por tu cuenta y el servidor está corriendo, pulsa **Conectar** y acepta el aviso que aparece en el PC.

Seguridad: la API local solo acepta peticiones de otras webs si vienen del dominio de la interfaz publicada **y** llevan el token de emparejamiento (`data/agent_token`; bórralo para revocar el acceso). También rechaza cabeceras `Host` que no sean locales, para evitar *DNS rebinding*.

Variables de entorno:

| Variable | Uso |
|---|---|
| `SOULSEEK_WEB_URL` | URL de la interfaz web (por defecto, la de Vercel). |
| `SOULSEEK_WEB_ORIGINS` | Orígenes extra permitidos, separados por comas. |

Compatibilidad: la web no compara la versión del exe sino `AGENT_API_VERSION` (`backend/agent_access.py`), que solo se sube cuando cambia la API de forma incompatible (junto con `REQUIRED_AGENT_API` en `AgentGate.jsx`). Así da igual si Vercel publica antes de que termine el release. El botón de descarga usa siempre `releases/latest`.

Despliegue en Vercel: proyecto con Root Directory `frontend` (framework Vite). Cada push a `main` la publica. Al construir en Vercel (`VERCEL=1`), `vite.config.js` activa el modo web (`VITE_API_BASE=http://127.0.0.1:5000`); `frontend/vercel.json` redirige las rutas de la SPA a `index.html`.

## Actualizaciones

El ejecutable puede consultar GitHub Releases y actualizarse a sí mismo desde la terminal:

```powershell
dist\spotify2soulseek.exe --version        # versión actual
dist\spotify2soulseek.exe --check-update   # consulta si hay una versión más nueva
dist\spotify2soulseek.exe --update         # descarga e instala la última versión y reinicia
```

Al arrancar, la app comprueba en segundo plano si hay una versión más nueva en GitHub. En el exe empaquetado muestra una **ventana de Windows** preguntando si quieres instalarla; si aceptas, se descarga, se instala y la app se reinicia sola. Si respondes que no, esa versión no se vuelve a preguntar. El check se desactiva con `--no-update-check` o `SOULSEEK_NO_UPDATE_CHECK=1`. En modo desarrollo (`python -m backend.spotify_web --update`) la descarga reemplaza la carpeta `dist/spotify2soulseek/`. Los releases se publican como `spotify2soulseek-windows.zip` (la carpeta completa de la app).

Los releases son automáticos: **cada push a `main` publica una versión nueva** (el workflow `.github/workflows/release.yml` toma el último tag y sube el último número, p. ej. v1.9.0 → v1.9.1), así que la app instalada siempre ofrece la última. Los pushes que solo cambian `*.md` no publican nada. Las versiones siguen el esquema `1.X.Y`: el `1` no cambia, `X` es una actualización grande y se sube a mano en `APP_VERSION` de `backend/version.py` (1.9.0 → 1.10.0; se usa como mínimo), e `Y` la sube el workflow en cada push. El exe lleva `APP_VERSION` igual al tag. También se puede publicar un tag concreto pusheándolo (`git tag v2.1.0 && git push origin v2.1.0`) o desde *Actions → Release*.

La misma consulta está disponible vía API local: `GET /api/update/check` y `POST /api/update` (esta última solo en el exe empaquetado).

## Por qué existe

El objetivo del proyecto es resolver un flujo concreto:

1. Partir de una playlist, álbum, artista o canción de Spotify.
2. Convertir sus metadatos en consultas de búsqueda.
3. Buscar esas consultas en Soulseek mediante `slskd`.
4. Revisar manualmente los resultados antes de descargar.
5. Guardar, organizar y reproducir los archivos desde una biblioteca local.

La aplicación separa la función de Spotify —metadatos, playlists y portadas opcionales— de la función de Soulseek —búsqueda y transferencia de archivos—. La decisión final de qué archivo descargar queda en manos del usuario.

## Stack técnico

### Backend

- Python 3.13.
- Flask 3: API HTTP local y servidor de archivos estáticos del frontend.
- `requests`: comunicación con la API HTTP de `slskd` y descargas controladas de imágenes.
- Spotipy: acceso a la Web API de Spotify y flujo OAuth.
- `keyring`: almacenamiento de secretos fuera de archivos de texto siempre que el sistema lo permita.
- Mutagen: lectura y escritura de artwork embebido en MP3, FLAC, M4A/MP4 y OGG/Opus.
- `yt-dlp`: descargas de YouTube y SoundCloud.
- `curl_cffi`: búsqueda en Bandcamp (su CDN bloquea los clientes HTTP normales).
- SQLite: persistencia local de preferencias, estados, biblioteca, historial y caché.

### Frontend

- React 19.
- Vite 8.
- Tailwind CSS 3.
- `lucide-react`: iconos de la interfaz.
- `react-toastify`: notificaciones de estado.
- Oxlint: validación del código JavaScript/JSX.

### Servicios externos/locales

- Spotify Web API: lectura de metadatos y playlists autorizadas.
- Soulseek: red de búsqueda y transferencia.
- [`slskd`](https://github.com/slskd/slskd): daemon/API local que conecta la aplicación con Soulseek.

## Arquitectura

```text
┌──────────────────────┐
│ Navegador             │
│ React + Vite build    │
└──────────┬───────────┘
           │ HTTP /api/*
           ▼
┌──────────────────────┐
│ Flask                 │
│ backend/app.py        │
│ blueprints + runtime  │
└──────┬───────┬───────┘
       │       │
       │       ├── SQLite / keyring / filesystem
       │       │
       │       └── Spotify Web API
       │
       ▼
┌──────────────────────┐
│ slskd                 │
│ API local :5030       │
└──────────┬───────────┘
           ▼
      Red Soulseek
```

Flask sirve el build de `frontend/dist` y registra los blueprints de la API. El estado compartido de la aplicación se agrupa en `RuntimeState`, que compone el cliente de `slskd`, la configuración local, el servicio de Spotify, el logger y el servicio de biblioteca.

## Requisitos

- Windows 10/11.
- PowerShell.
- `winget` (App Installer) para que los scripts instalen automáticamente Python 3.13 y Node.js si faltan; también pueden instalarse manualmente.
- `git` para clonar el repositorio (opcional: se puede descargar como ZIP).
- Opcional: Spotify Premium y una app de Spotify Developer para cargar enlaces y playlists de Spotify (Spotify exige Premium al dueño de la app). Sin Premium puedes cargar playlists de YouTube y SoundCloud, importar listas (texto o CSV), buscar en Soulseek y usar YouTube, SoundCloud y Bandcamp.
- Cuenta de Soulseek para realizar búsquedas y descargas.

## Workflow técnico

### 1. Carga de fuente

El frontend envía la fuente a:

```http
POST /api/preview
```

El backend distingue entre:

- URL de playlist de Spotify.
- URL de álbum.
- URL de artista.
- URL de canción.
- URL de playlist de YouTube o set de SoundCloud (`backend/external_playlist.py`).
- Texto libre para buscar directamente en Soulseek.

Para Spotify, el backend ejecuta `backend/spotify_to_csv.py` mediante `backend/spotify_service.py`. El resultado se normaliza como una lista de tracks con:

- Nombre.
- Artistas.
- Álbum.
- Duración.
- URL de Spotify.
- Preview de Spotify, si existe.
- Consulta de Soulseek.
- URL de portada, si Spotify la proporciona.

### 2. Creación de búsquedas

Cada búsqueda se crea mediante:

```http
POST /api/search_soulseek
```

El backend genera un identificador, limita la cantidad de búsquedas simultáneas y llama a:

```http
POST http://127.0.0.1:5030/api/v0/searches
```

El frontend consulta periódicamente el estado mediante:

```http
GET /api/search_soulseek/<search_id>
```

Las respuestas se normalizan para mostrar usuarios, archivos, tamaños, bitrate, extensión y velocidad.

La aplicación utiliza `isComplete` y los estados terminales de `slskd` para distinguir una búsqueda activa de una búsqueda finalizada. Cuando termina una búsqueda se muestra un toast.

### 3. Filtros y recomendación

Los resultados pasan por `frontend/src/utils/resultPicker.js`, donde se aplican:

- Eliminación de duplicados.
- Filtros de formato.
- Coincidencia con la consulta.
- Preferencia de calidad.
- Preferencia de velocidad.
- Duración.
- Ranking balanceado.

Los formatos visibles configurables son:

- MP3.
- WAV.
- AIFF.
- FLAC.

Las preferencias se guardan en SQLite y se cargan al iniciar la interfaz.

### 4. Preview

Al seleccionar un resultado, la aplicación llama a:

```http
POST /api/preview_audio
```

El archivo se solicita a `slskd` y se mantiene temporalmente dentro de la carpeta `temp`.

El estado de la transferencia se consulta mediante:

```http
GET /api/preview/status
```

La interfaz distingue entre:

- En cola.
- Conectando.
- Descargando.
- Sin velocidad todavía.
- Usuario offline.
- Error.
- Completado.

Se pueden mantener varios previews activos simultáneamente. Cada preview se identifica por usuario y archivo y tiene su propio polling.

### 5. Guardado en la biblioteca

Al guardar un preview se envía:

```http
POST /api/preview/save
```

El backend mueve el archivo desde `downloads/temp` a la carpeta de playlist seleccionada, registra la descarga y actualiza la biblioteca local.

Antes de moverlo, el frontend libera el elemento `<audio>` para evitar bloqueos de archivos en Windows. El backend también reintenta el movimiento si el sistema tarda en liberar el handle.

### 6. Artwork

La biblioteca prioriza el artwork embebido dentro del archivo Soulseek. El backend utiliza Mutagen para extraerlo y servirlo mediante:

```http
GET /api/library/cover?path=...
```

También existe una acción explícita para descargar una portada externa y embeberla en el archivo compatible:

```http
POST /api/library/cover/embed
```

Los formatos soportados para insertar artwork son MP3, FLAC, M4A/MP4 y OGG/Opus.

## Persistencia local

La base de datos SQLite y el resto de datos de runtime (config, logs, cachés) se guardan en la carpeta `data/` — en desarrollo bajo la raíz del repo y, cuando corre empaquetada, en `data/` junto al `.exe`:

```text
data/soulseek.db
```

Contiene datos no secretos como:

- Última playlist cargada.
- Historial de URLs.
- Caché de búsquedas.
- Preferencias de ranking y formatos.
- Preferencias de carpetas de salida.
- Estado descargado/ignorado de tracks.
- Índice de biblioteca.
- Registro de descargas.
- Logs locales.
- Ondas del reproductor ya analizadas (tabla `waveforms`; unos 20 KB por canción, como mucho 5.000, se borran primero las menos escuchadas).

Las credenciales y secretos se manejan mediante la configuración local y `keyring`. No deben incluirse en commits ni compartirse públicamente.

## Puertos y procesos

| Servicio | Dirección | Función |
|---|---|---|
| Flask | `127.0.0.1:5000` | Aplicación web y API local |
| OAuth local de Spotify | `127.0.0.1:8080` | Callback de autorización |
| slskd | `127.0.0.1:5030` | API local del daemon Soulseek |

Por defecto, el servidor Flask escucha únicamente en localhost. Para acceso desde otro dispositivo habría que cambiar deliberadamente el binding, configurar firewall y añadir autenticación/HTTPS.

## Desarrollo

### Frontend en modo desarrollo

Desde `frontend/`:

```powershell
npm install
npm run dev
```

Vite utiliza un proxy para `/api` hacia el backend local en `127.0.0.1:5000`.

### Build de producción local

```powershell
cd frontend
npm run build
```

El build se genera en:

```text
frontend/dist/
```

### Verificaciones

Tests Python:

```powershell
py -3.13 -m pytest
```

Lint frontend:

```powershell
cd frontend
npm run lint
```

Build frontend:

```powershell
npm run build
```

La configuración de pytest y Ruff está en `config/pyproject.toml`. Como ya no está en la raíz, Ruff necesita la ruta explícita:

```powershell
ruff check --config config/pyproject.toml
```

## Estructura relevante

```text
backend/
├── app.py                 # Factory Flask y registro de blueprints
├── runtime.py             # Estado compuesto de la aplicación
├── spotify_web.py         # Entry point del servidor
├── spotify_service.py     # Ejecución y lectura del conversor Spotify
├── spotify_to_csv.py      # Obtención y normalización de tracks Spotify
├── slskd_client.py        # API, proceso, búsquedas y transferencias slskd
├── database.py             # Persistencia SQLite
├── local_config.py         # Configuración local y secretos
├── library_service.py      # Índice y artwork de la biblioteca
├── fs_utils.py             # Seguridad de paths y operaciones de archivos
└── routes/                 # Endpoints Flask por dominio

frontend/
├── src/App.jsx             # Composición principal de la aplicación
├── src/components/         # UI
├── src/hooks/              # Estado y polling de dominios
├── src/api/client.js       # Cliente HTTP local
├── src/utils/resultPicker.js # Ranking y filtros de resultados
└── src/utils/storage.js    # Preferencias y caché

tests/                      # Tests Python
config/                     # requirements.txt y pyproject.toml
packaging/soulseek.spec     # Configuración de PyInstaller
data/                       # Datos de runtime (soulseek.db, config, logs)
dev.ps1 / build.ps1          # desarrollo desde fuente / build final del exe
_common.ps1                   # funciones compartidas por los scripts
```

## Seguridad y responsabilidad

- No publicar la carpeta `data/` (`web_config.json`, `soulseek.db`) ni ningún archivo de secretos.
- No exponer Flask directamente a Internet.
- Utilizar HTTPS, VPN o una red privada si se habilita acceso remoto.
- Mantener la API key de `slskd` protegida.
- Revisar los permisos de las carpetas de descarga.
- Descargar únicamente contenido cuyo uso esté permitido.

## Licencia y atribuciones

Consulta la licencia del repositorio para las condiciones del proyecto:

<https://github.com/rickypcyt/spotify2soulseekDL>

La integración con Soulseek se realiza mediante [`slskd`](https://github.com/slskd/slskd), un proyecto independiente.
