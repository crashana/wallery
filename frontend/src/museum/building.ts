import type { RGB } from './lighting/palette.ts';
import { lightFor, type RoomLight } from './lighting/presets.ts';
import { DOORS, ROOMS, type Area, type Door, type Finish, type Room } from './plan.ts';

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

/** A run of wall that can carry pictures; `reverse` when u falls from the viewer's left to right. */
export interface HangingSpan {
  roomId: string;
  axis: 0 | 2;
  sign: 1 | -1;
  d: number;
  u0: number;
  u1: number;
  reverse: boolean;
  /** Free-standing walls are filled after the perimeter. */
  partition: boolean;
}

export interface Building {
  rooms: Room[];
  doors: Door[];
  surfaces: Surface[];
}

const WALL = 16;
const FLAT = 9;
const SMALL = 12;
const SKYLIGHT_DEPTH = 0.55;
const CORNER_MARGIN = 0.55;
const MIN_SPAN = 1.3;

/** The building as it stands for one exhibition: rooms in use, and no free-standing wall without a picture. */
export function openRooms(open: ReadonlySet<string>, bare: ReadonlySet<string> = new Set()): { rooms: Room[]; doors: Door[] } {
  return {
    rooms: ROOMS.filter((r) => open.has(r.id)).map((r) => (bare.has(r.id) ? { ...r, partitions: [] } : r)),
    doors: DOORS.filter((d) => d.rooms.every((id) => open.has(id))),
  };
}

const wallsOf = (b: Area) =>
  [
    { side: 'west', axis: 0, sign: 1, d: b.x0, u0: b.z0, u1: b.z1 },
    { side: 'north', axis: 2, sign: 1, d: b.z0, u0: b.x0, u1: b.x1 },
    { side: 'east', axis: 0, sign: -1, d: b.x1, u0: b.z0, u1: b.z1 },
    { side: 'south', axis: 2, sign: -1, d: b.z1, u0: b.x0, u1: b.x1 },
  ] as const;

const doorsOnWall = (doors: Door[], roomId: string, axis: 0 | 2, d: number) =>
  doors.filter((door) => (door.axis === 'x' ? 0 : 2) === axis && door.rooms.some((id, i) => id === roomId && door.planes[i] === d));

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

export function buildBuilding(open: ReadonlySet<string>, bare?: ReadonlySet<string>, lightOf: (room: Room) => RoomLight = (room) => lightFor(room)): Building {
  const { rooms, doors } = openRooms(open, bare);
  const surfaces: Surface[] = [];
  let zone = 0;
  const add = (...list: Unzoned[]) => surfaces.push(...list.map((s) => ({ ...s, zone })));

  for (const room of rooms) {
    zone++;
    const b = room.bounds;
    const { sky, panel } = lightOf(room);
    const skylights = sky ? room.skylights : [];
    const flat = { u0: b.x0, u1: b.x1, v0: b.z0, v1: b.z1 };
    add({ axis: 1, sign: 1, d: 0, ...flat, holes: [], material: 'floor', density: FLAT });
    add({
      axis: 1, sign: -1, d: room.height, ...flat,
      holes: skylights.map((s) => ({ u0: s.x0, u1: s.x1, v0: s.z0, v1: s.z1 })),
      material: 'ceiling', density: FLAT,
    });

    for (const w of wallsOf(b)) {
      add({
        axis: w.axis, sign: w.sign, d: w.d, u0: w.u0, u1: w.u1, v0: 0, v1: room.height,
        holes: doorsOnWall(doors, room.id, w.axis, w.d).map((door) => ({ u0: door.from, u1: door.to, v0: 0, v1: door.height })),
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
  return { rooms, doors, surfaces };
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

/** Wall runs of one room, in the order a visitor walks them. */
export function hangingSpans(room: Room, doors: Door[]): HangingSpan[] {
  const walls = wallsOf(room.bounds);
  const start = walls.findIndex((w) => w.side === room.firstWall);
  const spans: HangingSpan[] = [];

  for (let i = 0; i < 4; i++) {
    const w = walls[(start + i) % 4]!;
    const reverse = w.side === 'west' || w.side === 'south';
    const base = { roomId: room.id, axis: w.axis, sign: w.sign, d: w.d, reverse, partition: false };
    const runs: HangingSpan[] = [];
    let u = w.u0;
    for (const door of doorsOnWall(doors, room.id, w.axis, w.d).sort((a, b) => a.from - b.from)) {
      runs.push({ ...base, u0: u + CORNER_MARGIN, u1: door.from - CORNER_MARGIN });
      u = door.to;
    }
    runs.push({ ...base, u0: u + CORNER_MARGIN, u1: w.u1 - CORNER_MARGIN });
    spans.push(...(reverse ? runs.reverse() : runs));
  }

  for (const p of room.partitions) {
    const alongZ = p.z1 - p.z0 > p.x1 - p.x0;
    const [u0, u1] = alongZ ? [p.z0, p.z1] : [p.x0, p.x1];
    const faces: [1 | -1, number][] = alongZ ? [[-1, p.x0], [1, p.x1]] : [[-1, p.z0], [1, p.z1]];
    for (const [sign, d] of faces) {
      const axis = alongZ ? 0 : 2;
      const reverse = axis === 0 ? sign === 1 : sign === -1;
      spans.push({ roomId: room.id, axis, sign, d, u0: u0 + 0.35, u1: u1 - 0.35, reverse, partition: true });
    }
  }
  return spans.filter((s) => s.u1 - s.u0 >= MIN_SPAN);
}
