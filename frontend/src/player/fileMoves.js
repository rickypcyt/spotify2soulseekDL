// Aviso global de archivos movidos o renombrados, para que el reproductor siga a la
// canción que suena hasta su nueva ruta sin cortar el audio.
export const FILE_MOVED_EVENT = 'soulseek:file-moved'
export const FOLDER_MOVED_EVENT = 'soulseek:folder-moved'

/** `dir`: carpeta de origen (downloads | previews). `to` siempre es relativa a downloads. */
export function emitFileMoved(dir, from, to) {
  if (!from || !to || (dir === 'downloads' && from === to)) return
  window.dispatchEvent(new CustomEvent(FILE_MOVED_EVENT, { detail: { dir, from, to } }))
}

export function emitFolderMoved(from, to) {
  if (!from || !to || from === to) return
  window.dispatchEvent(new CustomEvent(FOLDER_MOVED_EVENT, { detail: { from, to } }))
}
