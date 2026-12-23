import { buildBuilding } from '../../museum/building.ts';
import { comfortableCapacity } from '../../museum/hang.ts';
import { hangingRooms, isReachable, layOut, titlePlace, type Plan } from '../../museum/plan.ts';
import { contains, floorArea, isOnePiece, overlap } from '../../museum/shape.ts';
import { Walkable } from '../../museum/walkable.ts';
import { grow, MIN_GAP } from './edit.ts';

export interface Problem {
  /** Serious ones keep the plan from being published. */
  serious: boolean;
  text: string;
  /** Room to look at. */
  room?: string;
}

/** Lighting the rooms takes the visitor's graphics card longer the larger they are. */
const LARGE = 3000;
const TOO_LARGE = 6000;

/** Rooms someone can actually walk into from the entrance, past benches and free-standing walls. */
function reachedOnFoot(walk: Walkable, start: { x: number; z: number }): (test: (x: number, z: number) => boolean) => boolean {
  const step = 0.25;
  const seen = new Map<string, [number, number]>([['0,0', [start.x, start.z]]]);
  const queue: [number, number][] = [[0, 0]];
  if (!walk.has(start.x, start.z)) return () => false;
  while (queue.length) {
    const [i, j] = queue.pop()!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const key = `${i + di},${j + dj}`;
      const at: [number, number] = [start.x + (i + di) * step, start.z + (j + dj) * step];
      if (seen.has(key) || !walk.has(...at)) continue;
      seen.set(key, at);
      queue.push([i + di, j + dj]);
    }
  }
  const spots = [...seen.values()];
  return (test) => spots.some(([x, z]) => test(x, z));
}

export function problemsIn(plan: Plan): Problem[] {
  const found: Problem[] = [];
  const layout = layOut(plan);

  plan.rooms.forEach((a, i) => {
    if (!isOnePiece(a.parts)) found.push({ serious: true, text: `The parts of “${a.name}” do not touch.`, room: a.id });
    for (const b of plan.rooms.slice(i + 1)) {
      const meet = (by: number) => a.parts.some((p) => b.parts.some((q) => overlap(grow(p, by), q)));
      if (meet(0)) found.push({ serious: true, text: `“${a.name}” and “${b.name}” overlap.`, room: b.id });
      else if (meet(MIN_GAP - 0.001)) found.push({ serious: true, text: `“${a.name}” and “${b.name}” are too close: leave at least 20 cm for the wall.`, room: b.id });
    }
  });

  const cutOff = layout.rooms.filter((r) => !isReachable(layout, r.id));
  if (cutOff.length > 3) found.push({ serious: false, text: `${cutOff.length} rooms have no door to the rest of the museum, so they stay closed.`, room: cutOff[0]!.id });
  else for (const room of cutOff) found.push({ serious: false, text: `“${room.name}” has no door to the rest of the museum, so it stays closed.`, room: room.id });

  const reachable = new Set(layout.rooms.filter((r) => isReachable(layout, r.id)).map((r) => r.id));
  const reached = reachedOnFoot(new Walkable(buildBuilding(layout, reachable)), plan.start);
  if (!reached(() => true)) found.push({ serious: true, text: 'The entrance is too close to a wall or a bench.', room: layout.entrance.id });
  else {
    for (const room of layout.rooms) {
      if (reachable.has(room.id) && !reached((x, z) => room.tiles.some((t) => contains(t, x, z)))) {
        found.push({ serious: true, text: `Something stands in the way into “${room.name}”.`, room: room.id });
      }
    }
  }

  for (const room of hangingRooms(layout)) {
    if (!comfortableCapacity(layout, room)) found.push({ serious: false, text: `No wall in “${room.name}” is long enough for a photograph.`, room: room.id });
  }
  if (!hangingRooms(layout).length) found.push({ serious: false, text: 'No room takes photographs.' });
  if (!titlePlace(layout)) found.push({ serious: false, text: 'No wall at the entrance is wide enough for the title.', room: layout.entrance.id });

  const area = plan.rooms.reduce((sum, r) => sum + floorArea(r.parts), 0);
  if (area > TOO_LARGE) found.push({ serious: true, text: `The museum is too large to light: ${Math.round(area)} m², and ${TOO_LARGE} m² is the most.` });
  else if (area > LARGE) found.push({ serious: false, text: `A museum of ${Math.round(area)} m² takes visitors longer to load.` });
  return found.sort((a, b) => Number(b.serious) - Number(a.serious));
}
