import type { Vector3 } from 'three';
import { solidPieces, type Surface } from '../building.ts';
import type { Artwork } from '../types.ts';

/** Finds the photograph a ray lands on, unless a wall is in the way. */
export class Picker {
  private readonly solids: { axis: 0 | 1 | 2; d: number; u0: number; u1: number; v0: number; v1: number }[];
  private readonly artworks: Artwork[];

  constructor(surfaces: Surface[], artworks: Artwork[]) {
    this.artworks = artworks;
    this.solids = surfaces.filter((s) => s.axis !== 1).flatMap((s) => solidPieces(s).map((p) => ({ axis: s.axis, d: s.d, ...p })));
  }

  pick(origin: Vector3, direction: Vector3, reach: number): Artwork | null {
    let best = reach;
    let found: Artwork | null = null;
    for (const a of this.artworks) {
      const [o, dir, d] = a.axis === 0 ? [origin.x, direction.x, a.x] : [origin.z, direction.z, a.z];
      if (dir * a.sign >= 0) continue;
      const t = (d - o) / dir;
      if (t <= 0 || t >= best) continue;
      const along = a.axis === 0 ? origin.z + direction.z * t - a.z : origin.x + direction.x * t - a.x;
      const up = origin.y + direction.y * t - a.y;
      if (Math.abs(along) > a.w / 2 + a.border || Math.abs(up) > a.h / 2 + a.border) continue;
      best = t;
      found = a;
    }
    return found && !this.blocked(origin, direction, best - 0.02) ? found : null;
  }

  blocked(origin: Vector3, direction: Vector3, distance: number): boolean {
    return this.solids.some((s) => {
      const [o, dir] = s.axis === 0 ? [origin.x, direction.x] : [origin.z, direction.z];
      const t = (s.d - o) / dir;
      if (!(t > 1e-3 && t < distance)) return false;
      const u = s.axis === 0 ? origin.z + direction.z * t : origin.x + direction.x * t;
      const v = origin.y + direction.y * t;
      return u > s.u0 && u < s.u1 && v > s.v0 && v < s.v1;
    });
  }
}
