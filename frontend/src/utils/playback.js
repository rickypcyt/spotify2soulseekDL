// Solo suena un audio a la vez en toda la app, salvo los de un mismo grupo
// (los dos decks del mixer suenan juntos, pero pausan al reproductor y a las escuchas).
const active = new Map() // audio -> grupo (null = va solo)

/** Pausa cualquier otro audio (fuera de su grupo) y marca este como el que suena. */
export function claimPlayback(audio, group = null) {
  for (const [other, otherGroup] of active) {
    if (other === audio) continue
    if (group !== null && otherGroup === group) continue
    other.pause()
    active.delete(other)
  }
  active.set(audio, group)
}

/** Libera la marca si este audio era uno de los activos (al desmontar). */
export function releasePlayback(audio) {
  active.delete(audio)
}
