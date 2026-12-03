import { run } from '../commands';

export function EmptyState({ dragging }: { dragging: boolean }) {
  return (
    <div className={`empty ${dragging ? 'dragging' : ''}`}>
      <div className="empty-inner">
        <div className="empty-icon">🖼</div>
        <h1>Paste (⌘V), drop, or open an image</h1>
        <p className="muted">Take a screenshot to the clipboard with ⌃⇧⌘4, then paste it here — or start from a blank canvas.</p>
        <div className="row center">
          <button onClick={() => run('new-image')}>New blank…</button>
          <button onClick={() => run('open')}>Open…</button>
          <button className="primary" onClick={() => run('paste-image')}>Paste</button>
        </div>
      </div>
    </div>
  );
}
