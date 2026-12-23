import { readFileSync } from 'node:fs';
import type { Hangable } from '../src/museum/hang.ts';
import type { Plan } from '../src/museum/plan.ts';

/** The plan every new museum starts with. */
export const original = (): Plan => JSON.parse(readFileSync(new URL('../../backend/src/original-plan.json', import.meta.url), 'utf8'));

const SHAPES = [[3000, 2000], [2000, 3000], [2000, 2000], [4000, 1700], [1600, 2000]] as const;
export const photos = (n: number, name = 'photo'): Hangable[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${name}-${i}`, width: SHAPES[i % 5]![0], height: SHAPES[i % 5]![1] }));

/** The same plan with these photographs given to a room. */
export const housed = (plan: Plan, roomId: string, list: Hangable[]): Plan => ({
  ...plan,
  rooms: plan.rooms.map((r) => (r.id === roomId ? { ...r, photos: [...r.photos, ...list.map(({ id }) => ({ id, place: null, frame: null }))] } : r)),
});

/** Repeatable randomness. */
export function dice(seed: number): (sides: number) => number {
  let s = seed;
  return (sides) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return ((s >>> 8) / 2 ** 24) * sides;
  };
}
