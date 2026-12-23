import type { Face } from '../../museum/building.ts';
import { borderOf, isOn, MIN_PRINT, uOf } from '../../museum/hang.ts';
import { HANG_HEIGHT, runs, type FrameStyle, type Place, type Room } from '../../museum/plan.ts';
import { boundsOf, depth, outline, width } from '../../museum/shape.ts';
import { Field } from '../Editor.tsx';
import { changeRoom } from '../plan/edit.ts';
import { Metres } from '../plan/fields.tsx';
import { FRAMES, RoomSettings } from '../plan/RoomSettings.tsx';
import type { Draft } from '../plan/useDraft.ts';
import { plural } from '../plural.ts';
import { Section } from '../Section.tsx';
import type { AdminPhoto } from '../types.ts';
import type { Photos } from '../usePhotos.ts';
import { findPlace, hangAt, isByHand, letMuseum, nameOfWall, sendTo, setFrame, settleOn, sizeOn, takeDown, takeOver, type Walls } from './hanging.ts';
import { AddPhotographs, InRoom } from './InRoom.tsx';

interface Props {
  walls: Walls<AdminPhoto>;
  draft: Draft;
  photos: Photos;
  hang: Parameters<typeof InRoom>[0]['hang'];
  rooms: Room[];
  /** Whether visitors arrive in this room. */
  entrance: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onDetails: (id: string) => void;
}

/** The room from above. Its walls carry the numbers they have in the view beside it. */
function Orientation({ walls: { room, faces, artworks }, selected }: { walls: Walls; selected: string | null }) {
  const b = boundsOf(room.parts);
  const unit = Math.max(width(b), depth(b)) / 16;
  const pad = 1.6 * unit;
  const at = (face: Face, u: number, off: number): [number, number] => (face.axis === 0 ? [face.d + face.sign * off, u] : [u, face.d + face.sign * off]);
  return (
    <svg className="orientation" viewBox={`${b.x0 - pad} ${b.z0 - pad} ${width(b) + 2 * pad} ${depth(b) + 2 * pad}`} aria-hidden="true">
      <path d={outline(room.parts)} fillRule="evenodd" strokeWidth={0.25 * unit} />
      {room.partitions.map((p, i) => <rect key={i} x={p.x0} y={p.z0} width={width(p)} height={depth(p)} />)}
      {artworks.map((a) => {
        const face = faces.find((f) => isOn(f, a));
        if (!face) return null;
        const [[x1, y1], [x2, y2]] = [at(face, uOf(a) - a.w / 2, 0.28 * unit), at(face, uOf(a) + a.w / 2, 0.28 * unit)];
        return <line key={a.photo.id} className={a.photo.id === selected ? 'on' : ''} {...{ x1, y1, x2, y2 }} strokeWidth={0.3 * unit} />;
      })}
      {faces.filter((f) => f.u1 - f.u0 >= 0.6).map((f, i) => {
        const [x, y] = at(f, (f.u0 + f.u1) / 2, f.partition === null ? -0.85 * unit : 0.95 * unit);
        return <text key={i} x={x} y={y} dy="0.36em" fontSize={1.15 * unit}>{i + 1}</text>;
      })}
    </svg>
  );
}

function OnTheWall({ photo, walls, draft, photos, rooms, onSelect, onDetails }: Omit<Props, 'selected' | 'hang' | 'entrance'> & { photo: AdminPhoto }) {
  const { room, faces, artworks } = walls;
  const art = artworks.find((a) => a.photo.id === photo.id);
  const face = art && faces.find((f) => isOn(f, art));
  const { plan, commit } = draft;
  const own = room.photos.find((p) => p.id === photo.id)?.frame ?? null;
  const move = (place: Place | null) => place && commit(hangAt(plan, walls, photo.id, place));
  const save = (patch: Parameters<Photos['patch']>[1]) => void photos.patch([photo.id], patch);

  /** The other fields are about this place. */
  const position = () => {
    if (!art || !face) {
      const place = photo.visible ? findPlace(walls, photo) : null;
      return (
        <>
          <p className="note">{photo.visible ? 'It is not on the walls: there was no space for it.' : 'It is hidden, so it is not on the walls.'}</p>
          {photo.visible ? <button className="button quiet" disabled={!place} onClick={() => move(place)}>{place ? 'Hang it where there is space' : 'No space for it anywhere'}</button>
            : <button className="button quiet" onClick={() => save({ visible: true, held: true })}>Show it</button>}
        </>
      );
    }
    const u = uOf(art);
    const now = { u, y: art.y, w: art.w };
    const border = borderOf(art.frame);
    const place = (wish: Partial<typeof now>, on = face) => move(settleOn(walls, on, photo, { ...now, ...wish }));
    const most = settleOn(walls, face, photo, { ...now, w: face.u1 - face.u0 });
    const full = !most || most.w < art.w + 0.02;
    const leftEdge = (face.reverse ? face.u1 - u : u - face.u0) - art.w / 2 - border;
    const [from, to] = runs(face, face.blocked).find(([a, b]) => u >= a && u <= b) ?? [face.u0, face.u1];
    return (
      <Section id="place" title="Place and size" open now={`${nameOfWall(faces, face)}, ${Math.round(art.w * 100)} × ${Math.round(art.h * 100)} cm`}>
        <label>Wall
          <select value={faces.indexOf(face)} onChange={(e) => {
            const next = faces[Number(e.target.value)]!;
            place({ u: (next.u0 + next.u1) / 2 }, next);
          }}>
            {faces.map((f, i) => (f === face || f.u1 - f.u0 >= 0.6 ? <option key={i} value={i}>{nameOfWall(faces, f)}</option> : null))}
          </select>
        </label>
        <div className="sizes">
          <Metres label="From the left" value={cm(leftEdge)} min={0} max={face.u1 - face.u0} onSave={(v) => {
            const along = v + border + art.w / 2;
            place({ u: face.reverse ? face.u1 - along : face.u0 + along });
          }} />
          <Metres label="Centre, height" value={cm(art.y)} min={0.3} max={face.height} onSave={(y) => place({ y })} />
          <Metres label="Width" value={cm(art.w)} min={MIN_PRINT} max={face.u1 - face.u0} onSave={(w) => move(sizeOn(walls, face, photo, now, w))} />
          <Metres label="Height" value={cm(art.h)} min={0.1} max={face.height} onSave={(h) => move(sizeOn(walls, face, photo, now, (h * photo.width) / photo.height))} />
        </div>
        <div className="pair">
          <button className="button quiet" onClick={() => place({ u: (from + to) / 2 })}>Centre it</button>
          <button className="button quiet" onClick={() => place({ y: HANG_HEIGHT })}>Eye level</button>
        </div>
        <button className="button quiet whole" disabled={full} onClick={() => move(most)}>As large as possible</button>
        {full && <p className="note">This is as large as this wall allows{artworks.some((a) => a !== art && isOn(face, a)) ? ' beside the other pictures on it' : ''}.</p>}
      </Section>
    );
  };

  return (
    <>
      <button className="link" onClick={() => onSelect(null)}>Everything in {room.name}</button>
      <div className="glance">
        <img className="preview" src={photo.src.medium} width={photo.width} height={photo.height} alt="" style={{ backgroundImage: `url(${photo.placeholder})` }} />
        <Orientation walls={walls} selected={photo.id} />
      </div>
      {position()}
      <Section id="frame" title="Frame and room" now={own ? nameOf(own) : 'As in the rest of the room'}>
        <label>Frame
          <select value={own ?? ''} onChange={(e) => commit(setFrame(takeOver(plan, walls), room.id, photo.id, (e.target.value || null) as FrameStyle | null))}>
            <option value="">As in the rest of the room</option>
            {FRAMES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <label>Room
          <select value={room.id} onChange={(e) => {
            const next = takeDown(plan, walls, photo.id);
            commit(e.target.value ? sendTo(next, [photo.id], e.target.value) : next);
            onSelect(null);
          }}>
            <option value="">Automatic</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
      </Section>

      <Section id="card" title="Title and caption" now={photo.title || 'Untitled'}>
        <label>Title<Field id="wall-title" value={photo.title} placeholder="Untitled" maxLength={200} onSave={(title) => save({ title })} /></label>
        <label>Caption<Field id="wall-caption" rows={3} value={photo.caption} maxLength={2000} onSave={(caption) => save({ caption })} /></label>
        <p className="note">Words change for visitors at once, places when you publish.</p>
      </Section>
      <div className="pair">
        <button className="button quiet" onClick={() => onDetails(photo.id)}>All details</button>
        <button className="button quiet" onClick={() => { commit(takeDown(plan, walls, photo.id)); onSelect(null); }}>Take it down</button>
      </div>
    </>
  );
}

const nameOf = (frame: FrameStyle) => FRAMES.find(([f]) => f === frame)?.[1];
const cm = (v: number) => Math.round(v * 100) / 100;

/** Beside the walls: the selected photograph, or the room as a whole. */
export function WallPanel(props: Props) {
  const { walls, draft, photos, hang, entrance, selected, onSelect } = props;
  const { room, artworks } = walls;
  const { plan, commit, setLive } = draft;
  const list = photos.list ?? [];
  const photo = list.find((p) => p.id === selected && (artworks.some((a) => a.photo.id === p.id) || room.photos.some((h) => h.id === p.id)));

  if (photo) return <OnTheWall key={photo.id} {...props} photo={photo} />;

  const byHand = isByHand(room);
  return (
    <>
      <h2>{room.name}</h2>
      <Orientation walls={walls} selected={null} />
      <p className="note">
        {artworks.length ? `${plural(artworks.length, 'photograph')} on the walls. ` : ''}
        {byHand ? artworks.length === 1 ? 'You have hung it, and it stays where you put it.' : 'You have arranged them, and they stay where you put them.' : artworks.length > 1 ? 'The museum has arranged them. As soon as you move one, the others stay where they are too.' : artworks.length ? 'The museum has found it a place. Drag it to choose another.' : ''}
      </p>
      <Section id="photographs" title="Photographs" open now={artworks.length ? String(artworks.length) : 'None yet'}>
        <InRoom room={room} hang={hang} photos={list} onPick={onSelect} />
        <div className="pair">
          <AddPhotographs onFiles={(files) => photos.add(files, room.id)} />
          {byHand && <button className="button quiet" onClick={() => commit(letMuseum(plan, room.id))}>Let the museum arrange them</button>}
        </div>
      </Section>
      <RoomSettings room={room} lit={entrance || artworks.length > 0} draft={draft} onLive={(patch) => setLive(changeRoom(plan, room.id, patch))}
        onSave={(patch) => { setLive(null); commit(changeRoom(plan, room.id, patch)); }} />
    </>
  );
}
