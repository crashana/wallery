import type { RGB } from './lighting/palette.ts';
import { lightFor, type RoomLight } from './lighting/presets.ts';
import { doorsOn, runs, type Area, type Door, type Finish, type FloorPlan, type Room, type TitlePlace } from './plan.ts';
import { depth, isReversed, width, type Wall } from './shape.ts';

/**
 * Turns the plan into flat, axis-aligned, one-sided surfaces: exactly the faces a
 * visitor can see, with no hidden geometry. The same list is drawn, lit and
 * walked against.
 *
 * A surface lies in the plane `axis = d` and faces `sign` along that axis. Its two
 * in-plane coordinates are (u, v): x-facing → (z, y), y-facing → (x, z), z-facing → (x, y).
 */
export type Material = Finish | 'floor' | 'ceiling' | 'emitter' | 'bench';

export interface Span2 {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

export interface Surface extends Span2 {
  axis: 0 | 1 | 2;
  sign: 1 | -1;
  d: number;
  material: Material;
  holes: Span2[];
  /** Lightmap texels per metre. */
  density: number;
  /** For emitters: the light they give, and the colour they are drawn in. */
  glow?: { light: RGB; panel: RGB };
  /** Room or doorway it belongs to; the light baker searches zone by zone. */
  zone: number;
}

type Unzoned = Omit<Surface, 'zone'>;

export interface Stretch {
  from: number;
  to: number;
}

/** A wall as someone in the room sees it. */
export interface Face extends Wall {
  height: number;
  /** True when u falls from the viewer's left to right. */
  reverse: boolean;
  /** Which free-standing wall of the room this is a side of. */
  partition: number | null;
  /** A free-standing wall that is only put up when it is needed. */
  spare: boolean;
  /** What it looks at across the room. */
  across: Facing[];
  /** Where nothing can hang: doors, the title, and corners too narrow to stand back in. */
  blocked: Stretch[];
}

/** A run of wall for the museum to hang pictures on. */
export interface HangingSpan {
  face: Face;
  u0: number;
  u1: number;
  /** Free floor in front of it. The narrow end of a free-standing wall does not count. */
  clear: number;
}

/** A wall opposite: how far away it is, and which stretch it covers. */
interface Facing {
  distance: number;
  u0: number;
  u1: number;
}

export interface Building {
  plan: FloorPlan;
  rooms: Room[];
  doors: Door[];
  surfaces: Surface[];
  lightOf: (room: Room) => RoomLight;
}

const WALL = 16;
const FLAT = 9;
const SMALL = 12;
const SKYLIGHT_DEPTH = 0.55;
/** Left free by the museum at the ends of a wall. */
export const CORNER_MARGIN = 0.55;
const MIN_SPAN = 1.3;
/** Lower walls than this carry nothing unless it is put there by hand. */
const LOW_WALL = 2.1;

/** The building as it stands for one exhibition: rooms in use, and no spare wall without a picture. */
export function openRooms(plan: FloorPlan, open: ReadonlySet<string>, bare: ReadonlySet<string> = new Set()): { rooms: Room[]; doors: Door[] } {
  return {
    rooms: plan.rooms.filter((r) => open.has(r.id)).map((r) => (bare.has(r.id) ? { ...r, partitions: r.partitions.filter((p) => !p.spare) } : r)),
    doors: plan.doors.filter((d) => d.rooms.every((id) => open.has(id))),
  };
}

function boxFaces(a: Area, y0: number, y1: number, material: Material, faces: { top?: boolean; bottom?: boolean }, density: number): Unzoned[] {
  const base = { material, holes: [], density };
  const out: Unzoned[] = [
    { ...base, axis: 0, sign: -1, d: a.x0, u0: a.z0, u1: a.z1, v0: y0, v1: y1 },
    { ...base, axis: 0, sign: 1, d: a.x1, u0: a.z0, u1: a.z1, v0: y0, v1: y1 },
    { ...base, axis: 2, sign: -1, d: a.z0, u0: a.x0, u1: a.x1, v0: y0, v1: y1 },
    { ...base, axis: 2, sign: 1, d: a.z1, u0: a.x0, u1: a.x1, v0: y0, v1: y1 },
  ];
  if (faces.top) out.push({ ...base, axis: 1, sign: 1, d: y1, u0: a.x0, u1: a.x1, v0: a.z0, v1: a.z1 });
  if (faces.bottom) out.push({ ...base, axis: 1, sign: -1, d: y0, u0: a.x0, u1: a.x1, v0: a.z0, v1: a.z1 });
  return out;
}

export function buildBuilding(
  plan: FloorPlan,
  open: ReadonlySet<string>,
  bare?: ReadonlySet<string>,
  lightOf: (room: Room) => RoomLight = lightFor,
): Building {
  const { rooms, doors } = openRooms(plan, open, bare);
  const surfaces: Surface[] = [];
  let zone = 0;
  const add = (...list: Unzoned[]) => surfaces.push(...list.map((s) => ({ ...s, zone })));

  for (const room of rooms) {
    zone++;
    const { sky, panel } = lightOf(room);
    const skylights = sky ? room.skylights : [];
    for (const t of room.tiles) {
      const flat = { u0: t.x0, u1: t.x1, v0: t.z0, v1: t.z1 };
      const above = skylights.filter((s) => s.x0 >= t.x0 && s.x1 <= t.x1 && s.z0 >= t.z0 && s.z1 <= t.z1);
      add(
        { axis: 1, sign: 1, d: 0, ...flat, holes: [], material: 'floor', density: FLAT },
        {
          axis: 1, sign: -1, d: room.height, ...flat,
          holes: above.map((s) => ({ u0: s.x0, u1: s.x1, v0: s.z0, v1: s.z1 })),
          material: 'ceiling', density: FLAT,
        },
      );
    }

    for (const w of room.walls) {
      add({
        ...w, v0: 0, v1: room.height,
        holes: doorsOn(doors, room.id, w).map((door) => ({ u0: door.from, u1: door.to, v0: 0, v1: door.height })),
        material: room.finish, density: WALL,
      });
    }

    for (const s of skylights) {
      // A shaft seen from inside, closed by a luminous panel.
      const top = room.height + SKYLIGHT_DEPTH;
      for (const f of boxFaces(s, room.height, top, 'ceiling', {}, 6)) add({ ...f, sign: f.sign === 1 ? -1 : 1 });
      add({ axis: 1, sign: -1, d: top, u0: s.x0, u1: s.x1, v0: s.z0, v1: s.z1, holes: [], material: 'emitter', density: 1, glow: { light: sky!, panel } });
    }

    for (const p of room.partitions) add(...boxFaces(p, 0, p.height, room.finish, { top: true }, WALL));

    for (const p of room.benches) {
      const inset = { x0: p.x0 + 0.1, x1: p.x1 - 0.1, z0: p.z0 + 0.1, z1: p.z1 - 0.1 };
      add(...boxFaces(inset, 0, 0.34, 'bench', {}, SMALL));
      add(...boxFaces(p, 0.34, 0.45, 'bench', { top: true, bottom: true }, SMALL));
    }
  }

  for (const door of doors) {
    zone++;
    const p0 = Math.min(...door.planes);
    const p1 = Math.max(...door.planes);
    const { from, to, height } = door;
    const nearer = rooms.find((r) => r.id === door.rooms[0])!;
    const reveal = { material: nearer.finish, holes: [], density: SMALL };
    const flat = door.axis === 'x' ? { u0: p0, u1: p1, v0: from, v1: to } : { u0: from, u1: to, v0: p0, v1: p1 };
    const jambAxis = door.axis === 'x' ? 2 : 0;
    add(
      { axis: 1, sign: 1, d: 0, ...flat, holes: [], material: 'floor', density: SMALL },
      { axis: 1, sign: -1, d: height, ...flat, ...reveal },
      { axis: jambAxis, sign: 1, d: from, u0: p0, u1: p1, v0: 0, v1: height, ...reveal },
      { axis: jambAxis, sign: -1, d: to, u0: p0, u1: p1, v0: 0, v1: height, ...reveal },
    );
  }
  return { plan, rooms, doors, surfaces, lightOf };
}

/** Splits a surface with holes into solid rectangles. */
export function solidPieces(s: Surface): Span2[] {
  if (!s.holes.length) return [{ u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1 }];
  const cuts = [...new Set([s.u0, s.u1, ...s.holes.flatMap((h) => [h.u0, h.u1])])]
    .filter((u) => u >= s.u0 && u <= s.u1)
    .sort((a, b) => a - b);
  const pieces: Span2[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const u0 = cuts[i]!;
    const u1 = cuts[i + 1]!;
    const middle = (u0 + u1) / 2;
    const holes = s.holes.filter((h) => h.u0 < middle && h.u1 > middle).sort((a, b) => a.v0 - b.v0);
    let v = s.v0;
    for (const h of holes) {
      if (h.v0 > v) pieces.push({ u0, u1, v0: v, v1: h.v0 });
      v = Math.max(v, h.v1);
    }
    if (v < s.v1) pieces.push({ u0, u1, v0: v, v1: s.v1 });
  }
  return pieces;
}

/** Walls closer together than this leave no room to stand back from a picture. */
const TIGHT = 1.4;
const FAR = 20;

/** Free floor in front of a stretch of wall, ignoring anything that covers less than `least` of it. */
export const clearance = (across: Facing[], u0: number, u1: number, least = 0): number =>
  Math.min(FAR, ...across.filter((o) => Math.min(o.u1, u1) - Math.max(o.u0, u0) > least).map((o) => o.distance));

function opposite(room: Room, { axis, sign, d }: Pick<Wall, 'axis' | 'sign' | 'd'>, self?: Area): Facing[] {
  const across = [
    ...room.walls.filter((w) => w.axis === axis && w.sign !== sign).map((w) => ({ at: w.d, u0: w.u0, u1: w.u1 })),
    ...room.partitions.filter((p) => p !== self).map((p) =>
      axis === 0 ? { at: sign === 1 ? p.x0 : p.x1, u0: p.z0, u1: p.z1 } : { at: sign === 1 ? p.z0 : p.z1, u0: p.x0, u1: p.x1 },
    ),
  ];
  return across.map(({ at, u0, u1 }) => ({ distance: (at - d) * sign, u0, u1 })).filter((o) => o.distance > -1e-6);
}

/** Every wall of a room that can carry pictures, in the order a visitor walks them. */
export function facesOf(room: Room, doors: Door[], title: TitlePlace | null = null): Face[] {
  const face = (wall: Wall, height: number, openings: Door[], partition: number | null = null): Face => {
    const self = partition === null ? undefined : room.partitions[partition];
    const facing = opposite(room, wall, self);
    const blocked = [
      ...openings,
      ...facing.filter((o) => o.distance < TIGHT).map((o) => ({ from: o.u0, to: o.u1 })),
      ...(title && title.axis === wall.axis && title.sign === wall.sign && title.d === wall.d ? [{ from: title.u0, to: title.u1 }] : []),
    ];
    return {
      ...wall, height, partition, spare: self?.spare ?? false, reverse: isReversed(wall),
      across: facing.filter((o) => o.distance >= TIGHT),
      blocked: blocked.filter((o) => o.to > wall.u0 && o.from < wall.u1).map(({ from, to }) => ({ from, to })),
    };
  };
  return [
    ...room.walls.map((wall) => face(wall, room.height, doorsOn(doors, room.id, wall))),
    ...room.partitions.flatMap((p, i) => sidesOf(p).map((wall) => face(wall, p.height, [], i))),
  ];
}

/** The two long sides of a free-standing wall. */
export const sidesOf = (p: Area): Wall[] =>
  depth(p) > width(p)
    ? [{ axis: 0, sign: -1, d: p.x0, u0: p.z0, u1: p.z1 }, { axis: 0, sign: 1, d: p.x1, u0: p.z0, u1: p.z1 }]
    : [{ axis: 2, sign: -1, d: p.z0, u0: p.x0, u1: p.x1 }, { axis: 2, sign: 1, d: p.z1, u0: p.x0, u1: p.x1 }];

/** Stretches of these walls that are long enough for pictures, clear of what `taken` says hangs there already. */
export function hangingSpans(faces: Face[], taken: (face: Face) => Stretch[] = () => []): HangingSpan[] {
  return faces.filter((f) => f.height >= LOW_WALL).flatMap((face) => {
    const margin = face.partition === null ? CORNER_MARGIN : 0.35;
    const found = runs(face, [...face.blocked, ...taken(face)]).map(([from, to]): HangingSpan => {
      const u0 = from + margin;
      const u1 = to - margin;
      return { face, u0, u1, clear: clearance(face.across, u0, u1, 1) };
    });
    return (face.reverse ? found.reverse() : found).filter((s) => s.u1 - s.u0 >= MIN_SPAN);
  });
}
