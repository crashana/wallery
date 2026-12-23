import type { Building } from './building.ts';
import type { Area } from './plan.ts';

export const BODY_RADIUS = 0.34;

const inside = (a: Area, x: number, z: number) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1;

/**
 * Where the centre of a visitor may be: rooms shrunk by the body radius, joined
 * through the doorways, minus benches and free-standing walls. Since every edge
 * is axis-aligned, trying x and z separately is enough to slide along walls.
 */
export class Walkable {
  private readonly free: Area[];
  private readonly blocked: Area[];

  constructor({ rooms, doors }: Building, r = BODY_RADIUS) {
    this.free = [
      ...rooms.map(({ bounds: b }) => ({ x0: b.x0 + r, x1: b.x1 - r, z0: b.z0 + r, z1: b.z1 - r })),
      ...doors.map((d) => {
        const p0 = Math.min(...d.planes) - r;
        const p1 = Math.max(...d.planes) + r;
        return d.axis === 'x'
          ? { x0: p0, x1: p1, z0: d.from + r, z1: d.to - r }
          : { x0: d.from + r, x1: d.to - r, z0: p0, z1: p1 };
      }),
    ];
    this.blocked = rooms
      .flatMap((room) => [...room.partitions, ...room.benches])
      .map((a) => ({ x0: a.x0 - r, x1: a.x1 + r, z0: a.z0 - r, z1: a.z1 + r }));
  }

  has(x: number, z: number): boolean {
    return this.free.some((a) => inside(a, x, z)) && !this.blocked.some((a) => inside(a, x, z));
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
