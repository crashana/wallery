import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { tidy } from './edit.ts';

/** Takes any typing, and applies it on Enter or on leaving the field. */
export function Metres({ label, value, min, max, onSave }: { label: string; value: number; min: number; max: number; onSave: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const save = () => {
    const next = Number(draft.replace(',', '.'));
    if (!draft.trim() || !Number.isFinite(next)) return setDraft(String(value));
    const kept = tidy(Math.min(max, Math.max(min, next)));
    setDraft(String(kept));
    if (kept !== value) onSave(kept);
  };
  return (
    <label className="metres">{label}
      <span><input inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} /> m</span>
    </label>
  );
}

/** Shows its effect while it moves, and becomes one step to undo when it is let go. */
export function Range({ label, value, min, max, step, show, onLive, onSave }: {
  label: string; value: number; min: number; max: number; step: number; show: string; onLive: (v: number) => void; onSave: (v: number) => void;
}) {
  const moved = useRef(false);
  const release = (e: SyntheticEvent<HTMLInputElement>) => {
    if (!moved.current) return;
    moved.current = false;
    onSave(e.currentTarget.valueAsNumber);
  };
  return (
    <label className="range">{label}<output>{show}</output>
      <input type="range" min={min} max={max} step={step} value={value} onPointerUp={release} onKeyUp={release} onBlur={release}
        onChange={(e) => {
          moved.current = true;
          onLive(e.target.valueAsNumber);
        }} />
    </label>
  );
}

export function NameField({ id, value, onSave }: { id: string; value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [id, value]);
  const save = () => {
    const name = draft.trim();
    if (!name) setDraft(value);
    else if (name !== value) onSave(name);
  };
  return <label>Name<input maxLength={40} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} /></label>;
}
