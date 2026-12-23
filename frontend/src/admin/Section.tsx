import { useState, type ReactNode } from 'react';

const KEY = 'museum-sections';

function remembered(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

/** A part of a side panel that opens and closes, and stays the way it was left. Closed, it still tells how things are. */
export function Section({ id, title, now, open: atFirst = false, children }: {
  id: string; title: string; now?: string | undefined; open?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(() => remembered()[id] ?? atFirst);
  return (
    <details className="section" open={open} onToggle={(e) => {
      const next = e.currentTarget.open;
      if (next === open) return;
      setOpen(next);
      localStorage.setItem(KEY, JSON.stringify({ ...remembered(), [id]: next }));
    }}>
      <summary><h3>{title}</h3>{!open && now && <span className="now">{now}</span>}</summary>
      <div className="section-body">{children}</div>
    </details>
  );
}
