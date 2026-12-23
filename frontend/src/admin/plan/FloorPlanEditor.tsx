import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.ts';
import { hangExhibition } from '../../museum/hang.ts';
import { layOut, type Plan } from '../../museum/plan.ts';
import type { AdminPhoto } from '../types.ts';
import { changeDoor, changeItem, GRID, moveRoom, moveStart, outgrown, removeDoor, removeItem, removeRoom, shift } from './edit.ts';
import { Inspector, Problems } from './Inspector.tsx';
import { PlanCanvas, type Selection, type Tool } from './PlanCanvas.tsx';
import { problemsIn } from './problems.ts';
import type { Draft } from './useDraft.ts';
import '../../styles/plan.css';

const TOOLS: { id: Tool; name: string; hint: string }[] = [
  { id: 'select', name: 'Select', hint: 'Drag a room to move it, or its corners to resize it. Drag the background to look around, scroll to zoom.' },
  { id: 'room', name: 'Room', hint: 'Drag from one corner of the new room to the other.' },
  { id: 'door', name: 'Door', hint: 'Click a wall that two rooms share.' },
  { id: 'wall', name: 'Wall', hint: 'Drag inside a room to put up a free-standing wall. It carries photographs on both sides.' },
  { id: 'bench', name: 'Bench', hint: 'Click or drag inside a room.' },
];
const EXTEND = 'Drag a rectangle that touches the room. The two become one.';

function Publish({ before, after, photos, busy, onCancel, onConfirm }: {
  before: Plan; after: Plan; photos: AdminPhoto[]; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const had = new Set(before.rooms.map((r) => r.id));
  const has = new Set(after.rooms.map((r) => r.id));
  const added = after.rooms.filter((r) => !had.has(r.id));
  const gone = before.rooms.filter((r) => !has.has(r.id));
  const hangingIn = (id: string) => photos.filter((p) => p.roomId === id).length;
  const plain = gone.filter((r) => !hangingIn(r.id) && !r.music);
  return (
    <dialog ref={dialog} onCancel={onCancel} aria-labelledby="publish-title">
      <h2 id="publish-title">Publish this floor plan?</h2>
      <p>Visitors walk through it the next time they open the museum.</p>
      {added.length > 0 && <p>New: {added.map((r) => r.name).join(', ')}. A room opens once photographs hang in it.</p>}
      {plain.length > 0 && <p>Removed: {plain.map((r) => r.name).join(', ')}.</p>}
      {gone.filter((r) => !plain.includes(r)).map((r) => {
        const n = hangingIn(r.id);
        return (
          <p key={r.id}>
            Removed: {r.name}.
            {n > 0 && ` Its ${n === 1 ? 'photograph moves' : `${n} photographs move`} to Automatic.`}
            {r.music && ` Its music, ${r.music.name}, goes with it.`}
          </p>
        );
      })}
      <div className="pair">
        <button className="button quiet" autoFocus onClick={onCancel}>Not yet</button>
        <button className="button" disabled={busy} onClick={onConfirm}>{busy ? 'Publishing…' : 'Publish'}</button>
      </div>
    </dialog>
  );
}

export function FloorPlanEditor({ draft, onError }: { draft: Draft; onError: (e: unknown) => void }) {
  const { plan, published, live, setLive, commit, undo, redo } = draft;
  const [selection, setSelection] = useState<Selection>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [complaint, setComplaint] = useState('');
  const [publishing, setPublishing] = useState<'no' | 'ask' | 'busy'>('no');
  const [photos, setPhotos] = useState<AdminPhoto[]>([]);
  const shown = live ?? plan;

  useEffect(() => () => setLive(null), [setLive]);
  // Publishing can send photographs back to automatic placement.
  useEffect(() => void api<AdminPhoto[]>('/admin/photos').then(setPhotos, onError), [published, onError]);

  // --- What the plan amounts to ---
  const layout = useMemo(() => layOut(shown), [shown]);
  const settled = useDeferredValue(shown);
  const { hang, problems } = useMemo(() => ({ hang: hangExhibition(layOut(settled), photos.filter((p) => p.visible)), problems: problemsIn(settled) }), [settled, photos]);
  const counts = useMemo(() => {
    const n = new Map<string, number>();
    for (const a of hang.artworks) n.set(a.roomId, (n.get(a.roomId) ?? 0) + 1);
    return n;
  }, [hang]);
  const troubled = useMemo(() => new Set(problems.filter((p) => p.serious).flatMap((p) => p.room ?? [])), [problems]);
  const serious = problems.some((p) => p.serious);

  // --- Commands ---
  const change = useCallback((next: Plan, select?: Selection) => {
    const limit = outgrown(next);
    setComplaint(limit ?? '');
    if (limit) return;
    commit(next);
    if (select !== undefined) setSelection(select);
  }, [commit]);
  const pick = (next: Tool) => {
    setTool(next);
    setComplaint('');
  };
  const done = (text = '') => {
    if (text) setComplaint(text);
    else setTool('select');
  };

  const remove = () => {
    if (!selection || selection.kind === 'start') return;
    if (selection.kind === 'room') change(removeRoom(plan, selection.id), null);
    else if (selection.kind === 'door') change(removeDoor(plan, selection.id), null);
    else change(removeItem(plan, selection.kind, selection.room, selection.index), null);
  };
  const nudge = (dx: number, dz: number) => {
    if (selection?.kind === 'room') change(moveRoom(plan, selection.id, dx, dz));
    else if (selection?.kind === 'start') change(moveStart(plan, plan.start.x + dx, plan.start.z + dz));
    else if (selection?.kind === 'door') {
      const d = plan.doors.find((x) => x.id === selection.id)!;
      change(changeDoor(plan, d.id, { middle: (d.from + d.to) / 2 + (d.axis === 'x' ? dz : dx) }));
    } else if (selection) {
      const { kind, room, index } = selection;
      change(changeItem(plan, kind, room, index, shift(plan.rooms.find((r) => r.id === room)![kind][index]!, dx, dz)));
    }
  };

  // Undo can take away what is selected.
  const exists =
    !selection || selection.kind === 'start' ||
    (selection.kind === 'room' ? !!plan.rooms.find((r) => r.id === selection.id)?.parts[selection.part]
      : selection.kind === 'door' ? shown.doors.some((d) => d.id === selection.id)
        : !!plan.rooms.find((r) => r.id === selection.room)?.[selection.kind][selection.index]);
  const selected = exists ? selection : null;

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const { target } = e;
    if (publishing !== 'no' || (target instanceof HTMLInputElement && !['checkbox', 'radio', 'range'].includes(target.type))) return;
    // Sliders, choices and buttons keep these keys to themselves.
    const busy = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLButtonElement || target instanceof HTMLMediaElement;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-GRID, 0], ArrowRight: [GRID, 0], ArrowUp: [0, -GRID], ArrowDown: [0, GRID] };
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') (e.shiftKey ? redo : undo)();
    else if (e.metaKey || e.ctrlKey || e.altKey) return;
    else if (e.key === 'Escape') {
      if (tool !== 'select') pick('select');
      else setSelection(null);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !busy) remove();
    else if (e.key in arrows && selected && !busy) nudge(...arrows[e.key]!);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const original = () => api<Plan>('/admin/plan/original').then((p) => change(p, null), onError);
  const preview = async () => {
    // Opened at once: browsers block windows that appear after a wait.
    const tab = window.open('', '_blank');
    try {
      await draft.save();
      if (tab) tab.location.href = '/?draft';
    } catch (e) {
      tab?.close();
      onError(e);
    }
  };
  const publish = async () => {
    setPublishing('busy');
    try {
      await draft.publish();
    } catch (e) {
      onError(e);
    } finally {
      setPublishing('no');
    }
  };

  return (
    <main className="floorplan">
      <div className="plan-stage">
        <div className="plan-bar" role="toolbar" aria-label="Floor plan tools">
          <div className="plan-tools">
            {TOOLS.map((t) => <button key={t.id} aria-pressed={tool === t.id} onClick={() => pick(t.id)}>{t.name}</button>)}
          </div>
          <div className="plan-tools">
            <button disabled={!draft.canUndo} onClick={undo}>Undo</button>
            <button disabled={!draft.canRedo} onClick={redo}>Redo</button>
          </div>
          <p className="note" role="status">{draft.unsaved ? (draft.failed ? 'Not saved' : 'Saving…') : draft.changed ? 'Draft saved' : 'Published'}</p>
          {draft.unsaved && draft.failed && <button className="button quiet" onClick={() => draft.save().catch(onError)}>Try again</button>}
          {draft.changed && <button className="button quiet" onClick={() => change(published, null)}>Discard changes</button>}
          <button className="button quiet" onClick={preview}>Walk through it</button>
          <button className="button" disabled={!draft.changed || serious} title={serious ? 'Solve the problems marked in red first' : undefined} onClick={() => setPublishing('ask')}>Publish</button>
        </div>
        <PlanCanvas plan={shown} layout={layout} artworks={hang.artworks} open={hang.open} troubled={troubled} selection={selected} tool={tool}
          onSelect={setSelection} onLive={setLive} onChange={change} onDone={done} />
        <p className={`plan-hint ${complaint ? 'bad' : ''}`} role="status">{complaint || (tool === 'part' ? EXTEND : TOOLS.find((t) => t.id === tool)!.hint)}</p>
      </div>
      <aside className="inspector" aria-label="Details">
        <Problems problems={problems} onShow={(id) => setSelection({ kind: 'room', id, part: 0 })} />
        <Inspector plan={shown} layout={layout} selection={selected} open={hang.open} count={(id) => counts.get(id) ?? 0} draft={draft}
          onSelect={setSelection} onLive={setLive} onChange={change} onExtend={() => pick('part')} onOriginal={original} />
      </aside>
      {publishing !== 'no' && <Publish before={published} after={plan} photos={photos} busy={publishing === 'busy'} onCancel={() => setPublishing('no')} onConfirm={publish} />}
    </main>
  );
}
