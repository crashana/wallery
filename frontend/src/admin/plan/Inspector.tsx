import type { ReactNode } from 'react';
import { comfortableCapacity, type Hang } from '../../museum/hang.ts';
import { PRESETS } from '../../museum/lighting/presets.ts';
import { isReachable, type FloorPlan as Layout, type Plan } from '../../museum/plan.ts';
import { boundsOf, depth, floorArea, width } from '../../museum/shape.ts';
import { Section } from '../Section.tsx';
import type { AdminPhoto } from '../types.ts';
import { AddPhotographs, InRoom } from '../walls/InRoom.tsx';
import { changeDoor, changeItem, changeRoom, MIN_DOOR, MIN_SIDE, removeDoor, removeItem, removePart, removeRoom, resizePart, singleRoom, tidy, widestDoor } from './edit.ts';
import { Metres, NameField, Range } from './fields.tsx';
import type { Selection } from './PlanCanvas.tsx';
import type { Problem } from './problems.ts';
import { RoomSettings } from './RoomSettings.tsx';
import type { Draft } from './useDraft.ts';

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
  hang: Hang<AdminPhoto>;
  photos: AdminPhoto[];
  draft: Draft;
  onSelect: (s: Selection) => void;
  onLive: (plan: Plan | null) => void;
  onChange: (plan: Plan, select?: Selection) => void;
  onExtend: () => void;
  onOriginal: () => void;
  /** Opens the walls of a room, with one of its photographs selected or none. */
  onArrange: (room: string, photo?: string) => void;
  onFiles: (files: Iterable<File>, room: string) => void;
}

export function Inspector({ plan, layout, selection, hang, photos, draft, onSelect, onLive, onChange, onExtend, onOriginal, onArrange, onFiles }: Props) {
  const { open } = hang;
  const count = (id: string) => hang.artworks.filter((a) => a.roomId === id).length;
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
    const bounds = boundsOf(room.parts);
    const entrance = layout.entrance.id === id;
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

        <Section id="photographs" title="Photographs" open now={room.hangs ? count(id) ? String(count(id)) : 'None yet' : 'Not in this room'}>
          <label className="check"><input type="checkbox" checked={room.hangs} onChange={(e) => change({ hangs: e.target.checked })} /> Hang photographs here</label>
          {room.hangs && (isReachable(layout, id) ? (
            <>
              <InRoom room={room} hang={hang} photos={photos} onPick={(photo) => onArrange(id, photo)} />
              <div className="pair">
                <button className="button" onClick={() => onArrange(id)}>Arrange them</button>
                <AddPhotographs quiet onFiles={(files) => onFiles(files, id)} />
              </div>
            </>
          ) : <p className="note">Give the room a door first. Then its walls can be hung.</p>)}
          {!entrance && <label className="check"><input type="checkbox" checked={room.keepOpen} onChange={(e) => change({ keepOpen: e.target.checked })} /> Keep the room open even when empty</label>}
        </Section>

        <Section id="size" title="Size and shape" now={`${tidy(width(bounds))} × ${tidy(depth(bounds))} × ${room.height.toFixed(1)} m`}>
          {room.parts.length > 1 && <p className="note">Part {selection.part + 1} of {room.parts.length}. Click another on the plan to change that one.</p>}
          <div className="sizes">
            <Metres label="East to west" value={tidy(width(part))} min={MIN_SIDE} max={80} onSave={(v) => save(resizePart(plan, id, selection.part, { ...part, x1: tidy(part.x0 + v) }))} />
            <Metres label="North to south" value={tidy(depth(part))} min={MIN_SIDE} max={80} onSave={(v) => save(resizePart(plan, id, selection.part, { ...part, z1: tidy(part.z0 + v) }))} />
          </div>
          <Range label="Ceiling" value={room.height} min={2.8} max={8} step={0.1} show={`${room.height.toFixed(1)} m`} onLive={(height) => live(changeRoom(plan, id, { height }))} onSave={(height) => change({ height })} />
          <div className="pair">
            <button className="button quiet" onClick={onExtend}>Add a part</button>
            {room.parts.length > 1 && <button className="button quiet" disabled={!slim} title={slim ? undefined : 'Without this part the rest would fall into pieces'} onClick={() => slim && onChange(slim, { ...selection, part: 0 })}>Remove this part</button>}
          </div>
          <p className="note">Parts join into one room, for an L, a T or any other square-cornered shape.</p>
        </Section>

        <RoomSettings room={room} lit={entrance || count(id) > 0} draft={draft} onLive={(patch) => live(changeRoom(plan, id, patch))} onSave={change} />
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
                <span className={`chip light ${r.lighting}`} title={PRESETS.find((p) => p.id === r.lighting)?.name} />
                <span className="name">{r.name}{r.music && <span title={r.music.name} role="img" aria-label="with music"> ♪</span>}</span>
                <span className="state">{r.id === layout.entrance.id ? 'Entrance' : !open.has(r.id) ? 'Closed' : n ? `${n} ${n === 1 ? 'photograph' : 'photographs'}` : 'Empty'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <Section id="start-over" title="Start over">
        <div className="pair">
          <button className="button quiet" onClick={() => onChange(singleRoom(), null)}>One empty room</button>
          <button className="button quiet" onClick={onOriginal}>The original plan</button>
        </div>
        <p className="note">Visitors keep seeing the published plan until you publish this one, and you can undo.</p>
      </Section>
    </>
  );
}
