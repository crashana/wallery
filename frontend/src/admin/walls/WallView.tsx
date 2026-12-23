import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Face } from '../../museum/building.ts';
import { borderOf, FRAME, isOn, MIN_PRINT, uOf, usualWidth, type Hang } from '../../museum/hang.ts';
import { isDark } from '../../museum/lighting/palette.ts';
import { doorsOn, HANG_HEIGHT, TITLE, titlePlace, type Place } from '../../museum/plan.ts';
import type { Draft } from '../plan/useDraft.ts';
import type { AdminPhoto } from '../types.ts';
import type { Photos } from '../usePhotos.ts';
import { findPlace, frameFor, hangAt, nameOfWall, resizeOn, roomOf, settleOn, snapOn, spaceEvenly, takeDown, type Guides, type Walls } from './hanging.ts';
import { titleOf } from './InRoom.tsx';

interface Props {
  walls: Walls<AdminPhoto>;
  draft: Draft;
  photos: Photos;
  hang: Hang<AdminPhoto>;
  title: string;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onLeave: () => void;
}

/** What the pointer has hold of. */
interface Grab {
  photo: AdminPhoto;
  from: { x: number; y: number };
  /** From the pointer to the centre of the picture, in pixels. */
  offset: { x: number; y: number };
  w: number;
  /** Where it hung; null if it comes from the shelf below. */
  origin: { face: Face; place: Place } | null;
  /** The corner it is held by, as in [right, down]. */
  grip: [number, number] | null;
  moved: boolean;
}

/** What letting go would do now. */
interface Outcome {
  id: string;
  photo: AdminPhoto;
  /** Under the pointer while there is no wall for it. */
  x: number;
  y: number;
  hung: { face: Face; place: Place; guides: Guides | null } | null;
  shelved: boolean;
  /** It cannot get as large as it is being pulled. */
  full?: boolean;
}

const HINT = 'Drag a photograph along the wall, to another wall, or onto the shelf below to take it down. Drag its corners to change its size.';
/** Stubs of wall no picture could hang on. */
const SHORTEST = 0.6;
/** What a wall's name needs, in pixels. */
const NARROWEST = 200;

/** Left to right as someone in the room sees it, in metres from the end of the wall. */
const across = (face: Face, u: number): number => (face.reverse ? face.u1 - u : u - face.u0);

/** Pixels per metre at which all the walls can be seen together, unless that would make them tiny. */
function scaleFor(lengths: number[], height: number, { w, h }: { w: number; h: number }): number {
  const [gap, caption] = [26, 50];
  const widest = Math.min(90, (w - 2 * 28) / Math.max(...lengths));
  const rows = (scale: number) => {
    let [n, used] = [1, 0];
    for (const length of lengths) {
      const wide = Math.max(NARROWEST, length * scale);
      if (used && used + wide > w - 2 * 28) [n, used] = [n + 1, 0];
      used += wide + gap;
    }
    return n;
  };
  for (let scale = widest; scale > 18; scale *= 0.97) {
    if (rows(scale) * (height * scale + caption) < h - 40) return scale;
  }
  return Math.max(10, Math.min(widest, 24));
}

/** The walls are worked out anew with every change, also while a picture is held. */
const same = (a: Face, b: Face): boolean => a.partition === b.partition && a.axis === b.axis && a.sign === b.sign && a.d === b.d && a.u0 === b.u0;

/** A picture in its frame, drawn around its own centre. */
function Picture({ photo, w, border }: { photo: AdminPhoto; w: number; border: number }) {
  const h = (w * photo.height) / photo.width;
  const box = (by: number) => ({ x: -w / 2 - by, y: -h / 2 - by, width: w + 2 * by, height: h + 2 * by });
  return (
    <>
      <rect className="shade" {...box(border)} transform="translate(0.012 0.03)" />
      {border > 0 && <rect className="moulding" {...box(border)} />}
      {border > FRAME && <rect className="mount" {...box(border - FRAME)} />}
      <image href={photo.src.thumb} {...box(0)} preserveAspectRatio="none" />
    </>
  );
}

/** Every wall of a room, seen from inside it, with the pictures where they hang. */
export function WallView({ walls, draft, photos, hang, title, selected, onSelect, onLeave }: Props) {
  const { layout, room, artworks } = walls;
  const faces = useMemo(() => walls.faces.filter((f) => f.u1 - f.u0 >= SHORTEST), [walls.faces]);
  const area = useRef<HTMLDivElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const drawings = useRef(new Map<Face, SVGSVGElement>());
  const grab = useRef<Grab | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [complaint, setComplaint] = useState('');
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry!.contentRect.width, h: entry!.contentRect.height }));
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  const fitting = useMemo(() => scaleFor(faces.map((f) => f.u1 - f.u0), room.height, size), [faces, room.height, size]);
  const scale = fitting * zoom;

  const entranceTitle = useMemo(() => (room.id === layout.entrance.id ? titlePlace(layout) : null), [layout, room]);
  const list = photos.list ?? [];

  // --- The shelf: whatever does not hang in this room ---
  const hanging = new Set(artworks.map((a) => a.photo.id));
  const elsewhere = new Map(hang.artworks.map((a) => [a.photo.id, a.roomId]));
  const own = new Set(room.photos.map((p) => p.id));
  const shelved = list.filter((p) => !hanging.has(p.id)).map((photo) => {
    const home = roomOf(draft.plan, photo.id);
    const at = elsewhere.get(photo.id);
    const mine = own.has(photo.id);
    const where = !photo.visible ? 'Hidden' : mine ? 'No space on the walls' : home ? home.name : at ? `Automatic, in ${layout.room(at)?.name}` : 'Automatic';
    return { photo, where, rank: mine ? 0 : !home && photo.visible ? 1 : photo.visible ? 2 : 3 };
  }).sort((a, b) => a.rank - b.rank);

  // --- Changes ---
  const hangPhoto = (photo: AdminPhoto, place: Place) => {
    draft.commit(hangAt(draft.plan, walls, photo.id, place));
    // Visitors get to see it together with the rest of the draft.
    if (!photo.visible) void photos.patch([photo.id], { visible: true, held: true });
    onSelect(photo.id);
    setComplaint('');
  };
  const add = (photo: AdminPhoto) => {
    const place = findPlace(walls, photo);
    if (place) hangPhoto(photo, place);
    else setComplaint('There is no space left for it. Take something down, or make some pictures smaller.');
  };
  const down = (id: string) => {
    draft.commit(takeDown(draft.plan, walls, id));
    onSelect(null);
  };

  // --- Dragging ---
  /** The wall under this point, and the place on it. */
  const wallAt = (x: number, y: number): { face: Face; u: number; y: number } | null => {
    const view = area.current!.getBoundingClientRect();
    if (y < view.top || y > view.bottom) return null;
    for (const [face, svg] of drawings.current) {
      const r = svg.getBoundingClientRect();
      if (x < r.left - 12 || x > r.right + 12 || y < r.top - 12 || y > r.bottom + 12) continue;
      const s = (x - r.left) / scale;
      return { face, u: face.reverse ? face.u1 - s : face.u0 + s, y: (r.bottom - y) / scale };
    }
    return null;
  };

  const follow = (): Outcome | null => {
    const g = grab.current;
    if (!g?.moved) return null;
    const { x, y } = pointer.current;
    const base = { id: g.photo.id, photo: g.photo, x: x + g.offset.x, y: y + g.offset.y, hung: null, shelved: false };
    if (g.grip && g.origin) {
      const { place } = g.origin;
      const face = faces.find((f) => same(f, g.origin!.face));
      const r = face && drawings.current.get(face)?.getBoundingClientRect();
      if (!r) return base;
      const border = borderOf(frameFor(walls, g.photo.id));
      const ratio = g.photo.width / g.photo.height;
      const [right, down] = g.grip;
      // The opposite corner stays where it is.
      const wide = right * ((x - r.left) / scale - across(face, place.u)) + place.w / 2 - border;
      const high = down * (place.y - (r.bottom - y) / scale) + place.w / ratio / 2 - border;
      const wanted = Math.max(MIN_PRINT, Math.round(Math.max(wide, high * ratio) * 100) / 100);
      const resized = resizeOn(walls, face, g.photo, place, wanted, { u: face.reverse ? -right : right, y: -down }) ?? place;
      return { ...base, hung: { face, place: resized, guides: null }, full: resized.w < wanted - 0.05 };
    }
    const under = wallAt(x, y);
    if (under) {
      const { face } = under;
      const wish = { u: under.u + ((face.reverse ? -1 : 1) * g.offset.x) / scale, y: under.y - g.offset.y / scale, w: g.w };
      const { guides, ...snapped } = snapOn(walls, face, g.photo, wish, 8 / scale);
      const place = settleOn(walls, face, g.photo, snapped);
      if (!place) return base;
      const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
      return { ...base, hung: { face, place, guides: { u: near(place.u, snapped.u) ? guides.u : null, y: near(place.y, snapped.y) ? guides.y : null } } };
    }
    const s = shelf.current!.getBoundingClientRect();
    return { ...base, shelved: !!g.origin && x > s.left && x < s.right && y > s.top && y < s.bottom };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    const id = target.closest('[data-photo]')?.getAttribute('data-photo');
    const photo = list.find((p) => p.id === id);
    if (!photo) {
      if (target.closest('svg')) onSelect(null);
      return;
    }
    const art = artworks.find((a) => a.photo.id === id);
    const face = art && faces.find((f) => isOn(f, art));
    const origin = art && face ? { face, place: { axis: art.axis, sign: art.sign, d: face.d, u: uOf(art), y: art.y, w: art.w } } : null;
    const r = origin && drawings.current.get(face!)!.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointer.current = { x: e.clientX, y: e.clientY };
    grab.current = {
      photo, origin, moved: false, grip: target.closest('[data-grip]')?.getAttribute('data-grip')?.split(',').map(Number) as [number, number] | undefined ?? null, w: art?.w ?? usualWidth(layout, room, photo), from: { x: e.clientX, y: e.clientY },
      offset: origin && r ? { x: r.left + across(face!, origin.place.u) * scale - e.clientX, y: r.bottom - origin.place.y * scale - e.clientY } : { x: 0, y: 0 },
    };
    if (origin) onSelect(photo.id);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g) return;
    pointer.current = { x: e.clientX, y: e.clientY };
    // A click is rarely perfectly still.
    if (Math.hypot(e.clientX - g.from.x, e.clientY - g.from.y) > 4) g.moved = true;
    if (g.moved) setOutcome(follow());
  };
  const onPointerUp = () => {
    const g = grab.current;
    const end = follow();
    grab.current = null;
    setOutcome(null);
    if (!g) return;
    if (!g.moved) {
      if (!g.origin) add(g.photo);
    } else if (end?.hung) hangPhoto(g.photo, end.hung.place);
    else if (end?.shelved) down(g.photo.id);
  };
  const cancel = () => {
    grab.current = null;
    setOutcome(null);
  };

  // Near the top or the bottom the walls move along, to reach the ones out of sight.
  const latest = useRef(follow);
  latest.current = follow;
  const dragging = !!outcome;
  useEffect(() => {
    if (!dragging) return;
    let request = 0;
    const tick = () => {
      const el = area.current!;
      const { top, bottom, left, right } = el.getBoundingClientRect();
      const { x, y } = pointer.current;
      const pull = (at: number, low: number, high: number) => (at > high || at < low ? 0 : Math.max(0, at - high + 48) - Math.max(0, low + 48 - at));
      const [sx, sy] = [pull(x, left, right), pull(y, top, bottom)];
      const before = [el.scrollLeft, el.scrollTop];
      if (sx || sy) el.scrollBy(sx / 4, sy / 4);
      if (el.scrollLeft !== before[0] || el.scrollTop !== before[1]) setOutcome(latest.current());
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [dragging]);

  // --- Keys ---
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const { target } = e;
    if (e.metaKey || e.ctrlKey || e.altKey || !(target instanceof Element) || target.closest('dialog, input, select, textarea, audio')) return;
    if (e.key === 'Escape') {
      if (grab.current) cancel();
      else if (selected) onSelect(null);
      else onLeave();
    } else {
      const art = artworks.find((a) => a.photo.id === selected);
      const face = art && faces.find((f) => isOn(f, art));
      const step = e.shiftKey ? 0.01 : 0.05;
      const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      if (!art || !face) return;
      if (e.key === 'Delete' || e.key === 'Backspace') down(art.photo.id);
      else if (by[e.key]) {
        const [dx, dy] = by[e.key]!;
        const place = settleOn(walls, face, art.photo, { u: uOf(art) + (face.reverse ? -dx : dx), y: art.y + dy, w: art.w });
        if (place) hangPhoto(art.photo, place);
      } else return;
    }
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // --- Files from the desktop ---
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDropping(false);
    photos.add(e.dataTransfer.files, room.id);
  };

  const drawingOf = (face: Face) => {
    const length = face.u1 - face.u0;
    const top = face.height;
    const doors = face.partition === null ? doorsOn(layout.doors, room.id, face) : [];
    const written = entranceTitle && entranceTitle.axis === face.axis && entranceTitle.sign === face.sign && entranceTitle.d === face.d ? entranceTitle : null;
    const tight = face.blocked.filter((b) => !doors.some((d) => d.from === b.from) && b.from !== written?.u0);
    const left = (s: { from: number; to: number }) => Math.max(0, Math.min(across(face, s.from), across(face, s.to)));
    const wide = (s: { from: number; to: number }) => Math.min(length, Math.max(across(face, s.from), across(face, s.to))) - left(s);
    const px = 1 / scale;
    /** Its caption has space for more than the name. */
    const roomy = length * scale > 260;
    const here = artworks.filter((a) => isOn(face, a));
    const drop = outcome?.hung?.face === face ? outcome.hung : null;
    return (
      <figure key={`${face.partition}/${face.axis}/${face.sign}/${face.d}/${face.u0}`} style={{ width: Math.max(NARROWEST, length * scale) }}>
        <figcaption>
          <b>{faces.indexOf(face) + 1}</b> <strong title={nameOfWall(faces, face)}>{nameOfWall(faces, face)}</strong> {(roomy || !here.length) && <span>{length.toFixed(1)} m</span>}
          {here.length > (roomy ? 0 : 1) && <button className="link" onClick={() => draft.commit(spaceEvenly(draft.plan, walls, face))}>Space evenly</button>}
        </figcaption>
        <svg ref={(el) => { drawings.current.set(face, el!); return () => void drawings.current.delete(face); }}
          className={`elevation ${room.finish} ${isDark(room.finish) ? 'dark' : ''}`} width={length * scale} height={top * scale} viewBox={`0 0 ${length} ${top}`} role="group" aria-label={nameOfWall(faces, face)}>
          <rect className="surface" width={length} height={top} />
          {tight.map((b) => <rect key={b.from} className="tight" x={left(b)} width={wide(b)} height={top}><title>Too close to the wall opposite to stand back from a picture</title></rect>)}
          {doors.map((d) => {
            const other = layout.room(d.rooms[0] === room.id ? d.rooms[1] : d.rooms[0])!;
            const shut = !hang.open.has(other.id);
            const lettering = Math.min(0.3, wide(d) / (other.name.length * 0.62));
            return (
              <g key={d.id} className={`doorway ${shut ? 'shut' : ''}`}>
                <title>{shut ? `The way into ${other.name}, closed while that is empty` : `The way into ${other.name}`}</title>
                <rect x={left(d)} y={top - d.height} width={wide(d)} height={d.height} strokeWidth={1.5 * px} />
                {lettering * scale > 6 && <text x={left(d) + wide(d) / 2} y={top - d.height / 2} fontSize={lettering}>{other.name}</text>}
              </g>
            );
          })}
          {written && (
            <text className="lettering" x={left({ from: written.u0, to: written.u1 })} y={top - TITLE.middle} fontSize={Math.min(1.1 * written.scale, (written.u1 - written.u0) / (title.length * 0.56))}>{title}</text>
          )}
          <line className="floorline" x1={0} x2={length} y1={top} y2={top} strokeWidth={4 * px} />
          {(dragging || selected) && <line className="centre-line" x1={0} x2={length} y1={top - HANG_HEIGHT} y2={top - HANG_HEIGHT} strokeWidth={px} />}

          {here.map((a) => {
            const on = a.photo.id === selected;
            const away = outcome?.id === a.photo.id;
            const [w, h] = [a.w / 2 + a.border, a.h / 2 + a.border];
            return (
              <g key={a.photo.id} className={`picture ${on ? 'on' : ''} ${away ? 'away' : ''}`} transform={`translate(${across(face, uOf(a))} ${top - a.y})`} data-photo={a.photo.id}
                tabIndex={0} role="button" aria-pressed={on} aria-label={titleOf(a.photo)} onFocus={() => !grab.current && !on && onSelect(a.photo.id)}>
                <Picture photo={a.photo} w={a.w} border={a.border} />
                {on && !away && (
                  <>
                    <rect className="outline" x={-w} y={-h} width={2 * w} height={2 * h} strokeWidth={3 * px} />
                    {([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => (
                      <rect key={`${sx}${sy}`} data-grip={`${sx},${sy}`} className={sx === sy ? 'grip fall' : 'grip rise'} x={sx * w - 5 * px} y={sy * h - 5 * px} width={10 * px} height={10 * px} strokeWidth={1.5 * px} />
                    ))}
                  </>
                )}
              </g>
            );
          })}
          {drop && (
            <>
              {drop.guides?.u != null && <line className="guide" x1={across(face, drop.guides.u)} x2={across(face, drop.guides.u)} y1={0} y2={top} strokeWidth={1.5 * px} />}
              {drop.guides?.y != null && <line className="guide" x1={0} x2={length} y1={top - drop.guides.y} y2={top - drop.guides.y} strokeWidth={1.5 * px} />}
              <g className="picture on" transform={`translate(${across(face, drop.place.u)} ${top - drop.place.y})`}>
                <Picture photo={outcome!.photo} w={drop.place.w} border={borderOf(frameFor(walls, outcome!.id))} />
                <text className="measure" y={((drop.place.w * outcome!.photo.height) / outcome!.photo.width) / 2 + 18 * px} fontSize={12 * px} strokeWidth={3 * px}>
                  {Math.round(drop.place.w * 100)} × {Math.round((drop.place.w * 100 * outcome!.photo.height) / outcome!.photo.width)} cm
                </text>
              </g>
            </>
          )}
        </svg>
      </figure>
    );
  };

  return (
    <div className={`walls ${dragging ? 'dragging' : ''} ${dropping ? 'dropping' : ''}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancel}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setDropping(true); } }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)} onDrop={onDrop}>
      <div className="elevations">
        <div className="scroller" ref={area}>{size.w > 0 && faces.map(drawingOf)}</div>
        <div className="plan-zoom">
          <button onClick={() => setZoom((z) => Math.min(6, z * 1.3))} aria-label="Zoom in">+</button>
          <button onClick={() => setZoom((z) => Math.max(0.5, z / 1.3))} aria-label="Zoom out">−</button>
          <button onClick={() => setZoom(1)}>Fit</button>
        </div>
      </div>
      <div className={`shelf ${outcome?.shelved ? 'target' : ''}`} ref={shelf}>
        {dragging && grab.current?.origin && !grab.current.grip ? (
          <p className="note">Drop it here to take it out of {room.name}. It returns to Automatic.</p>
        ) : shelved.length ? (
          <ul aria-label="Photographs that do not hang in this room">
            {shelved.map(({ photo, where }) => (
              <li key={photo.id} className={`${photo.visible ? '' : 'hidden'} ${outcome?.id === photo.id ? 'away' : ''}`} data-photo={photo.id} tabIndex={0} role="button" aria-label={`Hang ${titleOf(photo)}`}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); add(photo); } }}>
                <img src={photo.src.thumb} alt="" draggable={false} loading="lazy" style={{ aspectRatio: `${photo.width} / ${photo.height}`, backgroundImage: `url(${photo.placeholder})` }} />
                <span>{where}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">{list.length ? 'All your photographs hang in this room.' : 'You have no photographs yet. Drop some files on the walls, or add them on the right.'}</p>
        )}
      </div>
      <p className={`plan-hint ${complaint ? 'bad' : ''}`} role="status">
        {outcome?.full ? 'This is as large as it gets here, between the floor, the ceiling and whatever is beside it.' : complaint || (artworks.length ? HINT : list.length ? 'Drag a photograph from the shelf onto a wall, or click it and it finds a place by itself.' : 'Photographs you add here hang in this room, and visitors see them once you publish.')}
      </p>
      {outcome && !outcome.hung && <img className="carried" src={outcome.photo.src.thumb} alt="" style={{ left: outcome.x, top: outcome.y }} />}
    </div>
  );
}
