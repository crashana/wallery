/**
 * Hanging photographs by hand. As in edit.ts, every function that changes
 * something takes a plan and returns a new one.
 */
import { CORNER_MARGIN, type Face } from '../../museum/building.ts';
import { borderOf, fitOn, isOn, largest, MIN_PRINT, outer, placeOn, ROUNDING, spread, uOf, usualWidth, wallsIn, type Artwork, type Hangable, type Rect } from '../../museum/hang.ts';
import { HANG_HEIGHT, runs, type FloorPlan, type FrameStyle, type Hung, type Place, type Plan, type Room } from '../../museum/plan.ts';
import { tidy, withRoom } from '../plan/edit.ts';

export const roomOf = (plan: Plan, photoId: string) => plan.rooms.find((r) => r.photos.some((p) => p.id === photoId));

const itemIn = (room: Pick<Room, 'photos'>, id: string): Hung => room.photos.find((p) => p.id === id) ?? { id, place: null, frame: null };

const without = (plan: Plan, ids: ReadonlySet<string>): Plan =>
  plan.rooms.some((r) => r.photos.some((p) => ids.has(p.id)))
    ? { ...plan, rooms: plan.rooms.map((r) => (r.photos.some((p) => ids.has(p.id)) ? { ...r, photos: r.photos.filter((p) => !ids.has(p.id)) } : r)) }
    : plan;

/** Gives photographs to a room, in front of `before` or at the end; null takes them out of every room. */
export function sendTo(plan: Plan, ids: string[], roomId: string | null, before: string | null = null): Plan {
  const moving = ids.map((id) => itemIn(roomOf(plan, id) ?? { photos: [] }, id));
  const next = without(plan, new Set(ids));
  if (!plan.rooms.some((r) => r.id === roomId)) return next;
  return withRoom(next, roomId!, (r) => {
    const at = r.photos.findIndex((p) => p.id === before);
    const [front, back] = at < 0 ? [r.photos, []] : [r.photos.slice(0, at), r.photos.slice(at)];
    return { ...r, photos: [...front, ...moving.map((p) => ({ ...p, place: null })), ...back] };
  });
}

/** Another order for photographs that stay in their room. Places stay where they are and change hands, each keeping its size. */
export function reorder(plan: Plan, roomId: string, ids: string[], sizes: ReadonlyMap<string, Hangable>): Plan {
  return withRoom(plan, roomId, (r) => {
    const items = new Map(r.photos.map((p) => [p.id, p]));
    const slots = r.photos.flatMap((p) => (p.place ? [{ ...p.place, ratio: ratioOf(sizes.get(p.id)) }] : []));
    let next = 0;
    return {
      ...r,
      photos: ids.map((id) => {
        const item = items.get(id)!;
        if (!item.place) return item;
        const { ratio, ...slot } = slots[next++]!;
        return { ...item, place: { ...slot, w: tidy(slot.w * Math.sqrt(ratioOf(sizes.get(id)) / ratio)) } };
      }),
    };
  });
}

const ratioOf = (photo: Hangable | undefined): number => (photo ? photo.width / photo.height : 1);

// --- One room, and what hangs in it now --------------------------------------

export interface Walls<P extends Hangable = Hangable> {
  layout: FloorPlan;
  room: Room;
  faces: Face[];
  /** In walking order. */
  artworks: Artwork<P>[];
}

export function wallsOfRoom<P extends Hangable>(layout: FloorPlan, roomId: string, artworks: Artwork<P>[]): Walls<P> | null {
  const room = layout.room(roomId);
  return room ? { layout, room, faces: wallsIn(layout, room), artworks: artworks.filter((a) => a.roomId === roomId) } : null;
}

const tidyPlace = ({ axis, sign, d, u, y, w }: Place): Place => ({ axis, sign, d, u: tidy(u), y: tidy(y), w: tidy(w) });

const placeOf = (a: Artwork): Place => tidyPlace({ axis: a.axis, sign: a.sign, d: a.axis === 0 ? a.x : a.z, u: uOf(a), y: a.y, w: a.w });

export const isByHand = (room: Pick<Room, 'photos'>): boolean => room.photos.some((p) => p.place);

/**
 * Before one picture is moved, all others are made to stay where they are, and
 * the museum stops adding to the room. Otherwise the rest would rearrange itself.
 */
export function takeOver(plan: Plan, { room, artworks }: Walls): Plan {
  const here = new Set(artworks.map((a) => a.photo.id));
  const others = new Set(plan.rooms.filter((r) => r.id !== room.id).flatMap((r) => r.photos.map((p) => p.id)).filter((id) => here.has(id)));
  return withRoom(without(plan, others), room.id, (r) => ({
    ...r,
    automatic: false,
    photos: [...artworks.map((a) => ({ ...itemIn(r, a.photo.id), place: placeOf(a) })), ...r.photos.filter((p) => !here.has(p.id))],
  }));
}

/** Everything in the room goes where the museum thinks best. */
export const letMuseum = (plan: Plan, roomId: string): Plan => withRoom(plan, roomId, (r) => ({ ...r, photos: r.photos.map((p) => ({ ...p, place: null })) }));

/** Puts a photograph in a place, wherever it was before. */
export function hangAt(plan: Plan, walls: Walls, id: string, place: Place): Plan {
  const from = roomOf(plan, id);
  const taken = takeOver(plan, walls);
  const item = itemIn(from ?? { photos: [] }, id);
  const next = roomOf(taken, id)?.id === walls.room.id ? taken : without(taken, new Set([id]));
  const hung = { ...item, place: tidyPlace(place) };
  return withRoom(next, walls.room.id, (r) => ({ ...r, photos: r.photos.some((p) => p.id === id) ? r.photos.map((p) => (p.id === id ? hung : p)) : [...r.photos, hung] }));
}

/** Out of the room; what hangs beside it stays. */
export const takeDown = (plan: Plan, walls: Walls, id: string): Plan => without(takeOver(plan, walls), new Set([id]));

export const setFrame = (plan: Plan, roomId: string, id: string, frame: FrameStyle | null): Plan =>
  withRoom(plan, roomId, (r) => ({ ...r, photos: r.photos.map((p) => (p.id === id ? { ...p, frame } : p)) }));

// --- Where things go ----------------------------------------------------------

type Wish = Pick<Place, 'u' | 'y' | 'w'>;

export const frameFor = ({ room }: Walls, id: string): FrameStyle => itemIn(room, id).frame ?? room.frame;

const othersOn = ({ artworks }: Walls, face: Face, id: string): Rect[] => artworks.filter((a) => a.photo.id !== id && isOn(face, a)).map(outer);

/** Where a photograph would end up if it were let go here. Null when this wall has no space for it. */
export const settleOn = (walls: Walls, face: Face, photo: Hangable, wish: Wish): Place | null =>
  placeOn(walls.room, face, photo, frameFor(walls, photo.id), wish, othersOn(walls, face, photo.id));

const CENTRED = { u: 0, y: 0 };

/**
 * Another size for a picture where it hangs. It grows `towards` one side, and
 * where something is in the way there it grows to the other; it never jumps
 * over a neighbour. The result is the size closest to `w` that is possible.
 */
export function resizeOn(walls: Walls, face: Face, photo: Hangable, at: Wish, w: number, towards = CENTRED): Place | null {
  const frame = frameFor(walls, photo.id);
  const others = othersOn(walls, face, photo.id);
  const fits = (width: number) => {
    const du = (width - at.w) / 2;
    const dy = (du * photo.height) / photo.width;
    // Whichever is larger, before or after, covers the other.
    const [pu, py] = [Math.abs(du) + ROUNDING, Math.abs(dy) + ROUNDING];
    const wish = { u: at.u + towards.u * du, y: at.y + towards.y * dy, w: width };
    return fitOn(walls.room, face, photo, frame, wish, others, { u: [at.u - pu, at.u + pu], y: [at.y - py, at.y + py] });
  };
  const wanted = Math.max(MIN_PRINT, w);
  return fits(wanted) ?? (wanted > at.w ? largest(at.w, wanted, fits) : null);
}

/** The same, but it may go anywhere on this wall to get the size that was asked for. */
export function sizeOn(walls: Walls, face: Face, photo: Hangable, at: Wish, w: number): Place | null {
  const here = resizeOn(walls, face, photo, at, w);
  return here && Math.abs(here.w - w) < 1e-3 ? here : settleOn(walls, face, photo, { ...at, w });
}

/** The usual print for this room, wherever there is space for it: on the wall that has the most. */
export function findPlace(walls: Walls, photo: Hangable): Place | null {
  const w = usualWidth(walls.layout, walls.room, photo);
  const spots = walls.faces.flatMap((face) => {
    const taken = othersOn(walls, face, photo.id).map((r) => ({ from: r.u - r.w / 2, to: r.u + r.w / 2 }));
    return runs(face, [...face.blocked, ...taken]).map(([from, to]) => ({ face, length: to - from, u: (from + to) / 2 }));
  });
  for (const { face, u } of spots.sort((a, b) => Number(a.face.spare) - Number(b.face.spare) || b.length - a.length)) {
    const place = settleOn(walls, face, photo, { u, y: HANG_HEIGHT, w });
    if (place && place.w > w * 0.6) return place;
  }
  return null;
}

export interface Guides {
  /** Positions to draw a line at. */
  u: number | null;
  y: number | null;
}

/** Lines a picture up with the centre line, the middle of the wall and its neighbours, once it is within `reach` of them. */
export function snapOn(walls: Walls, face: Face, photo: Hangable, wish: Wish, reach: number): Wish & { guides: Guides } {
  const border = borderOf(frameFor(walls, photo.id));
  const size = { w: wish.w + 2 * border, h: (wish.w * photo.height) / photo.width + 2 * border };
  const others = othersOn(walls, face, photo.id);
  const [from, to] = runs(face, face.blocked).find(([a, b]) => wish.u >= a && wish.u <= b) ?? [face.u0, face.u1];

  const beside = others.filter((o) => Math.abs(o.y - wish.y) < (o.h + size.h) / 2 && o.u > from && o.u < to).sort((a, b) => a.u - b.u);
  const before = beside.filter((o) => o.u < wish.u);
  const after = beside.filter((o) => o.u >= wish.u);
  const [l2, l1, r1, r2] = [before.at(-2), before.at(-1), after[0], after[1]];
  const start = (o: Rect) => o.u - o.w / 2;
  const end = (o: Rect) => o.u + o.w / 2;
  const u = [
    (from + to) / 2,
    ((l1 ? end(l1) : from) + (r1 ? start(r1) : to)) / 2,
    ...others.map((o) => o.u),
    // As far from the next one as that is from the one after it.
    ...(l1 && l2 ? [end(l1) + (start(l1) - end(l2)) + size.w / 2] : []),
    ...(r1 && r2 ? [start(r1) - (start(r2) - end(r1)) - size.w / 2] : []),
  ].map((at) => ({ at, line: at }));
  const y = [HANG_HEIGHT, ...others.map((o) => o.y)].map((at) => ({ at, line: at })).concat(
    others.flatMap((o) => [1, -1].map((s) => ({ at: o.y + (s * (o.h - size.h)) / 2, line: o.y + (s * o.h) / 2 }))),
  );
  const pick = (value: number, options: { at: number; line: number }[]) =>
    options.filter((o) => Math.abs(o.at - value) < reach).sort((a, b) => Math.abs(a.at - value) - Math.abs(b.at - value))[0];
  const [su, sy] = [pick(wish.u, u), pick(wish.y, y)];
  return { u: su?.at ?? wish.u, y: sy?.at ?? wish.y, w: wish.w, guides: { u: su?.line ?? null, y: sy?.line ?? null } };
}

/** Gives the pictures on a wall equal gaps. Ones that hang above each other stay together. */
export function spaceEvenly(plan: Plan, walls: Walls, face: Face): Plan {
  const moved = new Map<string, number>();
  for (const [from, to] of runs(face, face.blocked)) {
    const here = walls.artworks.filter((a) => isOn(face, a) && uOf(a) > from && uOf(a) < to).map((a) => ({ id: a.photo.id, ...outer(a) })).sort((a, b) => a.u - a.w / 2 - (b.u - b.w / 2));
    const columns: { from: number; to: number; ids: { id: string; u: number }[] }[] = [];
    for (const p of here) {
      const [a, b] = [p.u - p.w / 2, p.u + p.w / 2];
      const last = columns.at(-1);
      if (last && a < last.to) {
        last.to = Math.max(last.to, b);
        last.ids.push(p);
      } else columns.push({ from: a, to: b, ids: [p] });
    }
    const widths = columns.map((c) => c.to - c.from);
    const total = widths.reduce((sum, w) => sum + w, 0);
    const margin = total + 0.3 * columns.length < to - from - 2 * CORNER_MARGIN ? CORNER_MARGIN : 0.1;
    spread(to - from - 2 * margin, widths).forEach((start, i) => {
      const by = from + margin + start - columns[i]!.from;
      for (const { id, u } of columns[i]!.ids) moved.set(id, u + by);
    });
  }
  return withRoom(takeOver(plan, walls), walls.room.id, (r) => ({
    ...r,
    photos: r.photos.map((p) => (p.place && moved.has(p.id) ? { ...p, place: { ...p.place, u: tidy(moved.get(p.id)!) } } : p)),
  }));
}

// --- Names --------------------------------------------------------------------

/** z runs south and x runs east; a wall is named after the side of the room it is on. */
const SIDES = { '2,1': 'North', '2,-1': 'South', '0,1': 'West', '0,-1': 'East' } as Record<string, string>;
const TOWARDS = { '2,1': 'south', '2,-1': 'north', '0,1': 'east', '0,-1': 'west' } as Record<string, string>;

export function nameOfWall(faces: Face[], face: Face): string {
  const key = `${face.axis},${face.sign}`;
  if (face.partition === null) {
    const alike = faces.filter((f) => f.partition === null && f.axis === face.axis && f.sign === face.sign);
    return `${SIDES[key]} wall${alike.length > 1 ? ` ${alike.indexOf(face) + 1}` : ''}`;
  }
  const several = faces.some((f) => (f.partition ?? 0) > 0);
  return `Free wall${several ? ` ${face.partition + 1}` : ''}, ${TOWARDS[key]} side`;
}
