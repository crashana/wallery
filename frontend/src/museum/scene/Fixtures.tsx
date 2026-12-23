import { useMemo } from 'react';
import * as THREE from 'three';
import { trackHeights, trackOffset, type Spot } from '../lighting/spots.ts';
import type { FloorPlan, Room } from '../plan.ts';
import type { Artwork } from '../types.ts';
import { linear, WallShapes, type FaceColors } from './geometry.ts';

const BLACK = linear('#1b1a19');
const TRACK: FaceColors = { front: linear('#22211f'), side: linear('#22211f'), top: linear('#3a3937'), bottom: linear('#121211') };

/** The free stretch around u, along a line parallel to a wall. */
function extent(room: Room, axis: 0 | 2, line: number, u: number): [number, number] {
  let low = -Infinity;
  let high = Infinity;
  // Walls that cross the line stand on the other axis.
  for (const w of room.walls) {
    if (w.axis === axis || line <= w.u0 || line >= w.u1) continue;
    if (w.d <= u) low = Math.max(low, w.d);
    else high = Math.min(high, w.d);
  }
  return [low, high];
}

/** Lighting track and lamp heads: the visible source of every pool of light in the bake. */
export function Fixtures({ plan, artworks, spots }: { plan: FloorPlan; artworks: Artwork[]; spots: Spot[] }) {
  const geometry = useMemo(() => {
    const s = new WallShapes();
    const trackOf = trackHeights(plan, artworks);
    const walls = new Map<string, Artwork[]>();
    for (const a of artworks) {
      const key = `${a.roomId}/${a.axis}/${a.sign}/${a.axis === 0 ? a.x : a.z}/${trackOffset(a)}`;
      walls.set(key, [...(walls.get(key) ?? []), a]);
    }

    for (const group of walls.values()) {
      const a = group[0]!;
      const room = plan.room(a.roomId)!;
      const y = trackOf(a);
      const lit = group.map((g) => ({ u: g.axis === 0 ? g.z : g.x, half: Math.max(0, g.w / 2 - 1.7) }));
      const reach = [Math.min(...lit.map((l) => l.u - l.half)), Math.max(...lit.map((l) => l.u + l.half))] as const;
      const line = (a.axis === 0 ? a.x : a.z) + a.sign * trackOffset(a);
      // As far as the room goes where the track hangs, which in an L is not the same everywhere.
      const [low, high] = extent(room, a.axis, line, (reach[0] + reach[1]) / 2);
      const from = Math.max(low + 0.1, reach[0] - 0.9);
      const to = Math.min(high - 0.1, reach[1] + 0.9);
      s.at(0, 0, 0, 0);
      const bar = (u0: number, u1: number, half: number, y0: number, y1: number) =>
        a.axis === 0 ? s.box(line - half, line + half, y0, y1, u0, u1, TRACK) : s.box(u0, u1, y0, y1, line - half, line + half, TRACK);
      bar(from, to, 0.018, y, y + 0.03);
      // Thin rods up to the ceiling wherever the track hangs below it.
      const rods = Math.max(2, Math.ceil((to - from) / 3.5));
      for (let i = 0; i < rods; i++) {
        const u = from + 0.12 + ((to - from - 0.24) * i) / (rods - 1);
        bar(u - 0.004, u + 0.004, 0.004, y + 0.03, room.height);
      }
    }

    for (const spot of spots) {
      const tip = new THREE.Vector3(...spot.position);
      const back = tip.clone().addScaledVector(new THREE.Vector3(...spot.direction), -0.15);
      const strongest = Math.max(...spot.color);
      s.tube(back, tip, 0.036, BLACK, [spot.color[0] / strongest, spot.color[1] / strongest, spot.color[2] / strongest]);
      s.at(0, 0, 0, 0).box(back.x - 0.007, back.x + 0.007, back.y, back.y + 0.1, back.z - 0.007, back.z + 0.007, TRACK);
    }
    return s.build();
  }, [plan, artworks, spots]);

  return (
    <mesh geometry={geometry} frustumCulled={false}>
      <meshBasicMaterial vertexColors toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  );
}
