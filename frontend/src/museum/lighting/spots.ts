import type { Artwork } from '../hang.ts';
import { ROOMS, roomById, type Room } from '../plan.ts';
import type { RGB } from './palette.ts';
import type { RoomLight } from './presets.ts';

export interface Spot {
  position: [number, number, number];
  direction: [number, number, number];
  cosOuter: number;
  cosInner: number;
  /** Intensity at the lamp such that every picture receives the same light, whatever the distance. */
  power: number;
  color: RGB;
}

/** Distance of the lighting track from the wall. */
export const TRACK_OFFSET = 1.9;
const TRACK_HEIGHT = 4.15;

export const trackHeight = (roomId: string): number =>
  Math.min(ROOMS.find((r) => r.id === roomId)!.height - 0.14, TRACK_HEIGHT);

function spotFor(art: Artwork, light: RoomLight): Spot {
  const y = trackHeight(art.roomId) - 0.1;
  const nx = art.axis === 0 ? art.sign : 0;
  const nz = art.axis === 2 ? art.sign : 0;
  const dy = art.y - y;
  const distance = Math.hypot(TRACK_OFFSET, dy);
  const direction: Spot['direction'] = [(-nx * TRACK_OFFSET) / distance, dy / distance, (-nz * TRACK_OFFSET) / distance];

  const reach = Math.hypot(art.w, art.h) / 2 + art.border;
  const inner = Math.atan((reach * 0.55) / distance);
  const outer = Math.atan((reach * 1.12 + 0.42) / distance);
  const facing = TRACK_OFFSET / distance;
  return {
    position: [art.x + nx * TRACK_OFFSET, y, art.z + nz * TRACK_OFFSET],
    direction,
    cosInner: Math.cos(inner),
    cosOuter: Math.cos(outer),
    power: (light.level * distance * distance) / facing,
    color: light.lamp,
  };
}

/** One lamp per picture. */
export const pictureLights = (artworks: Artwork[], lightOf: (room: Room) => RoomLight): Spot[] =>
  artworks.map((a) => spotFor(a, lightOf(roomById(a.roomId)!)));

/** The foyer has no pictures, so once its skylights dim, two wall washers keep the title readable. */
export function titleLights(foyer: Room, light: RoomLight): Spot[] {
  if (light.id === 'daylight') return [];
  const out = 2.3;
  const drop = 2.3;
  const distance = Math.hypot(out, drop);
  return [-7.9, -4.6].map((x) => ({
    position: [x, 4.05, foyer.bounds.z0 + out],
    direction: [0, -drop / distance, -out / distance],
    cosInner: Math.cos(0.22),
    cosOuter: Math.cos(0.72),
    power: (light.level * 0.8 * distance * distance * distance) / out,
    color: light.lamp,
  }));
}
