import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { faultIn, ORIGINAL_PLAN, planSchema, type Plan } from '../src/plan.ts';

const MUSIC = { src: '/media/0b0f8f5e-2f0f-4a57-9d2c-3a1f6f0f7a11/track.mp3', name: 'Rain.mp3', volume: 0.6 };
const original = (): Plan => JSON.parse(ORIGINAL_PLAN);

async function accepts(plan: unknown): Promise<boolean> {
  const app = Fastify();
  app.put('/', { schema: { body: planSchema } }, async () => ({}));
  const { statusCode } = await app.inject({ method: 'PUT', url: '/', payload: plan as object });
  await app.close();
  return statusCode === 200;
}

test('the original plan is accepted and has no faults', async () => {
  assert.equal(faultIn(original()), null);
  assert.ok(await accepts(original()));
});

test('a room can have music', async () => {
  const plan = original();
  plan.rooms[1]!.music = MUSIC;
  assert.ok(await accepts(plan));
});

test('a photograph can hang where the admin puts it, or be left to the museum', async () => {
  const id = '0b0f8f5e-2f0f-4a57-9d2c-3a1f6f0f7a11';
  const place = { axis: 0, sign: -1, d: 4, u: 1.25, y: 1.55, w: 0.9 };
  const hanging = (photo: object) => {
    const plan = original();
    Object.assign(plan.rooms[1]!, { photos: [{ id, place, frame: null, ...photo }], automatic: false });
    return accepts(plan);
  };
  assert.ok(await hanging({}));
  assert.ok(await hanging({ place: null, frame: 'mat' }));
  for (const wrong of [{ id: 'photo-1' }, { frame: 'gold' }, { place: { ...place, axis: 1 } }, { place: { ...place, sign: 0 } }, { place: { ...place, w: 0 } }, { place: { ...place, y: 99 } }, { place: {} }]) {
    assert.equal(await hanging(wrong), false, JSON.stringify(wrong));
  }
});

test('a plan of the wrong shape is refused', async () => {
  assert.equal(await accepts({}), false);
  assert.equal(await accepts({ ...original(), rooms: [] }), false);
  for (const change of [{ height: 200 }, { finish: 'gold' }, { name: '' }, { parts: [] }, { parts: [{ x0: 0, x1: 'wide', z0: 0, z1: 1 }] }, { id: 'No spaces' },
    { lighting: 'disco' }, { brightness: 9 }, { music: { ...MUSIC, volume: 2 } }, { music: { ...MUSIC, src: 'https://example.com/a.mp3' } }, { music: { ...MUSIC, src: '/media/../track.mp3' } }]) {
    const plan = original();
    Object.assign(plan.rooms[1]!, change);
    assert.equal(await accepts(plan), false, JSON.stringify(change));
  }
});

test('plans that would strand visitors have a fault', () => {
  const broken = (change: (plan: Plan) => void) => {
    const plan = original();
    change(plan);
    return faultIn(plan);
  };
  assert.match(broken((p) => { p.start.x = 200; })!, /entrance/);
  assert.match(broken((p) => { p.rooms[2]!.parts[0]!.x1 += 3; })!, /overlap/);
  assert.match(broken((p) => { p.rooms.pop(); })!, /door/);
  assert.match(broken((p) => { p.rooms[1]!.id = p.rooms[0]!.id; })!, /id/);
  assert.match(broken((p) => { p.rooms[3]!.parts[0]!.x1 = p.rooms[3]!.parts[0]!.x0; })!, /small/);
});
