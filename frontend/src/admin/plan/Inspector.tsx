import type { ReactNode } from 'react';
import { comfortableCapacity } from '../../museum/hang.ts';
import { PRESETS } from '../../museum/lighting/presets.ts';
import { isReachable, type Finish, type FloorPlan as Layout, type FrameStyle, type Plan } from '../../museum/plan.ts';
import { depth, floorArea, width } from '../../museum/shape.ts';
import { changeDoor, changeItem, changeRoom, MIN_DOOR, MIN_SIDE, removeDoor, removeItem, removePart, removeRoom, resizePart, singleRoom, tidy, widestDoor } from './edit.ts';
import { Metres, NameField, Range } from './fields.tsx';
import { Light, Music } from './LightAndMusic.tsx';
import type { Selection } from './PlanCanvas.tsx';
import type { Problem } from './problems.ts';
import type { Draft } from './useDraft.ts';

const FINISHES: [Finish, string][] = [['plaster', 'White plaster'], ['warm', 'Warm plaster'], ['concrete', 'Concrete']];
const FRAMES: [FrameStyle, string][] = [['black', 'Thin black frame'], ['mat', 'Black frame with a mount'], ['float', 'No frame']];

export function Problems({ problems, onShow }: { problems: Problem[]; onShow: (room: string) => void }) {
  if (!problems.length) return null;
  return (
    <ul className="problems" aria-label="Problems with this plan">
      {problems.map((p, i) => (
        <li key={i} className={p.serious ? 'serious' : ''}>
          {p.room ? <button onClick={() => onShow(p.room!)}>{p.text}</button> : p.text}
        </li>
      ))}
    </ul>
  );
}

interface Props {
  plan: Plan;
  layout: Layout;
  selection: Selection;
  open: ReadonlySet<string>;
  count: (room: string) => number;
  draft: Draft;
  onSelect: (s: Selection) => void;
  onLive: (plan: Plan | null) => void;
  onChange: (plan: Plan, select?: Selection) => void;
  onExtend: () => void;
  onOriginal: () => void;
}

export function Inspector({ plan, layout, selection, open, count, draft, onSelect, onLive, onChange, onExtend, onOriginal }: Props) {
  const live = (next: Plan) => onLive(next);
  const save = (next: Plan) => {
    onLive(null);
    onChange(next);
  };
  const back: ReactNode = <button className="link" onClick={() => onSelect(null)}>All rooms</button>;

  if (selection?.kind === 'room') {
    const room = plan.rooms.find((r) => r.id === selection.id);
    const part = room?.parts[selection.part];
    if (!room || !part) return null;
    const { id } = room;
    const change = (patch: Parameters<typeof changeRoom>[2]) => save(changeRoom(plan, id, patch));
    const slim = removePart(plan, id, selection.part);
    const capacity = room.hangs ? comfortableCapacity(layout, layout.room(id)!) : 0;
    return (
      <>
        {back}
        <NameField id={id} value={room.name} onSave={(name) => change({ name })} />
        <p className="note">
          {Math.round(floorArea(room.parts))} m²{room.hangs ? `, space for about ${capacity} ${capacity === 1 ? 'photograph' : 'photographs'}` : ''}.
          {!isReachable(layout, id) ? ' Closed: it has no door to the rest.' : open.has(id) ? '' : ' Closed to visitors while empty.'}
        </p>

        <h3>{room.parts.length > 1 ? `Part ${selection.part + 1} of ${room.parts.length}` : 'Size'}</h3>
        <div className="sizes">
          <Metres label="East to west" value={tidy(width(part))} min={MIN_SIDE} max={80} onSave={(v) => save(resizePart(plan, id, selection.part, { ...part, x1: tidy(part.x0 + v) }))} />
          <Metres label="North to south" value={tidy(depth(part))} min={MIN_SIDE} max={80} onSave={(v) => save(resizePart(plan, id, selection.part, { ...part, z1: tidy(part.z0 + v) }))} />
        </div>
        <div className="pair">
          <button className="button quiet" onClick={onExtend}>Add a part</button>
          {room.parts.length > 1 && <button className="button quiet" disabled={!slim} title={slim ? undefined : 'Without this part the rest would fall into pieces'} onClick={() => slim && onChange(slim, { ...selection, part: 0 })}>Remove this part</button>}
        </div>
        <p className="note">Parts join into one room, for an L, a T or any other square-cornered shape.</p>
        <Range label="Ceiling" value={room.height} min={2.8} max={8} step={0.1} show={`${room.height.toFixed(1)} m`} onLive={(height) => live(changeRoom(plan, id, { height }))} onSave={(height) => change({ height })} />

        <Light room={room} dark={room.lighting === 'spotlights' && !count(id) && layout.entrance.id !== id} onLive={(patch) => live(changeRoom(plan, id, patch))} onSave={change} />
        <Music key={id} room={room} upload={draft.uploads[id]} onFile={(file) => void draft.addMusic(id, file)} onLive={(patch) => live(changeRoom(plan, id, patch))} onSave={change} />

        <h3>Walls</h3>
        <div className="finishes" role="radiogroup" aria-label="Walls">
          {FINISHES.map(([value, name]) => (
            <label key={value}><input type="radio" name="finish" checked={room.finish === value} onChange={() => change({ finish: value })} /><span className={`finish ${value}`} aria-hidden="true" />{name}</label>
          ))}
        </div>

        <h3>Photographs</h3>
        <label className="check"><input type="checkbox" checked={room.hangs} onChange={(e) => change({ hangs: e.target.checked })} /> Hang photographs here</label>
        {room.hangs && (
          <>
            <label>Frames
              <select value={room.frame} onChange={(e) => change({ frame: e.target.value as FrameStyle })}>
                {FRAMES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
            <Range label="Size of prints" value={room.printArea} min={0.5} max={3} step={0.05} show={`about ${Math.round(Math.sqrt(room.printArea * 1.5) * 100)} cm wide`} onLive={(printArea) => live(changeRoom(plan, id, { printArea }))} onSave={(printArea) => change({ printArea })} />
          </>
        )}
        {layout.entrance.id !== id && <label className="check"><input type="checkbox" checked={room.keepOpen} onChange={(e) => change({ keepOpen: e.target.checked })} /> Keep open even when empty</label>}
        <button className="button danger" disabled={plan.rooms.length < 2} onClick={() => onChange(removeRoom(plan, id), null)}>Remove room</button>
      </>
    );
  }

  if (selection?.kind === 'door') {
    const door = plan.doors.find((d) => d.id === selection.id);
    if (!door) return null;
    const names = door.rooms.map((id) => plan.rooms.find((r) => r.id === id)!);
    const size = tidy(door.to - door.from);
    return (
      <>
        {back}
        <h2>Door</h2>
        <p className="note">Between {names[0]!.name} and {names[1]!.name}. Drag it along the wall to move it.</p>
        <Metres label="Width" value={size} min={MIN_DOOR} max={widestDoor(plan, door.id)} onSave={(v) => save(changeDoor(plan, door.id, { width: v }))} />
        <Metres label="Height" value={door.height} min={2} max={tidy(Math.min(...names.map((r) => r!.height)) - 0.6)} onSave={(v) => save(changeDoor(plan, door.id, { height: v }))} />
        <button className="button danger" onClick={() => onChange(removeDoor(plan, door.id), null)}>Remove door</button>
      </>
    );
  }

  if (selection?.kind === 'partitions' || selection?.kind === 'benches') {
    const { kind, room: id, index } = selection;
    const room = plan.rooms.find((r) => r.id === id);
    const item = room?.[kind][index];
    if (!room || !item) return null;
    const alongZ = depth(item) > width(item);
    const turn = () => {
      const [x, z, w, d] = [(item.x0 + item.x1) / 2, (item.z0 + item.z1) / 2, depth(item) / 2, width(item) / 2];
      save(changeItem(plan, kind, id, index, { x0: tidy(x - w), x1: tidy(x + w), z0: tidy(z - d), z1: tidy(z + d) }));
    };
    return (
      <>
        {back}
        <h2>{kind === 'benches' ? 'Bench' : 'Free-standing wall'}</h2>
        <p className="note">In {room.name}. Drag it to move it.</p>
        <Metres label="Length" value={tidy(alongZ ? depth(item) : width(item))} min={1} max={40}
          onSave={(v) => save(changeItem(plan, kind, id, index, alongZ ? { z1: tidy(item.z0 + v) } : { x1: tidy(item.x0 + v) }))} />
        {'height' in item && (
          <>
            <Metres label="Height" value={item.height} min={1.8} max={tidy(room.height - 0.4)} onSave={(height) => save(changeItem(plan, kind, id, index, { height }))} />
            <label className="check"><input type="checkbox" checked={item.spare} onChange={(e) => save(changeItem(plan, kind, id, index, { spare: e.target.checked }))} /> Only when it is needed</label>
            <p className="note">It is then put up once the other walls in the room are full.</p>
          </>
        )}
        <div className="pair">
          <button className="button quiet" onClick={turn}>Turn</button>
          <button className="button danger" onClick={() => onChange(removeItem(plan, kind, id, index), null)}>Remove</button>
        </div>
      </>
    );
  }

  if (selection?.kind === 'start') {
    return (
      <>
        {back}
        <h2>Entrance</h2>
        <p className="note">Visitors arrive here, looking along the arrow. Drag the arrow to move it, and its dot to turn it.</p>
        <p className="note">The exhibition’s title goes on the wall they face, marked in yellow.</p>
      </>
    );
  }

  const area = plan.rooms.reduce((sum, r) => sum + floorArea(r.parts), 0);
  return (
    <>
      <h2>{plan.rooms.length === 1 ? 'One room' : `${plan.rooms.length} rooms`}, {Math.round(area)} m²</h2>
      <ul className="room-list">
        {layout.rooms.map((r) => {
          const n = count(r.id);
          return (
            <li key={r.id}>
              <button onClick={() => onSelect({ kind: 'room', id: r.id, part: 0 })}>
                <span className={`chip ${r.lighting}`} title={PRESETS.find((p) => p.id === r.lighting)?.name} />
                <span className="name">{r.name}{r.music && <span title={r.music.name} role="img" aria-label="with music"> ♪</span>}</span>
                <span className="state">{r.id === layout.entrance.id ? 'Entrance' : !open.has(r.id) ? 'Closed' : n ? `${n} ${n === 1 ? 'photograph' : 'photographs'}` : 'Empty'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <h3>Start over</h3>
      <div className="pair">
        <button className="button quiet" onClick={() => onChange(singleRoom(), null)}>One empty room</button>
        <button className="button quiet" onClick={onOriginal}>The original plan</button>
      </div>
      <p className="note">Visitors keep seeing the published plan until you publish this one, and you can undo.</p>
    </>
  );
}
