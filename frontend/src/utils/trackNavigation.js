// Ir a la tarjeta de una pista: abre la sección plegada que la contenga
// («Descargadas», «Ignoradas»), la centra en pantalla y la resalta un momento.

function findVisibleCard(index) {
  // Puede haber varias playlists abiertas en pestañas: se usa la que está a la vista.
  const cards = [...document.querySelectorAll(`[data-track-index="${index}"]`)]
  return cards.find((card) => card.closest('[hidden]') === null && card.getClientRects().length > 0)
    || cards.find((card) => card.closest('details:not([open])'))
    || null
}

export function scrollToTrack(index, attempt = 0) {
  if (index === undefined || index === null || index < 0) return
  // Se espera un poco: la tarjeta puede estar cambiando de sección justo ahora.
  setTimeout(() => {
    const card = findVisibleCard(index)
    if (!card) {
      if (attempt < 3) scrollToTrack(index, attempt + 1)
      return
    }
    for (let details = card.closest('details'); details; details = details.parentElement?.closest('details')) {
      details.open = true
    }
    requestAnimationFrame(() => {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' })
      card.classList.remove('track-flash')
      void card.offsetWidth // reinicia la animación si ya estaba resaltada
      card.classList.add('track-flash')
      setTimeout(() => card.classList.remove('track-flash'), 1800)
    })
  }, attempt === 0 ? 80 : 300)
}
