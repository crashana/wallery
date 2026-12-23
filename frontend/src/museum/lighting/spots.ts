import type { Artwork } from '../hang.ts';
import { along, TITLE, type FloorPlan, type Room, type TitlePlace } from '../plan.ts';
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
const TRACK_OFFSET = 1.9;
const TRACK_HEIGHT = 4.15;

export const trackHeight = (room: Room): number => Math.min(room.height - 0.14, TRACK_HEIGHT);

/** Closer in where there is little space in front of the wall. */
export const trackOffset = (art: Artwork): number => Math.min(TRACK_OFFSET, art.clear * 0.6);

function spotFor(art: Artwork, room: Room, light: RoomLight): Spot {
  const y = trackHeight(room) - 0.1;
  const offset = trackOffset(art);
  const nx = art.axis === 0 ? art.sign : 0;
  const nz = art.axis === 2 ? art.sign : 0;
  const dy = art.y - y;
  const distance = Math.hypot(offset, dy);
  const direction: Spot['direction'] = [(-nx * offset) / distance, dy / distance, (-nz * offset) / distance];

  const reach = Math.hypot(art.w, art.h) / 2 + art.border;
  const inner = Math.atan((reach * 0.55) / distance);
  const outer = Math.atan((reach * 1.12 + 0.42) / distance);
  const facing = offset / distance;
  return {
    position: [art.x + nx * offset, y, art.z + nz * offset],
    direction,
    cosInner: Math.cos(inner),
    cosOuter: Math.cos(outer),
    power: (light.level * distance * distance) / facing,
    color: light.lamp,
  };
}

/** One lamp per picture. */
export const pictureLights = (plan: FloorPlan, artworks: Artwork[], lightOf: (room: Room) => RoomLight): Spot[] =>
  artworks.map((a) => {
    const room = plan.room(a.roomId)!;
    return spotFor(a, room, lightOf(room));
  });

/** Once the skylights dim, two wall washers keep the title readable. */
export function titleLights(room: Room, title: TitlePlace | null, light: RoomLight): Spot[] {
  if (!title || light.id === 'daylight') return [];
  const y = Math.min(4.05, room.height - 0.15);
  const out = 2.3 * Math.min(1, title.scale + 0.2);
  const drop = Math.max(0.6, y - (TITLE.middle - 0.08));
  const distance = Math.hypot(out, drop);
  const nx = title.axis === 0 ? title.sign : 0;
  const nz = title.axis === 2 ? title.sign : 0;
  return [0.2, 0.69].map((fraction) => {
    const u = along(title, fraction);
    return {
      position: [title.axis === 0 ? title.d + nx * out : u, y, title.axis === 0 ? u : title.d + nz * out],
      direction: [(-nx * out) / distance, -drop / distance, (-nz * out) / distance],
      cosInner: Math.cos(0.22),
      cosOuter: Math.cos(0.72),
      power: (light.level * 0.8 * distance * distance * distance) / out,
      color: light.lamp,
    };
  });
}
