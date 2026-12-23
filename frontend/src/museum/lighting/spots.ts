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
/** Wall that one lamp covers. */
const LAMP_WIDTH = 3.6;

/** As high as lamps can hang in a room. */
export const highestTrack = (room: Room): number => room.height - 0.14;

export const trackHeight = (room: Room): number => Math.min(highestTrack(room), TRACK_HEIGHT);

/** Where lamps hang on the walls of an exhibition: higher than usual where a picture reaches up to them. */
export function trackHeights(plan: FloorPlan, artworks: Artwork[]): (art: Artwork) => number {
  const wallOf = (a: Artwork) => `${a.roomId}/${a.axis}/${a.sign}/${a.axis === 0 ? a.x : a.z}`;
  const tops = new Map<string, number>();
  for (const a of artworks) tops.set(wallOf(a), Math.max(tops.get(wallOf(a)) ?? 0, a.y + a.h / 2 + a.border));
  return (art) => {
    const room = plan.room(art.roomId)!;
    const top = tops.get(wallOf(art)) ?? 0;
    return top > trackHeight(room) - 0.099 ? Math.min(highestTrack(room), top + 0.3) : trackHeight(room);
  };
}

/** Further out for tall pictures, and closer in where there is little space in front of the wall. */
export const trackOffset = (art: Artwork): number => Math.min(Math.max(TRACK_OFFSET, art.h / 2), art.clear * 0.6);

/** `u` is the middle of the stretch this lamp covers, seen from the centre of the picture. */
function spotFor(art: Artwork, track: number, light: RoomLight, u: number, width: number): Spot {
  const y = track - 0.1;
  const offset = trackOffset(art);
  const nx = art.axis === 0 ? art.sign : 0;
  const nz = art.axis === 2 ? art.sign : 0;
  const dy = art.y - y;
  const distance = Math.hypot(offset, dy);
  const direction: Spot['direction'] = [(-nx * offset) / distance, dy / distance, (-nz * offset) / distance];

  const reach = Math.hypot(width, art.h) / 2 + art.border;
  const inner = Math.atan((reach * 0.55) / distance);
  const outer = Math.atan((reach * 1.12 + 0.42) / distance);
  const facing = offset / distance;
  return {
    position: [art.x + nx * offset + (art.axis === 2 ? u : 0), y, art.z + nz * offset + (art.axis === 0 ? u : 0)],
    direction,
    cosInner: Math.cos(inner),
    cosOuter: Math.cos(outer),
    power: (light.level * distance * distance) / facing,
    color: light.lamp,
  };
}

/** One lamp per picture, and a row of them for a very wide one. */
export function pictureLights(plan: FloorPlan, artworks: Artwork[], lightOf: (room: Room) => RoomLight): Spot[] {
  const trackOf = trackHeights(plan, artworks);
  return artworks.flatMap((a) => {
    const n = Math.ceil(a.w / LAMP_WIDTH);
    return Array.from({ length: n }, (_, i) => spotFor(a, trackOf(a), lightOf(plan.room(a.roomId)!), ((i + 0.5) / n - 0.5) * a.w, a.w / n));
  });
}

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
