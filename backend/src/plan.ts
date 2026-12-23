import { readFileSync } from 'node:fs';
import { FINISHES, LIGHTING } from './looks.ts';
import { MUSIC_SRC } from './music.ts';
import { pool, transaction } from './db.ts';

/**
 * The floor plan: rooms with their light, music and photographs, doors and the
 * way in, in metres. The frontend turns it into a building; here it is only
 * stored and kept from being nonsense.
 */
interface Area {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Music {
  src: string;
  /** As uploaded; visitors are not told. */
  name?: string;
  volume: number;
}

/** A photograph in a room. Without a place, the museum finds it one there. */
export interface Hung {
  id: string;
  place: { axis: 0 | 2; sign: 1 | -1; d: number; u: number; y: number; w: number } | null;
  frame: string | null;
}

export interface Plan {
  rooms: { id: string; name: string; parts: Area[]; music: Music | null; photos: Hung[]; [key: string]: unknown }[];
  doors: { id: string; rooms: [string, string]; [key: string]: unknown }[];
  start: { x: number; z: number; yaw: number };
}

export interface Plans {
  /** What the admin is working on. */
  draft: Plan;
  /** What visitors walk through. */
  published: Plan;
}

export class InvalidPlanError extends Error {}

/** The building every new museum starts with; migration 3 stores it. */
export const ORIGINAL_PLAN = readFileSync(new URL('./original-plan.json', import.meta.url), 'utf8');

export async function getPlans(): Promise<Plans> {
  const { rows } = await pool.query<{ name: keyof Plans; plan: Plan }>('SELECT name, plan FROM plans');
  return Object.fromEntries(rows.map((r) => [r.name, r.plan])) as unknown as Plans;
}

export async function getPublishedPlan(): Promise<Plan> {
  return (await getPlans()).published;
}

/** Returns the draft it replaces. */
export async function saveDraft(plan: Plan): Promise<Plan> {
  const { rows } = await pool.query<{ plan: Plan }>(
    `WITH old AS (SELECT name, plan FROM plans WHERE name = 'draft' FOR UPDATE)
     UPDATE plans SET plan = $1, updated_at = now() FROM old WHERE plans.name = old.name RETURNING old.plan`,
    [JSON.stringify(plan)],
  );
  return rows[0]!.plan;
}

const contains = (a: Area, x: number, z: number) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1;

/** What would leave visitors with a broken building. The editor explains these as they happen. */
export function faultIn(plan: Plan): string | null {
  const ids = new Set(plan.rooms.map((r) => r.id));
  if (ids.size !== plan.rooms.length) return 'Two rooms share an id.';
  for (const room of plan.rooms) {
    if (room.parts.some((p) => p.x1 - p.x0 < 1 || p.z1 - p.z0 < 1)) return `“${room.name}” is too small to stand in.`;
  }
  if (plan.doors.some((d) => d.rooms[0] === d.rooms[1] || d.rooms.some((id) => !ids.has(id)))) return 'A door leads to a room that does not exist.';
  if (!plan.rooms.some((r) => r.parts.some((p) => contains(p, plan.start.x, plan.start.z)))) return 'The entrance is not inside a room.';
  for (const [i, a] of plan.rooms.entries()) {
    for (const b of plan.rooms.slice(i + 1)) {
      if (a.parts.some((p) => b.parts.some((q) => p.x0 < q.x1 && q.x0 < p.x1 && p.z0 < q.z1 && q.z0 < p.z1))) {
        return `“${a.name}” and “${b.name}” overlap.`;
      }
    }
  }
  return null;
}

/** Puts photographs into rooms of the draft and of the published plan alike, wherever those have such a room. */
export const hangInRooms = (rooms: Map<string, string[]>): Promise<void> =>
  transaction(async (client) => {
    const { rows } = await client.query<{ name: keyof Plans; plan: Plan }>('SELECT name, plan FROM plans FOR UPDATE');
    for (const { name, plan } of rows) {
      for (const room of plan.rooms) room.photos.push(...(rooms.get(room.id) ?? []).map((id) => ({ id, place: null, frame: null })));
      await client.query('UPDATE plans SET plan = $2 WHERE name = $1', [name, JSON.stringify(plan)]);
    }
  });

/**
 * Opens the draft to visitors, along with the photographs that were waiting for
 * it. Returns the plan it replaces.
 */
export const publishDraft = (): Promise<Plan> =>
  transaction(async (client) => {
    const { rows } = await client.query<{ name: keyof Plans; plan: Plan }>('SELECT name, plan FROM plans FOR UPDATE');
    const { plan } = rows.find((r) => r.name === 'draft')!;
    const fault = faultIn(plan);
    if (fault) throw new InvalidPlanError(fault);
    await client.query("UPDATE plans SET plan = $1, updated_at = now() WHERE name = 'published'", [JSON.stringify(plan)]);
    await client.query('UPDATE photos SET held = false WHERE held');
    return rows.find((r) => r.name === 'published')!.plan;
  });

// --- What a plan may look like ---------------------------------------------

const metres = { type: 'number', minimum: -250, maximum: 250 } as const;
const id = { type: 'string', pattern: '^[a-z0-9-]{1,40}$' } as const;
const edges = { x0: metres, x1: metres, z0: metres, z1: metres } as const;
const FRAMES = ['mat', 'black', 'float'];
const area = { type: 'object', additionalProperties: false, required: ['x0', 'x1', 'z0', 'z1'], properties: edges } as const;
const strict = <P extends Record<string, unknown>>(properties: P, optional: (keyof P)[] = []) =>
  ({ type: 'object', additionalProperties: false, required: Object.keys(properties).filter((k) => !optional.includes(k)), properties }) as const;

export const planSchema = strict({
  rooms: {
    type: 'array', minItems: 1, maxItems: 60,
    items: strict({
      id,
      name: { type: 'string', minLength: 1, maxLength: 40 },
      parts: { type: 'array', minItems: 1, maxItems: 12, items: area },
      height: { type: 'number', minimum: 2.6, maximum: 10 },
      finish: { type: 'string', enum: [...FINISHES] },
      hangs: { type: 'boolean' },
      automatic: { type: 'boolean' },
      keepOpen: { type: 'boolean' },
      frame: { type: 'string', enum: FRAMES },
      printArea: { type: 'number', minimum: 0.4, maximum: 5 },
      lighting: { type: 'string', enum: [...LIGHTING] },
      brightness: { type: 'number', minimum: 0.4, maximum: 1.6 },
      music: {
        ...strict({
          src: { type: 'string', pattern: MUSIC_SRC },
          name: { type: 'string', maxLength: 200 },
          volume: { type: 'number', minimum: 0, maximum: 1 },
        }),
        type: ['object', 'null'],
      },
      photos: {
        type: 'array', maxItems: 2000,
        items: strict({
          id: { type: 'string', format: 'uuid' },
          place: {
            ...strict({
              axis: { type: 'integer', enum: [0, 2] },
              sign: { type: 'integer', enum: [1, -1] },
              d: metres,
              u: metres,
              y: { type: 'number', minimum: 0, maximum: 10 },
              w: { type: 'number', minimum: 0.05, maximum: 80 },
            }),
            type: ['object', 'null'],
          },
          frame: { type: ['string', 'null'], enum: [...FRAMES, null] },
        }),
      },
      skylights: { type: 'array', maxItems: 80, items: area },
      partitions: {
        type: 'array', maxItems: 30,
        items: strict({ ...edges, height: { type: 'number', minimum: 1, maximum: 10 }, spare: { type: 'boolean' } }),
      },
      benches: { type: 'array', maxItems: 30, items: area },
    }),
  },
  doors: {
    type: 'array', maxItems: 200,
    items: strict({
      id,
      rooms: { type: 'array', minItems: 2, maxItems: 2, items: id },
      axis: { type: 'string', enum: ['x', 'z'] },
      planes: { type: 'array', minItems: 2, maxItems: 2, items: metres },
      from: metres,
      to: metres,
      height: { type: 'number', minimum: 1.9, maximum: 9.5 },
    }),
  },
  start: strict({ x: metres, z: metres, yaw: { type: 'number', minimum: -10, maximum: 10 } }),
});
