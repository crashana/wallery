import { useEffect } from 'react';
import { plural } from './plural.ts';
import type { Upload } from './uploads.ts';

export function Uploads({ uploads, onClear }: { uploads: Upload[]; onClear: () => void }) {
  const left = uploads.filter((u) => u.state === 'waiting' || u.state === 'sending').length;
  const failed = uploads.filter((u) => u.state === 'failed').length;
  // Good news does not need to be put away; it would cover what is under it.
  const fine = uploads.length > 0 && !left && !failed;
  useEffect(() => {
    if (!fine) return;
    const timer = setTimeout(onClear, 4000);
    return () => clearTimeout(timer);
  }, [fine, onClear]);
  if (!uploads.length) return null;
  return (
    <section className="uploads" aria-label="Uploads">
      <header>
        <strong role="status">
          {left ? `Uploading, ${left} to go` : failed ? `${plural(failed, 'file')} could not be added` : `${plural(uploads.length, 'photograph')} added`}
        </strong>
        {!left && <button className="link" onClick={onClear}>Close</button>}
      </header>
      <ul>
        {uploads.map((u) => (
          <li key={u.key} className={u.state}>
            <span className="name">{u.name}</span>
            <span className="state">
              {u.state === 'waiting' ? 'Waiting' : u.state === 'done' ? 'Added' : u.state === 'failed' ? u.error : u.sent < 1 ? `${Math.round(u.sent * 100)}%` : 'Preparing'}
            </span>
            {u.state === 'sending' && <span className="bar"><span style={{ transform: `scaleX(${u.sent})` }} /></span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
