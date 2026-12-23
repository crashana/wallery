import { useMemo } from 'react';
import * as THREE from 'three';
import { TRACK_OFFSET, trackHeight, type Spot } from '../lighting/spots.ts';
import { roomById } from '../plan.ts';
import type { Artwork } from '../types.ts';
import { linear, WallShapes, type FaceColors } from './geometry.ts';

const BLACK = linear('#1b1a19');
const GLOW = [1, 0.95, 0.84] as const;
const TRACK: FaceColors = { front: linear('#22211f'), side: linear('#22211f'), top: linear('#3a3937'), bottom: linear('#121211') };

/** Lighting track and lamp heads: the visible source of every pool of light in the bake. */
export function Fixtures({ artworks, spots }: { artworks: Artwork[]; spots: Spot[] }) {
  const geometry = useMemo(() => {
    const s = new WallShapes();
    const walls = new Map<string, Artwork[]>();
    for (const a of artworks) {
      const key = `${a.roomId}/${a.axis}/${a.sign}/${a.axis === 0 ? a.x : a.z}`;
      walls.set(key, [...(walls.get(key) ?? []), a]);
    }

    for (const group of walls.values()) {
      const a = group[0]!;
      const room = roomById(a.roomId)!;
      const y = trackHeight(a.roomId);
      const along = group.map((g) => (g.axis === 0 ? g.z : g.x));
      const [low, high] = a.axis === 0 ? [room.bounds.z0, room.bounds.z1] : [room.bounds.x0, room.bounds.x1];
      const from = Math.max(low + 0.1, Math.min(...along) - 0.9);
      const to = Math.min(high - 0.1, Math.max(...along) + 0.9);
      const line = (a.axis === 0 ? a.x : a.z) + a.sign * TRACK_OFFSET;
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
      s.tube(back, tip, 0.036, BLACK, GLOW);
      s.at(0, 0, 0, 0).box(back.x - 0.007, back.x + 0.007, back.y, back.y + 0.1, back.z - 0.007, back.z + 0.007, TRACK);
    }
    return s.build();
  }, [artworks, spots]);

  return (
    <mesh geometry={geometry} frustumCulled={false}>
      <meshBasicMaterial vertexColors toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  );
}
