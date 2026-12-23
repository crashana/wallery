/**
 * The floor plan, in metres. x runs east, z runs south, y is up. It is drawn in
 * the admin panel and stored in the database; everything else (geometry, light,
 * collision, the hang, the map) is derived from it here.
 */

import type { LightingId } from './lighting/presets.ts';
import { boundsOf, contains, facing, isReversed, tilesOf, wallLoops, type Area, type Wall } from './shape.ts';

export type { Area } from './shape.ts';
export type Finish =
  | 'plaster' | 'warm' | 'grey' | 'charcoal' | 'green' | 'blue' | 'red'
  | 'concrete' | 'board' | 'brick' | 'whitebrick' | 'travertine' | 'oak' | 'walnut' | 'steel';
export type FrameStyle = 'mat' | 'black' | 'float';

/** A free-standing wall. */
export interface Partition extends Area {
  height: number;
  /** Put up only once the walls around it are full. */
  spare: boolean;
}

export interface Music {
  src: string;
  /** The file as the admin knows it; visitors are not told. */
  name?: string;
  volume: number;
}

/** Where a photograph hangs, in the coordinates of the plan. */
export interface Place {
  /** The wall, as in `Wall`. */
  axis: 0 | 2;
  sign: 1 | -1;
  d: number;
  /** Centre of the image: along the wall, and above the floor. */
  u: number;
  y: number;
  /** Width of the image without its frame. The height follows from the photograph. */
  w: number;
}

/** A photograph that belongs to a room. */
export interface Hung {
  id: string;
  /** Null leaves it to the museum to find a place in the room. */
  place: Place | null;
  /** Null for the frame the rest of the room has. */
  frame: FrameStyle | null;
}

export interface RoomPlan {
  id: string;
  name: string;
  /** One rectangle, or several that together make an L, a T or any other square-cornered shape. */
  parts: Area[];
  height: number;
  finish: Finish;
  /** Whether photographs hang here. */
  hangs: boolean;
  /** Whether photographs that belong to no room may hang here too. */
  automatic: boolean;
  /** Open to visitors even with nothing on the walls. */
  keepOpen: boolean;
  frame: FrameStyle;
  /** Typical print area in m², for photographs without a place of their own. */
  printArea: number;
  lighting: LightingId;
  /** 1 is as bright as the light was designed. */
  brightness: number;
  /** Plays for as long as someone is in the room. */
  music: Music | null;
  /** In the order they are walked past. */
  photos: Hung[];
  /** The lighting decides whether they are open. */
  skylights: Area[];
  partitions: Partition[];
  benches: Area[];
}

export interface Door {
  id: string;
  rooms: [string, string];
  /** Axis the opening faces along. */
  axis: 'x' | 'z';
  /** Wall planes on the side of rooms[0] and rooms[1]. */
  planes: [number, number];
  from: number;
  to: number;
  height: number;
}

/** Where visitors arrive, and which way they look: 0 is north, and it grows to the left. */
export interface Start {
  x: number;
  z: number;
  yaw: number;
}

/** What is stored. */
export interface Plan {
  rooms: RoomPlan[];
  doors: Door[];
  start: Start;
}

export interface Room extends RoomPlan {
  bounds: Area;
  /** The floor as rectangles that do not overlap. */
  tiles: Area[];
  /** In the order a visitor walks them, beginning on their left as they come in. */
  walls: Wall[];
}

/** The plan, worked out. */
export interface FloorPlan {
  rooms: Room[];
  /** Listed as [nearer the entrance, further in]. */
  doors: Door[];
  start: Start;
  entrance: Room;
  room: (id: string) => Room | undefined;
  /** The door each room is first entered by. Rooms nobody can reach have none; nor has the entrance. */
  wayIn: ReadonlyMap<string, Door>;
}

export const EYE_HEIGHT = 1.65;
/** Centre line of every picture: standard museum practice. */
export const HANG_HEIGHT = 1.55;
/** Walls between rooms, unless drawn otherwise. */
export const WALL_THICKNESS = 0.4;

const EPSILON = 1e-6;

/** Direction the wall around a door faces, on the side of rooms[side]. */
export const doorSign = (door: Door, side: 0 | 1): 1 | -1 => (door.planes[side] < door.planes[1 - side]! ? -1 : 1);

export const isDoorOn = (door: Door, side: 0 | 1, wall: Wall): boolean =>
  (door.axis === 'x' ? 0 : 2) === wall.axis &&
  door.planes[side] === wall.d &&
  doorSign(door, side) === wall.sign &&
  door.from >= wall.u0 - EPSILON &&
  door.to <= wall.u1 + EPSILON;

export const doorsOn = (doors: Door[], roomId: string, wall: Wall): Door[] =>
  doors.filter((d) => (d.rooms[0] === roomId && isDoorOn(d, 0, wall)) || (d.rooms[1] === roomId && isDoorOn(d, 1, wall)));

export const roomAt = (rooms: Room[], x: number, z: number): Room | undefined => rooms.find((r) => r.tiles.some((t) => contains(t, x, z)));

/** The wall behind someone who has just come in and looks around. */
function wallBehind(walls: Wall[], { x, z, yaw }: Start): number {
  const look = [-Math.sin(yaw), -Math.cos(yaw)] as const;
  let best = 0;
  let score = -Infinity;
  walls.forEach((w, i) => {
    const facing = (w.axis === 0 ? look[0] : look[1]) * w.sign;
    const distance = ((w.axis === 0 ? x : z) - w.d) * w.sign;
    const beside = w.axis === 0 ? z >= w.u0 && z <= w.u1 : x >= w.u0 && x <= w.u1;
    const s = facing * 100 - distance - (beside && distance >= 0 ? 0 : 50);
    if (s > score) [best, score] = [i, s];
  });
  return best;
}

export function layOut(plan: Plan): FloorPlan {
  const shapes = plan.rooms.map((r) => {
    const tiles = tilesOf(r.parts);
    const inTile = (s: Area) => tiles.some((t) => s.x0 >= t.x0 && s.x1 <= t.x1 && s.z0 >= t.z0 && s.z1 <= t.z1);
    return { ...r, bounds: boundsOf(r.parts), tiles, walls: wallLoops(r.parts).flat(), skylights: r.skylights.filter(inTile) };
  });
  const byId = new Map(shapes.map((r) => [r.id, r]));
  const entrance = roomAt(shapes, plan.start.x, plan.start.z) ?? shapes[0]!;
  const usable = plan.doors.filter((d) => d.rooms.every((id, side) => byId.get(id)?.walls.some((w) => isDoorOn(d, side as 0 | 1, w))));

  // Breadth first from the entrance: which door leads into each room, and how deep it lies.
  const wayIn = new Map<string, Door>();
  const order = new Map([[entrance.id, 0]]);
  for (const id of order.keys()) {
    for (const door of usable) {
      const side = door.rooms.indexOf(id);
      const next = door.rooms[1 - side];
      if (side < 0 || order.has(next!)) continue;
      order.set(next!, order.size);
      wayIn.set(next!, door);
    }
  }
  const doors = usable.map((d): Door => {
    const [a, b] = d.rooms.map((id) => order.get(id) ?? Infinity);
    return a! <= b! ? d : { ...d, rooms: [d.rooms[1], d.rooms[0]], planes: [d.planes[1], d.planes[0]] };
  });
  for (const [id, door] of wayIn) wayIn.set(id, doors.find((d) => d.id === door.id)!);

  const rooms = shapes.map((r): Room => {
    const door = wayIn.get(r.id);
    const entered = door ? r.walls.findIndex((w) => isDoorOn(door, 1, w)) : r === entrance ? wallBehind(r.walls, plan.start) : r.walls.length - 1;
    return { ...r, walls: [...r.walls.slice(entered + 1), ...r.walls.slice(0, entered + 1)] };
  });
  const final = new Map(rooms.map((r) => [r.id, r]));
  return { rooms, doors, start: plan.start, entrance: final.get(entrance.id)!, room: (id) => final.get(id), wayIn };
}

/** Just inside a room's door, looking in. */
export function doorstep(plan: FloorPlan, room: Room): Start {
  const door = plan.wayIn.get(room.id);
  if (!door) return plan.start;
  const sign = doorSign(door, 1);
  const inside = door.planes[1] + sign * 1.1;
  const middle = (door.from + door.to) / 2;
  // Looking away from the wall means looking the way it faces.
  const yaw = facing({ axis: door.axis === 'x' ? 0 : 2, sign }) + Math.PI;
  return door.axis === 'x' ? { x: inside, z: middle, yaw } : { x: middle, z: inside, yaw };
}

export const isReachable = (plan: FloorPlan, id: string): boolean => id === plan.entrance.id || plan.wayIn.has(id);

/** Rooms where photographs can hang and be seen. */
export const hangingRooms = (plan: FloorPlan): Room[] => plan.rooms.filter((r) => r.hangs && isReachable(plan, r.id));

/**
 * Rooms open to visitors: those with something on the walls, those kept open on
 * purpose, and as few empty ones as it takes to reach them.
 */
export function openings(plan: FloorPlan, filled: Iterable<string>): Set<string> {
  const wanted = new Set([plan.entrance.id, ...filled, ...plan.rooms.filter((r) => r.keepOpen).map((r) => r.id)]);
  const cost = new Map([[plan.entrance.id, 0]]);
  const from = new Map<string, string>();
  const queue = [plan.entrance.id];
  while (queue.length) {
    // Rooms number in the dozens: a sorted list is all the queue this needs.
    queue.sort((a, b) => cost.get(a)! - cost.get(b)!);
    const id = queue.shift()!;
    for (const door of plan.doors) {
      const side = door.rooms.indexOf(id);
      if (side < 0) continue;
      const next = door.rooms[1 - side]!;
      const total = cost.get(id)! + (wanted.has(next) ? 0.001 : 1);
      if (total >= (cost.get(next) ?? Infinity) - 1e-9) continue;
      cost.set(next, total);
      from.set(next, id);
      if (!queue.includes(next)) queue.push(next);
    }
  }
  const open = new Set([plan.entrance.id]);
  for (const id of wanted) for (let at: string | undefined = id; at && cost.has(at); at = from.get(at)) open.add(at);
  return open;
}

export interface TitlePlace extends Wall {
  /** Size relative to the full lettering. */
  scale: number;
}

export const TITLE = { width: 6.7, height: 3.3, middle: 1.83 };

/** Stretches of a wall between its doors. */
export function runs(wall: Wall, doors: { from: number; to: number }[]): [number, number][] {
  const out: [number, number][] = [];
  let u = wall.u0;
  for (const door of [...doors].sort((a, b) => a.from - b.from)) {
    if (door.from > u) out.push([u, door.from]);
    u = Math.max(u, door.to);
  }
  if (wall.u1 > u) out.push([u, wall.u1]);
  return out;
}

/** The exhibition's title goes on the wall visitors face as they arrive. */
export function titlePlace({ entrance: room, doors, start }: FloorPlan): TitlePlace | null {
  let best: TitlePlace | null = null;
  let top = 0;
  for (const wall of room.walls) {
    for (const [u0, u1] of runs(wall, doorsOn(doors, room.id, wall))) {
      const middle = (u0 + u1) / 2;
      const [dx, dz] = wall.axis === 0 ? [wall.d - start.x, middle - start.z] : [middle - start.x, wall.d - start.z];
      const distance = Math.hypot(dx, dz);
      // Turned away from the visitor.
      const straight = (wall.axis === 0 ? -dx : -dz) * wall.sign;
      if (straight < 0.5) continue;
      const ahead = (dx * -Math.sin(start.yaw) + dz * -Math.cos(start.yaw)) / distance;
      const scale = Math.min(1, (u1 - u0 - 0.8) / TITLE.width, (2 * (room.height - 0.15 - TITLE.middle)) / TITLE.height);
      // Ahead, large, near, and not read from the side.
      const score = (ahead + 1.05) * scale * (1 - Math.min(0.5, distance * 0.015)) * (0.3 + (0.7 * straight) / distance);
      if (scale < 0.25 || score <= top) continue;
      top = score;
      const half = (TITLE.width * scale) / 2;
      best = { ...wall, u0: middle - half, u1: middle + half, scale };
    }
  }
  return best;
}

/** The point at `fraction` of a stretch of wall, counted from the viewer's left. */
export const along = (wall: Wall, fraction: number): number =>
  isReversed(wall) ? wall.u1 - fraction * (wall.u1 - wall.u0) : wall.u0 + fraction * (wall.u1 - wall.u0);
