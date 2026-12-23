import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.ts';
import { hangingRooms, type Plan } from '../../museum/plan.ts';
import { Publishing } from '../Publishing.tsx';
import type { Exhibition } from '../useExhibition.ts';
import type { Photos } from '../usePhotos.ts';
import { wallsOfRoom } from '../walls/hanging.ts';
import { WallPanel } from '../walls/WallPanel.tsx';
import { WallView } from '../walls/WallView.tsx';
import { changeDoor, changeItem, GRID, moveRoom, moveStart, outgrown, removeDoor, removeItem, removeRoom, shift } from './edit.ts';
import { Inspector, Problems } from './Inspector.tsx';
import { PlanCanvas, type Selection, type Tool } from './PlanCanvas.tsx';
import type { Draft } from './useDraft.ts';
import '../../styles/plan.css';
import '../../styles/walls.css';

const TOOLS: { id: Tool; name: string; hint: string }[] = [
  { id: 'select', name: 'Select', hint: 'Drag a room to move it, or its corners to resize it. Double-click it to arrange its photographs. Drag the background to look around, scroll to zoom.' },
  { id: 'room', name: 'Room', hint: 'Drag from one corner of the new room to the other.' },
  { id: 'door', name: 'Door', hint: 'Click a wall that two rooms share.' },
  { id: 'wall', name: 'Wall', hint: 'Drag inside a room to put up a free-standing wall. It carries photographs on both sides.' },
  { id: 'bench', name: 'Bench', hint: 'Click or drag inside a room.' },
];
const EXTEND = 'Drag a rectangle that touches the room. The two become one.';

/** The walls of a room are open, with perhaps one of its photographs selected. */
export interface Arranging {
  room: string;
  photo: string | null;
}

interface Props {
  draft: Draft;
  photos: Photos;
  exhibition: Exhibition;
  /** Of the exhibition, as it stands on the wall at the entrance. */
  title: string;
  arranging: Arranging | null;
  onArrange: (a: Arranging | null) => void;
  onDetails: (photo: string) => void;
  onError: (e: unknown) => void;
}

export function FloorPlanEditor({ draft, photos, exhibition, title, arranging, onArrange, onDetails, onError }: Props) {
  const { plan, setLive, commit, undo, redo } = draft;
  const { plan: shown, layout, hang, problems } = exhibition;
  const [selection, setSelection] = useState<Selection>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [complaint, setComplaint] = useState('');

  useEffect(() => () => setLive(null), [setLive]);

  const troubled = useMemo(() => new Set(problems.filter((p) => p.serious).flatMap((p) => p.room ?? [])), [problems]);
  const rooms = useMemo(() => hangingRooms(layout), [layout]);
  const known = photos.list;
  /** Undo can take away the room, and with it these walls. */
  const inside = arranging?.room;
  const walls = useMemo(() => (inside && rooms.some((r) => r.id === inside) ? wallsOfRoom(layout, inside, hang.artworks) : null), [inside, rooms, layout, hang]);
  const arrange = (room: string, photo: string | null = null) => {
    setSelection({ kind: 'room', id: room, part: 0 });
    pick('select');
    onArrange({ room, photo });
  };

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
    if (target instanceof Element && target.closest('dialog, textarea')) return;
    if ((target instanceof HTMLInputElement && !['checkbox', 'radio', 'range'].includes(target.type))) return;
    // Sliders, choices and buttons keep these keys to themselves.
    const busy = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLButtonElement || target instanceof HTMLMediaElement;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-GRID, 0], ArrowRight: [GRID, 0], ArrowUp: [0, -GRID], ArrowDown: [0, GRID] };
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') (e.shiftKey ? redo : undo)();
    else if (e.metaKey || e.ctrlKey || e.altKey || walls) return;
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

  /** Rooms that are in both plans keep their photographs. */
  const original = () => api<Plan>('/admin/plan/original').then((p) => {
    const now = new Map(plan.rooms.map((r) => [r.id, r]));
    change({ ...p, rooms: p.rooms.map((r) => ({ ...r, photos: now.get(r.id)?.photos ?? [], automatic: now.get(r.id)?.automatic ?? r.automatic })) }, null);
  }, onError);

  return (
    <main className="floorplan">
      <div className="plan-stage">
        <div className="plan-bar" role="toolbar" aria-label={walls ? 'Tools for this room' : 'Floor plan tools'}>
          {walls ? (
            <>
              <button className="button quiet" onClick={() => onArrange(null)}>Back to the plan</button>
              <select aria-label="Room" value={walls.room.id} onChange={(e) => arrange(e.target.value)}>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </>
          ) : (
            <div className="plan-tools">
              {TOOLS.map((t) => <button key={t.id} aria-pressed={tool === t.id} onClick={() => pick(t.id)}>{t.name}</button>)}
            </div>
          )}
          <div className="plan-tools">
            <button disabled={!draft.canUndo} onClick={undo}>Undo</button>
            <button disabled={!draft.canRedo} onClick={redo}>Redo</button>
          </div>
          <Publishing draft={draft} photos={photos} exhibition={exhibition} onError={onError} room={walls?.room.id} />
        </div>
        {walls ? (
          <WallView key={walls.room.id} walls={walls} draft={draft} photos={photos} hang={hang} title={title} selected={arranging!.photo}
            onSelect={(photo) => onArrange({ room: walls.room.id, photo })} onLeave={() => onArrange(null)} />
        ) : (
          <>
            <PlanCanvas plan={shown} layout={layout} artworks={hang.artworks} open={hang.open} troubled={troubled} selection={selected} tool={tool}
              onSelect={setSelection} onOpen={(id) => rooms.some((r) => r.id === id) && arrange(id)} onLive={setLive} onChange={change} onDone={done} />
            <p className={`plan-hint ${complaint ? 'bad' : ''}`} role="status">{complaint || (tool === 'part' ? EXTEND : TOOLS.find((t) => t.id === tool)!.hint)}</p>
          </>
        )}
      </div>
      <aside className="inspector" aria-label="Details">
        {walls ? (
          <WallPanel walls={walls} draft={draft} photos={photos} hang={hang} rooms={rooms} entrance={layout.entrance.id === walls.room.id} selected={arranging!.photo}
            onSelect={(photo) => onArrange({ room: walls.room.id, photo })} onDetails={onDetails} />
        ) : (
          <>
            <Problems problems={problems} onShow={(id) => setSelection({ kind: 'room', id, part: 0 })} />
            <Inspector plan={shown} layout={layout} selection={selected} hang={hang} photos={known ?? []} draft={draft}
              onSelect={setSelection} onLive={setLive} onChange={change} onExtend={() => pick('part')} onOriginal={original} onArrange={arrange} onFiles={photos.add} />
          </>
        )}
      </aside>
    </main>
  );
}
