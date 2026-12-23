/**
 * Changes to a floor plan. Every function takes a plan and returns a new one in
 * which doors, skylights, benches, photographs and the entrance still fit the rooms.
 */
import { sidesOf } from '../../museum/building.ts';
import { nearestWall } from '../../museum/hang.ts';
import { isReachable, layOut, WALL_THICKNESS, type Area, type Door, type Hung, type Partition, type Place, type Plan, type RoomPlan } from '../../museum/plan.ts';
import { boundsOf, contains, depth, isOnePiece, overlap, tilesOf, wallLoops, width, type Wall } from '../../museum/shape.ts';

export const GRID = 0.2;
/** Shortest side of a room. */
export const MIN_SIDE = 2;
export const MIN_DOOR = 1;
/** Two walls this far apart can share a doorway. */
export const MIN_GAP = 0.2;
const MAX_GAP = 1.2;
/** Wall left standing beside a door. */
const JAMB = 0.2;
const DOOR = { width: 2.6, height: 3 };
export const PARTITION_THICKNESS = 0.4;
export const BENCH_DEPTH = 0.56;

export type Item = 'partitions' | 'benches';

export const tidy = (v: number): number => Math.round(v * 1000) / 1000;
export const onGrid = (v: number, step = GRID): number => tidy(Math.round(v / step) * step);
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high);

const newId = (kind: string) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;

export const areaOf = (x0: number, z0: number, x1: number, z1: number): Area => ({
  x0: tidy(Math.min(x0, x1)), x1: tidy(Math.max(x0, x1)), z0: tidy(Math.min(z0, z1)), z1: tidy(Math.max(z0, z1)),
});
export const shift = <A extends Area>(a: A, dx: number, dz: number): A => ({
  ...a, x0: tidy(a.x0 + dx), x1: tidy(a.x1 + dx), z0: tidy(a.z0 + dz), z1: tidy(a.z1 + dz),
});

const wallCache = new WeakMap<Area[], Wall[]>();
export function wallsOf(room: Pick<RoomPlan, 'parts'>): Wall[] {
  let walls = wallCache.get(room.parts);
  if (!walls) wallCache.set(room.parts, (walls = wallLoops(room.parts).flat()));
  return walls;
}

/** Whether an area lies on the floor of the room, all of it. */
export function isInside(parts: Area[], a: Area): boolean {
  const covered = tilesOf(parts).reduce((sum, t) => sum + Math.max(0, Math.min(t.x1, a.x1) - Math.max(t.x0, a.x0)) * Math.max(0, Math.min(t.z1, a.z1) - Math.max(t.z0, a.z0)), 0);
  return covered > width(a) * depth(a) - 1e-6;
}

/** The most a plan may hold; the server refuses anything beyond. */
export function outgrown(plan: Plan): string | null {
  if (plan.rooms.length > 60) return 'A museum has at most 60 rooms.';
  if (plan.rooms.some((r) => r.parts.length > 12)) return 'A room has at most 12 parts.';
  if (plan.rooms.some((r) => r.partitions.length > 30 || r.benches.length > 30)) return 'A room has at most 30 benches and 30 free-standing walls.';
  if (plan.rooms.some((r) => r.parts.some((p) => Math.min(p.x0, p.z0) < -250 || Math.max(p.x1, p.z1) > 250))) return 'That is too far out. Rooms stay within 250 metres of the middle.';
  return null;
}

// --- Doors -------------------------------------------------------------------

/** Where two rooms stand wall to wall, so a door can join them. */
export interface Passage extends Pick<Door, 'rooms' | 'axis' | 'planes'> {
  from: number;
  to: number;
}

export function passagesBetween(a: RoomPlan, b: RoomPlan): Passage[] {
  const found: Passage[] = [];
  for (const wa of wallsOf(a)) {
    for (const wb of wallsOf(b)) {
      if (wa.axis !== wb.axis || wa.sign === wb.sign) continue;
      const gap = (wa.d - wb.d) * wa.sign;
      if (gap < MIN_GAP - 1e-6 || gap > MAX_GAP + 1e-6) continue;
      const from = tidy(Math.max(wa.u0, wb.u0) + JAMB);
      const to = tidy(Math.min(wa.u1, wb.u1) - JAMB);
      if (to - from < MIN_DOOR - 1e-6) continue;
      found.push({ rooms: [a.id, b.id], axis: wa.axis === 0 ? 'x' : 'z', planes: [wa.d, wb.d], from, to });
    }
  }
  return found;
}

const sharesWall = (door: Door, p: Passage) => door.axis === p.axis && door.planes.some((d) => p.planes.includes(d));

/** What is left of a passage beside the doors already in those walls. */
function freeStretches(p: Passage, doors: Door[]): Passage[] {
  const taken = doors.filter((d) => sharesWall(d, p)).map((d) => ({ from: d.from - 0.3, to: d.to + 0.3 })).sort((a, b) => a.from - b.from);
  const out: Passage[] = [];
  let from = p.from;
  for (const t of [...taken, { from: p.to, to: Infinity }]) {
    if (Math.min(t.from, p.to) - from >= MIN_DOOR - 1e-6) out.push({ ...p, from: tidy(from), to: tidy(Math.min(t.from, p.to)) });
    from = Math.max(from, t.to);
  }
  return out;
}

const roomIn = (plan: Plan, id: string) => plan.rooms.find((r) => r.id === id);

const doorHeight = (plan: Plan, rooms: Door['rooms'], wanted: number) =>
  tidy(Math.max(2, Math.min(wanted, ...rooms.map((id) => roomIn(plan, id)!.height - 0.6))));

function doorIn(plan: Plan, p: Passage, middle: number, size: number, height: number, id: string): Door {
  const w = Math.min(size, p.to - p.from);
  const from = clamp(onGrid(middle - w / 2, 0.1), p.from, tidy(p.to - w));
  return { id, rooms: p.rooms, axis: p.axis, planes: p.planes, from: tidy(from), to: tidy(from + w), height: doorHeight(plan, p.rooms, height) };
}

/** Moves doors along with the walls they are in. A door whose rooms have parted is dropped. */
function fitDoors(plan: Plan): Plan {
  const doors: Door[] = [];
  for (const door of plan.doors) {
    const [a, b] = door.rooms.map((id) => roomIn(plan, id));
    if (!a || !b) continue;
    const middle = (door.from + door.to) / 2;
    const distance = (p: Passage) =>
      (p.axis === door.axis ? 0 : 1000) + Math.abs(p.planes[0] - door.planes[0]) + Math.abs(clamp(middle, p.from, p.to) - middle);
    const best = passagesBetween(a, b).flatMap((p) => freeStretches(p, doors)).sort((p, q) => distance(p) - distance(q))[0];
    if (!best) continue;
    const at = best.axis === door.axis ? middle : (best.from + best.to) / 2;
    const stays = best.axis === door.axis && best.planes.every((d, i) => d === door.planes[i]) && door.from >= best.from && door.to <= best.to;
    doors.push(stays ? { ...door, height: doorHeight(plan, door.rooms, door.height) } : doorIn(plan, best, at, door.to - door.from, door.height, door.id));
  }
  return { ...plan, doors };
}

/** Gives a room a door if nothing leads to it yet and something it touches can be reached. */
function connect(plan: Plan, id: string): Plan {
  const layout = layOut(plan);
  const first = layout.entrance.id === id;
  if (isReachable(layout, id) && (!first || layout.doors.some((d) => d.rooms.includes(id)))) return plan;
  const room = roomIn(plan, id)!;
  const best = plan.rooms
    .filter((other) => other.id !== id && (first || isReachable(layout, other.id)))
    .flatMap((other) => passagesBetween(other, room))
    .flatMap((p) => freeStretches(p, plan.doors))
    .sort((p, q) => q.to - q.from - (p.to - p.from))[0];
  if (!best) return plan;
  return { ...plan, doors: [...plan.doors, doorIn(plan, best, (best.from + best.to) / 2, DOOR.width, DOOR.height, newId('door'))] };
}

/** The door a click at this point would make, if there is a wall to put it in. */
export function doorAt(plan: Plan, x: number, z: number, reach: number): Door | null {
  let best: Door | null = null;
  let nearest = reach;
  plan.rooms.forEach((a, i) => {
    for (const b of plan.rooms.slice(i + 1)) {
      if (!overlap(grow(boundsOf(a.parts), MAX_GAP), boundsOf(b.parts))) continue;
      for (const p of passagesBetween(a, b).flatMap((q) => freeStretches(q, plan.doors))) {
        const [across, u] = p.axis === 'x' ? [x, z] : [z, x];
        const [d0, d1] = [Math.min(...p.planes), Math.max(...p.planes)];
        const away = Math.hypot(clamp(across, d0, d1) - across, clamp(u, p.from, p.to) - u);
        if (away >= nearest) continue;
        nearest = away;
        best = doorIn(plan, p, u, DOOR.width, DOOR.height, 'new');
      }
    }
  });
  return best;
}

export const addDoor = (plan: Plan, door: Door): [Plan, string] => {
  const id = newId('door');
  return [{ ...plan, doors: [...plan.doors, { ...door, id }] }, id];
};

export const removeDoor = (plan: Plan, id: string): Plan => ({ ...plan, doors: plan.doors.filter((d) => d.id !== id) });

/** Slides a door along its wall or changes its size, as far as the wall allows. */
export function changeDoor(plan: Plan, id: string, change: { middle?: number; width?: number; height?: number }): Plan {
  const door = plan.doors.find((d) => d.id === id)!;
  const others = plan.doors.filter((d) => d !== door);
  const [a, b] = door.rooms.map((r) => roomIn(plan, r)!);
  const middle = change.middle ?? (door.from + door.to) / 2;
  const own = passagesBetween(a!, b!).filter((p) => p.axis === door.axis && p.planes[0] === door.planes[0]).flatMap((p) => freeStretches(p, others));
  const away = (p: Passage) => Math.abs(clamp(middle, p.from, p.to) - middle);
  const best = own.sort((p, q) => away(p) - away(q))[0];
  if (!best) return plan;
  const next = doorIn(plan, best, middle, Math.max(MIN_DOOR, change.width ?? door.to - door.from), change.height ?? door.height, id);
  return { ...plan, doors: plan.doors.map((d) => (d === door ? next : d)) };
}

/** The widest this door could be. */
export function widestDoor(plan: Plan, id: string): number {
  const probe = changeDoor(plan, id, { width: 100 }).doors.find((d) => d.id === id)!;
  return tidy(probe.to - probe.from);
}

// --- Rooms -------------------------------------------------------------------

export const grow = (a: Area, by: number): Area => ({ x0: a.x0 - by, x1: a.x1 + by, z0: a.z0 - by, z1: a.z1 + by });

/** Skylights for a stretch of ceiling: clear of the lamps along the walls, and in proportion. */
function skylightsOver(tile: Area): Area[] {
  const alongZ = depth(tile) >= width(tile);
  const [w, l] = alongZ ? [width(tile), depth(tile)] : [depth(tile), width(tile)];
  const place = (a0: number, a1: number, b0: number, b1: number): Area =>
    alongZ ? areaOf(tile.x0 + a0, tile.z0 + b0, tile.x0 + a1, tile.z0 + b1) : areaOf(tile.x0 + b0, tile.z0 + a0, tile.x0 + b1, tile.z0 + a1);
  if (w < MIN_SIDE) return [];

  if (l > w * 2.1) {
    // A hall or a corridor: a ladder of lights down the middle.
    const across = clamp(w * 0.38, 0.8, 3.2);
    const pitch = clamp(w * 0.6, 2.4, 4);
    const count = Math.max(1, Math.floor((l - 0.8) / pitch));
    const first = (l - count * pitch) / 2;
    return Array.from({ length: count }, (_, i) => place((w - across) / 2, (w + across) / 2, first + pitch * (i + 0.15), first + pitch * (i + 0.85)));
  }
  const side = Math.min(2.2, w * 0.28);
  const end = Math.max(side, l * 0.24);
  const strips = w >= 17 ? 3 : w >= 11 ? 2 : 1;
  const between = 2.4;
  const across = Math.min(5.6, (w - 2 * side - between * (strips - 1)) / strips);
  const first = (w - across * strips - between * (strips - 1)) / 2;
  return Array.from({ length: strips }, (_, i) => place(first + i * (across + between), first + i * (across + between) + across, end, l - end));
}

export const skylightsFor = (parts: Area[]): Area[] => tilesOf(parts).flatMap(skylightsOver).slice(0, 80);

/** Brings a bench or a free-standing wall back onto the floor, shortened if it must be. */
function fitItem<A extends Area>(parts: Area[], item: A): A | null {
  if (isInside(parts, item)) return item;
  const alongZ = depth(item) > width(item);
  const [length, thickness] = alongZ ? [depth(item), width(item)] : [width(item), depth(item)];
  const fits = tilesOf(parts)
    .map((t) => ({ t, length: Math.min(length, (alongZ ? depth(t) : width(t)) - 1) }))
    .filter(({ t, length: l }) => l >= 1 && (alongZ ? width(t) : depth(t)) >= thickness + 1.4)
    .map(({ t, length: l }) => {
      const w = alongZ ? thickness : l;
      const d = alongZ ? l : thickness;
      const x = clamp((item.x0 + item.x1) / 2, t.x0 + w / 2 + 0.4, t.x1 - w / 2 - 0.4);
      const z = clamp((item.z0 + item.z1) / 2, t.z0 + d / 2 + 0.4, t.z1 - d / 2 - 0.4);
      return { ...item, ...areaOf(x - w / 2, z - d / 2, x + w / 2, z + d / 2) };
    });
  const away = (a: Area) => Math.hypot(a.x0 + a.x1 - item.x0 - item.x1, a.z0 + a.z1 - item.z0 - item.z1);
  return fits.sort((a, b) => away(a) - away(b))[0] ?? null;
}

// Photographs stay on the wall they hang on. Whether they still fit there, clear of doors and of each other, is for the hang to say.

const along = (p: Place, by: number, d = p.d): Place => ({ ...p, u: tidy(p.u + by), d: tidy(d) });

const shiftPlace = (p: Place, dx: number, dz: number): Place => (p.axis === 0 ? along(p, dz, p.d + dx) : along(p, dx, p.d + dz));

const onSide = (from: Area) => {
  const walls = sidesOf(from);
  return (p: Place) => walls.some((w) => w.axis === p.axis && w.sign === p.sign && w.d === p.d && p.u >= w.u0 && p.u <= w.u1);
};

/** Takes the photographs on a free-standing wall along with it, or leaves them to the museum when it goes. */
function carry(photos: Hung[], from: Area, to: Area | null): Hung[] {
  const isOnIt = onSide(from);
  const sides = to && sidesOf(to);
  const follow = (p: Place): Place | null => {
    const side = sides?.find((w) => w.sign === p.sign);
    if (!side) return null;
    const [a0, a1] = p.axis === 0 ? [from.z0, from.z1] : [from.x0, from.x1];
    if (side.axis === p.axis) {
      // Moved, it takes them along. Made longer or shorter, it does not.
      const by = tidy(side.u0 - a0) === tidy(side.u1 - a1) ? side.u0 - a0 : 0;
      return along(p, by, side.d);
    }
    return { ...along(p, (side.u0 + side.u1 - a0 - a1) / 2, side.d), axis: side.axis };
  };
  return photos.map((h) => (h.place && isOnIt(h.place) ? { ...h, place: follow(h.place) } : h));
}

/** Keeps the entrance on the floor of the room it was in, or of any other. */
function fitStart(plan: Plan, before?: Plan): Plan {
  const { start } = plan;
  if (plan.rooms.some((r) => r.parts.some((p) => contains(p, start.x, start.z)))) return plan;
  const was = before && layOut(before).entrance.id;
  const room = plan.rooms.find((r) => r.id === was) ?? plan.rooms[0]!;
  const at = room.parts
    .map((p) => ({ x: tidy(clamp(start.x, p.x0 + 0.6, p.x1 - 0.6)), z: tidy(clamp(start.z, p.z0 + 0.6, p.z1 - 0.6)) }))
    .sort((a, b) => Math.hypot(a.x - start.x, a.z - start.z) - Math.hypot(b.x - start.x, b.z - start.z))[0]!;
  return { ...plan, start: { ...start, ...at } };
}

export const withRoom = (plan: Plan, id: string, change: (room: RoomPlan) => RoomPlan): Plan => ({
  ...plan,
  rooms: plan.rooms.map((r) => (r.id === id ? change(r) : r)),
});

/** Name, height, light, music and the like: nothing that moves a wall. */
export const changeRoom = (plan: Plan, id: string, change: Partial<Omit<RoomPlan, 'id' | 'parts'>>): Plan => {
  const next = withRoom(plan, id, (r) => ({ ...r, ...change }));
  return change.height === undefined
    ? next
    : fitDoors(withRoom(next, id, (r) => ({ ...r, partitions: r.partitions.map((p) => ({ ...p, height: tidy(Math.min(p.height, r.height - 0.4)) })) })));
};

/** New walls for a room; everything in it is made to fit. */
export function reshape(plan: Plan, id: string, parts: Area[]): Plan {
  const walls = wallLoops(parts).flat();
  const next = withRoom(plan, id, (r) => {
    const partitions = r.partitions.map((p) => fitItem<Partition>(parts, p));
    const onPartition = r.partitions.map(onSide);
    const outside = r.photos.map((h) => {
      const wall = h.place && !onPartition.some((test) => test(h.place!)) && nearestWall(walls, h.place);
      return wall ? { ...h, place: { ...h.place!, d: wall.d } } : h;
    });
    return {
      ...r,
      parts,
      skylights: skylightsFor(parts),
      partitions: partitions.filter((p) => p !== null),
      benches: r.benches.flatMap((b) => fitItem(parts, b) ?? []),
      photos: r.partitions.reduce((photos, p, i) => carry(photos, p, partitions[i]!), outside),
    };
  });
  return connect(fitDoors(fitStart(next, plan)), id);
}

export function moveRoom(plan: Plan, id: string, dx: number, dz: number): Plan {
  if (!dx && !dz) return plan;
  const { start } = plan;
  const carries = roomIn(plan, id)!.parts.some((p) => contains(p, start.x, start.z));
  const next = withRoom(plan, id, (r) => ({
    ...r,
    parts: r.parts.map((p) => shift(p, dx, dz)),
    skylights: r.skylights.map((s) => shift(s, dx, dz)),
    partitions: r.partitions.map((p) => shift(p, dx, dz)),
    benches: r.benches.map((b) => shift(b, dx, dz)),
    photos: r.photos.map((h) => ({ ...h, place: h.place && shiftPlace(h.place, dx, dz) })),
  }));
  return connect(fitDoors(carries ? { ...next, start: { ...start, x: tidy(start.x + dx), z: tidy(start.z + dz) } } : next), id);
}

function freshName(plan: Plan): string {
  const names = new Set(plan.rooms.map((r) => r.name));
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'New room' : `New room ${n}`;
    if (!names.has(name)) return name;
  }
}

function freshRoom(name: string, part: Area): RoomPlan {
  const size = width(part) * depth(part);
  return {
    id: newId('room'), name, parts: [part], height: size > 180 ? 5.4 : 4.4, finish: 'plaster', hangs: true, automatic: true, keepOpen: false,
    frame: 'black', printArea: size < 45 ? 0.9 : size > 180 ? 1.9 : 1.3, lighting: 'daylight', brightness: 1, music: null, photos: [],
    skylights: skylightsFor([part]), partitions: [], benches: [],
  };
}

export function addRoom(plan: Plan, part: Area): [Plan, string] {
  const room = freshRoom(freshName(plan), part);
  return [connect({ ...plan, rooms: [...plan.rooms, room] }, room.id), room.id];
}

export function removeRoom(plan: Plan, id: string): Plan {
  if (plan.rooms.length < 2) return plan;
  return fitStart({ ...plan, rooms: plan.rooms.filter((r) => r.id !== id), doors: plan.doors.filter((d) => !d.rooms.includes(id)) });
}

/** Adds a wing to a room; null when it does not touch it. */
export function addPart(plan: Plan, id: string, part: Area): Plan | null {
  const parts = [...roomIn(plan, id)!.parts, part];
  return isOnePiece(parts) ? reshape(plan, id, parts) : null;
}

/** Null when the rest would fall apart. */
export function removePart(plan: Plan, id: string, index: number): Plan | null {
  const parts = roomIn(plan, id)!.parts.filter((_, i) => i !== index);
  return parts.length && isOnePiece(parts) ? reshape(plan, id, parts) : null;
}

export const resizePart = (plan: Plan, id: string, index: number, part: Area): Plan =>
  reshape(plan, id, roomIn(plan, id)!.parts.map((p, i) => (i === index ? part : p)));

// --- Things in rooms ---------------------------------------------------------

export function addItem(plan: Plan, kind: Item, at: Area): [Plan, { room: string; index: number }] | null {
  const room = plan.rooms.find((r) => isInside(r.parts, at));
  if (!room) return null;
  const index = room[kind].length;
  const next = withRoom(plan, room.id, (r) =>
    kind === 'benches' ? { ...r, benches: [...r.benches, at] } : { ...r, partitions: [...r.partitions, { ...at, height: tidy(Math.min(3.3, r.height - 0.6)), spare: false }] },
  );
  return [next, { room: room.id, index }];
}

export const changeItem = (plan: Plan, kind: Item, id: string, index: number, change: Partial<Partition>): Plan =>
  withRoom(plan, id, (r) => {
    const list = r[kind].map((item, i) => (i === index ? { ...item, ...change } : item));
    if (!isInside(r.parts, list[index]!)) return r;
    return { ...r, [kind]: list, photos: kind === 'partitions' ? carry(r.photos, r.partitions[index]!, list[index]!) : r.photos };
  });

export const removeItem = (plan: Plan, kind: Item, id: string, index: number): Plan =>
  withRoom(plan, id, (r) => ({
    ...r,
    [kind]: r[kind].filter((_, i) => i !== index),
    photos: kind === 'partitions' ? carry(r.photos, r.partitions[index]!, null) : r.photos,
  }));

export const moveStart = (plan: Plan, x: number, z: number): Plan => {
  const at = { x: onGrid(x, 0.1), z: onGrid(z, 0.1) };
  return plan.rooms.some((r) => r.parts.some((p) => contains(p, at.x, at.z))) ? { ...plan, start: { ...plan.start, ...at } } : plan;
};

export const turnStart = (plan: Plan, yaw: number): Plan => ({ ...plan, start: { ...plan.start, yaw: tidy(yaw) } });

export const singleRoom = (): Plan => ({ rooms: [freshRoom('Entrance', areaOf(-6, -5, 6, 5))], doors: [], start: { x: 0, z: 4, yaw: 0 } });

// --- Snapping ----------------------------------------------------------------

type Edge = 'x0' | 'x1' | 'z0' | 'z1';

/** Lines an edge likes to settle on: one wall away from a neighbour, or level with it. */
function linesFor(edge: Edge, at: Area, others: Area[], own: Area[]): number[] {
  const x = edge[0] === 'x';
  const low = edge[1] === '0';
  const near = (o: Area) => (x ? o.z0 < at.z1 + 6 && at.z0 < o.z1 + 6 : o.x0 < at.x1 + 6 && at.x0 < o.x1 + 6);
  return [
    ...others.filter(near).flatMap((o) => {
      const [a, b] = x ? [o.x0, o.x1] : [o.z0, o.z1];
      return low ? [b + WALL_THICKNESS, a] : [a - WALL_THICKNESS, b];
    }),
    ...own.flatMap((o) => (x ? [o.x0, o.x1] : [o.z0, o.z1])),
  ];
}

export interface Neighbours {
  /** Parts of other rooms. */
  others: Area[];
  /** Parts of the same room, which join without a wall. */
  own: Area[];
}

export function neighboursOf(plan: Plan, id: string | null, except = -1): Neighbours {
  return {
    others: plan.rooms.filter((r) => r.id !== id).flatMap((r) => r.parts),
    own: plan.rooms.find((r) => r.id === id)?.parts.filter((_, i) => i !== except) ?? [],
  };
}

export function snapEdge(edge: Edge, at: Area, { others, own }: Neighbours, reach: number): number {
  const value = at[edge];
  let best = onGrid(value);
  let nearest = reach;
  for (const line of linesFor(edge, at, others, own)) {
    const away = Math.abs(line - value);
    if (away < nearest) [best, nearest] = [tidy(line), away];
  }
  return best;
}

/** How far to move a room so that it settles against its neighbours, or on the grid. */
export function snapMove(parts: Area[], dx: number, dz: number, neighbours: Neighbours, reach: number): [number, number] {
  const settle = (axis: 'x' | 'z', by: number): number => {
    const first = parts[0]![`${axis}0`];
    let best = tidy(onGrid(first + by) - first);
    let nearest = reach;
    for (const p of parts) {
      const at = shift(p, dx, dz);
      for (const edge of [`${axis}0`, `${axis}1`] as const) {
        for (const line of linesFor(edge, at, neighbours.others, [])) {
          const away = Math.abs(line - at[edge]);
          if (away < nearest) [best, nearest] = [tidy(line - p[edge]), away];
        }
      }
    }
    return best;
  };
  return [settle('x', dx), settle('z', dz)];
}

/** The strip of wall a door is cut through, for drawing. */
export const doorArea = (d: Door): Area =>
  d.axis === 'x' ? areaOf(d.planes[0], d.from, d.planes[1], d.to) : areaOf(d.from, d.planes[0], d.to, d.planes[1]);
