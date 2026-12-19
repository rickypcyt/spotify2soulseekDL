/** Contenido de un toast con un botón de acción (p. ej. «Ir a la canción»). */
export default function ToastAction({ message, actionLabel, onAction }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm leading-snug">{message}</span>
      <button
        type="button"
        onClick={onAction}
        className="toast-action self-start"
      >
        {actionLabel} →
      </button>
    </div>
  )
}
