import { solidPieces, type Surface } from '../building.ts';
import type { Artwork } from '../types.ts';

type Ray = { x: number; y: number; z: number };

/** Longer side of an ordinary print. */
const USUAL = 1.7;

/** Finds the photograph a ray lands on, unless a wall is in the way. */
export class Picker {
  private readonly solids: { axis: 0 | 1 | 2; d: number; u0: number; u1: number; v0: number; v1: number }[];
  private readonly artworks: Artwork[];

  constructor(surfaces: Surface[], artworks: Artwork[]) {
    this.artworks = artworks;
    // Floors and ceilings never hide anything; the top of a bench hides the floor behind it.
    this.solids = surfaces.filter((s) => s.axis !== 1 || s.material === 'bench').flatMap((s) => solidPieces(s).map((p) => ({ axis: s.axis, d: s.d, ...p })));
  }

  /** Photographs answer within `reach`, and larger ones from as far as they look as large. */
  pick(origin: Ray, direction: Ray, reach: number): Artwork | null {
    let best = Infinity;
    let found: Artwork | null = null;
    for (const a of this.artworks) {
      const [o, dir, d] = a.axis === 0 ? [origin.x, direction.x, a.x] : [origin.z, direction.z, a.z];
      if (dir * a.sign >= 0) continue;
      const t = (d - o) / dir;
      if (t <= 0 || t >= best || t > Math.max(reach, reach * Math.max(a.w, a.h) / USUAL)) continue;
      const along = a.axis === 0 ? origin.z + direction.z * t - a.z : origin.x + direction.x * t - a.x;
      const up = origin.y + direction.y * t - a.y;
      if (Math.abs(along) > a.w / 2 + a.border || Math.abs(up) > a.h / 2 + a.border) continue;
      best = t;
      found = a;
    }
    return found && this.distance(origin, direction, best - 0.02) === best - 0.02 ? found : null;
  }

  /** How far the nearest wall or bench is in this direction, or `limit` if none is closer. */
  distance(origin: Ray, direction: Ray, limit: number): number {
    let nearest = limit;
    for (const s of this.solids) {
      const [o, dir] = s.axis === 0 ? [origin.x, direction.x] : s.axis === 1 ? [origin.y, direction.y] : [origin.z, direction.z];
      const t = (s.d - o) / dir;
      if (!(t > 1e-3 && t < nearest)) continue;
      const u = s.axis === 0 ? origin.z + direction.z * t : origin.x + direction.x * t;
      const v = s.axis === 1 ? origin.z + direction.z * t : origin.y + direction.y * t;
      if (u > s.u0 && u < s.u1 && v > s.v0 && v < s.v1) nearest = t;
    }
    return nearest;
  }
}
