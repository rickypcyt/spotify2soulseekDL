export default function SearchActions({ searchId, onRefresh, onCancel }) {
  if (!searchId) return null
  return (
    <div className="mt-2 flex gap-1.5">
      <button
        type="button"
        onClick={() => onRefresh(searchId)}
        className="rounded border border-line px-2 py-1 text-[10px] text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
      >
        refrescar
      </button>
      <button
        type="button"
        onClick={() => onCancel(searchId)}
        className="rounded border border-muted/40 px-2 py-1 text-[10px] text-muted transition-colors hover:border-muted hover:text-fg"
      >
        cancelar
      </button>
    </div>
  )
}
