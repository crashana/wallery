import type { Building } from './building.ts';
import { doorsOn, runs, type Area } from './plan.ts';

export const BODY_RADIUS = 0.34;

interface Point {
  x: number;
  z: number;
}

const GRID = 0.25;
const SKIN = 0.01;

const inside = (a: Area, x: number, z: number) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1;

/**
 * Where the centre of a visitor may be: on the floor of a room or in a doorway,
 * but no closer than the body radius to a wall or a bench. Since every edge is
 * axis-aligned, trying x and z separately is enough to slide along walls.
 */
export class Walkable {
  private readonly free: Area[];
  private readonly blocked: Area[];

  constructor({ rooms, doors }: Building, r = BODY_RADIUS) {
    this.free = [
      ...rooms.flatMap((room) => room.tiles),
      ...doors.map((d) => {
        const p0 = Math.min(...d.planes);
        const p1 = Math.max(...d.planes);
        return d.axis === 'x' ? { x0: p0, x1: p1, z0: d.from + r, z1: d.to - r } : { x0: d.from + r, x1: d.to - r, z0: p0, z1: p1 };
      }),
    ];
    const around = (a: Area) => ({ x0: a.x0 - r, x1: a.x1 + r, z0: a.z0 - r, z1: a.z1 + r });
    this.blocked = rooms.flatMap((room) => [
      ...[...room.partitions, ...room.benches].map(around),
      ...room.walls.flatMap((w) =>
        runs(w, doorsOn(doors, room.id, w)).map(([u0, u1]) => {
          // From the face of the wall into the room; what lies behind it is another room's business.
          const [d0, d1] = w.sign === 1 ? [w.d - SKIN, w.d + r] : [w.d - r, w.d + SKIN];
          return w.axis === 0 ? { x0: d0, x1: d1, z0: u0 - r, z1: u1 + r } : { x0: u0 - r, x1: u1 + r, z0: d0, z1: d1 };
        }),
      ),
    ]);
  }

  has(x: number, z: number): boolean {
    return this.free.some((a) => inside(a, x, z)) && !this.blocked.some((a) => x > a.x0 && x < a.x1 && z > a.z0 && z < a.z1);
  }

  /** Moves as far as allowed, sliding along whatever is in the way. */
  move(from: { x: number; z: number }, dx: number, dz: number): { x: number; z: number } {
    // Sub-steps keep a long frame from jumping through a wall.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.15));
    let { x, z } = from;
    for (let i = 0; i < steps; i++) {
      if (this.has(x + dx / steps, z)) x += dx / steps;
      if (this.has(x, z + dz / steps)) z += dz / steps;
    }
    return { x, z };
  }

  /** Whether one can walk from a to b in a straight line. */
  clear(a: Point, b: Point): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.08));
    for (let i = 1; i <= steps; i++) {
      if (!this.has(a.x + ((b.x - a.x) * i) / steps, a.z + ((b.z - a.z) * i) / steps)) return false;
    }
    return true;
  }

  /** Corners of the way from one spot to another, around benches and walls; ends with `to`. */
  route(from: Point, to: Point): Point[] {
    if (this.clear(from, to)) return [to];
    // A* on a coarse grid that starts under the visitor's feet.
    interface Node extends Point { i: number; j: number; cost: number; total: number; parent: Node | null }
    const start: Node = { ...from, i: 0, j: 0, cost: 0, total: 0, parent: null };
    const open = [start];
    const best = new Map<string, number>([['0,0', 0]]);
    for (let visits = 0; open.length && visits < 5000; visits++) {
      let next = 0;
      for (let k = 1; k < open.length; k++) if (open[k]!.total < open[next]!.total) next = k;
      const node = open[next]!;
      open[next] = open[open.length - 1]!;
      open.pop();
      if (node.cost > best.get(`${node.i},${node.j}`)!) continue;

      if (Math.hypot(node.x - to.x, node.z - to.z) < GRID && this.clear(node, to)) {
        const way: Point[] = [{ x: to.x, z: to.z }];
        for (let n: Node | null = node; n; n = n.parent) way.unshift({ x: n.x, z: n.z });
        // Pull the string tight: keep only the corners that are needed.
        const corners: Point[] = [];
        for (let at = 0; at < way.length - 1; ) {
          let far = way.length - 1;
          while (far > at + 1 && !this.clear(way[at]!, way[far]!)) far--;
          corners.push(way[far]!);
          at = far;
        }
        return corners;
      }
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          if (!di && !dj) continue;
          const i = node.i + di;
          const j = node.j + dj;
          const cost = node.cost + Math.hypot(di, dj);
          const key = `${i},${j}`;
          if (cost >= (best.get(key) ?? Infinity)) continue;
          const point = { x: from.x + i * GRID, z: from.z + j * GRID };
          if (!this.clear(node, point)) continue;
          best.set(key, cost);
          open.push({ ...point, i, j, cost, total: cost + Math.hypot(point.x - to.x, point.z - to.z) / GRID, parent: node });
        }
      }
    }
    // Out of reach: set off in its direction and stop where the wall is.
    return [to];
  }

  /** The closest standable point to (x, z), searching outwards. */
  nearest(x: number, z: number): { x: number; z: number } {
    if (this.has(x, z)) return { x, z };
    for (let radius = 0.1; radius < 8; radius += 0.1) {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const px = x + Math.cos(a) * radius;
        const pz = z + Math.sin(a) * radius;
        if (this.has(px, pz)) return { x: px, z: pz };
      }
    }
    return { x, z };
  }
}
