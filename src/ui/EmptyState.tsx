import { run } from '../commands';
import { K, screenshotHint } from './keys';

export function EmptyState({ dragging }: { dragging: boolean }) {
  return (
    <div className={`empty ${dragging ? 'dragging' : ''}`}>
      <div className="empty-inner">
        <div className="empty-icon">🖼</div>
        <h1>{K('Paste (⌘V), drop, or open an image')}</h1>
        <p className="muted">{screenshotHint} — or start from a blank canvas.</p>
        <div className="row center">
          <button onClick={() => run('new-image')}>New blank…</button>
          <button onClick={() => run('open')}>Open…</button>
          <button className="primary" onClick={() => run('paste-image')}>Paste</button>
        </div>
      </div>
    </div>
  );
}
