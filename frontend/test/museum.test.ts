import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FINISHES } from '../src/admin/plan/finishes.ts';
import { buildBuilding, solidPieces } from '../src/museum/building.ts';
import { hangExhibition } from '../src/museum/hang.ts';
import { ALBEDO, isDark, MATERIAL_INDEX } from '../src/museum/lighting/palette.ts';
import { isClosed, lightFor, needsLightInk, PRESETS, type LightingId } from '../src/museum/lighting/presets.ts';
import { layOut, type Finish } from '../src/museum/plan.ts';
import { destinationFor } from '../src/museum/player/destination.ts';
import { Picker } from '../src/museum/player/picking.ts';
import { Walkable } from '../src/museum/walkable.ts';
import { housed, original, photos } from './plans.ts';

const plan = layOut(original());
const { rooms: ROOMS, doors: DOORS, start: START } = plan;
/** Open even with nothing on the walls. */
const ALWAYS_OPEN = new Set(['foyer', 'avenue']);
const all = new Set(ROOMS.map((r) => r.id));
const hangIn = (roomId: string, n: number, more = 0) => {
  const list = photos(n, roomId);
  return hangExhibition(layOut(housed(original(), roomId, list)), [...list, ...photos(more)]);
};

test('every photo hangs exactly once, in proportion, up to a full house', () => {
  for (const n of [0, 1, 2, 5, 9, 24, 60, 100, 130, 220]) {
    const { artworks, unplaced } = hangExhibition(plan, photos(n));
    assert.equal(unplaced.length, 0, `${n} photos`);
    assert.equal(new Set(artworks.map((a) => a.photo.id)).size, n);
    for (const a of artworks) assert.ok(Math.abs(a.w / a.h - a.photo.width / a.photo.height) < 1e-6);
  }
});

test('pictures never overlap each other, a doorway or a corner', () => {
  for (const n of [1, 7, 24, 60, 100, 130, 220]) {
    const { artworks, open, bare } = hangExhibition(plan, photos(n));
    const { surfaces } = buildBuilding(plan, open, bare);
    const extent = (a: (typeof artworks)[number]) => {
      const u = a.axis === 0 ? a.z : a.x;
      return [u - a.w / 2 - a.border, u + a.w / 2 + a.border] as const;
    };
    for (const a of artworks) {
      const d = a.axis === 0 ? a.x : a.z;
      const [u0, u1] = extent(a);
      const wall = surfaces.find((s) => s.axis === a.axis && s.sign === a.sign && s.d === d && s.u0 <= u0 && s.u1 >= u1);
      assert.ok(wall, `${n}: ${a.photo.id} is on a wall`);
      assert.ok(wall.holes.every((h) => h.u1 <= u0 || h.u0 >= u1), `${n}: ${a.photo.id} clears doorways`);
      for (const b of artworks) {
        if (a === b || a.axis !== b.axis || a.sign !== b.sign) continue;
        if ((b.axis === 0 ? b.x : b.z) !== d) continue;
        const [v0, v1] = extent(b);
        assert.ok(v1 <= u0 || v0 >= u1, `${n}: ${a.photo.id} and ${b.photo.id} are apart`);
      }
    }
  }
});

test('explicit rooms are honoured and rooms with nothing in them are sealed', () => {
  const { artworks, open } = hangIn('after-dark', 3, 4);
  assert.equal(artworks.filter((a) => a.roomId === 'after-dark').length, 3);
  assert.deepEqual([...open].sort(), ['after-dark', 'avenue', 'foyer']);
});

test('free-standing walls come down when nothing hangs on them', () => {
  const few = hangIn('square', 3);
  assert.ok(few.bare.has('square'));
  assert.ok(buildBuilding(plan, few.open, few.bare).rooms.every((r) => r.id !== 'square' || !r.partitions.length));
  assert.ok(!hangIn('square', 24).bare.has('square'));
});

test('an overfull room spills into others before anything is left out', () => {
  const { artworks, unplaced } = hangIn('strangers', 45);
  assert.equal(unplaced.length, 0);
  assert.ok(artworks.some((a) => a.roomId !== 'strangers'));
  assert.ok(hangExhibition(plan, photos(600)).unplaced.length > 0);
});

test('an unknown room falls back to automatic placement', () => {
  const list = photos(3);
  assert.equal(hangExhibition(layOut(housed(original(), 'demolished', list)), list).artworks.length, 3);
  // The same goes for a room that takes no photographs.
  const { artworks } = hangExhibition(layOut(housed(original(), 'foyer', list)), list);
  assert.ok(artworks.length === 3 && artworks.every((a) => a.roomId !== 'foyer'));
});

test('solid pieces and holes together cover each surface exactly', () => {
  const size = (s: { u0: number; u1: number; v0: number; v1: number }) => (s.u1 - s.u0) * (s.v1 - s.v0);
  for (const s of buildBuilding(plan, all).surfaces) {
    const covered = [...solidPieces(s), ...s.holes].reduce((sum, p) => sum + size(p), 0);
    assert.ok(Math.abs(covered - size(s)) < 1e-6);
  }
});

test('surfaces are grouped zone by zone, as the light baker expects', () => {
  const { surfaces, rooms, doors } = buildBuilding(plan, all);
  const zones = surfaces.map((s) => s.zone);
  assert.deepEqual(zones, [...zones].sort((a, b) => a - b));
  assert.deepEqual([...new Set(zones)], Array.from({ length: rooms.length + doors.length }, (_, i) => i + 1));
});

test('every open room can be reached on foot, and walls stop you', () => {
  const walk = new Walkable(buildBuilding(plan, all));
  const step = 0.2;
  const key = (i: number, j: number) => `${i},${j}`;
  const seen = new Set<string>([key(0, 0)]);
  const queue: [number, number][] = [[0, 0]];
  const reached = new Set<string>();
  assert.ok(walk.has(START.x, START.z));
  while (queue.length) {
    const [i, j] = queue.pop()!;
    const from = { x: START.x + i * step, z: START.z + j * step };
    const room = ROOMS.find((r) => from.x > r.bounds.x0 && from.x < r.bounds.x1 && from.z > r.bounds.z0 && from.z < r.bounds.z1);
    if (room) reached.add(room.id);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const next = key(i + di, j + dj);
      if (seen.has(next) || !walk.has(from.x + di * step, from.z + dj * step)) continue;
      seen.add(next);
      queue.push([i + di, j + dj]);
    }
  }
  assert.equal(reached.size, ROOMS.length);
  const stopped = walk.move({ x: 0, z: 0 }, 100, 0);
  assert.ok(stopped.x < 4);
});

test('doors line up with the rooms they join', () => {
  for (const door of DOORS) {
    for (const [i, id] of door.rooms.entries()) {
      const b = ROOMS.find((r) => r.id === id)!.bounds;
      const edges = door.axis === 'x' ? [b.x0, b.x1] : [b.z0, b.z1];
      assert.ok(edges.includes(door.planes[i]!), `${door.rooms.join('–')} plane ${i}`);
    }
  }
});

test('rooms do not run into each other', () => {
  for (const [i, { id, bounds: a }] of ROOMS.entries()) {
    for (const { id: other, bounds: b } of ROOMS.slice(i + 1)) {
      assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.z1 <= b.z0 || b.z1 <= a.z0, `${id} and ${other}`);
    }
  }
});

test('any room can be the only one in use: it opens straight off the foyer or the avenue', () => {
  for (const room of ROOMS.filter((r) => r.hangs)) {
    const { open, artworks } = hangIn(room.id, 3);
    assert.ok(artworks.every((a) => a.roomId === room.id));
    assert.deepEqual([...open].sort(), [...new Set([...ALWAYS_OPEN, room.id])].sort());
    assert.ok(ALWAYS_OPEN.has(room.id) || DOORS.some((d) => d.rooms[1] === room.id && ALWAYS_OPEN.has(d.rooms[0])), room.id);
  }
});

test('each room takes the light it is given', () => {
  const [day, dark] = ['square', 'after-dark'].map((id) => ROOMS.find((r) => r.id === id)!);
  assert.equal(lightFor(day!).id, 'daylight');
  assert.equal(lightFor(dark!).id, 'spotlights');
  for (const { id } of PRESETS) {
    for (const room of ROOMS) {
      const light = lightFor({ lighting: id, brightness: 1.2 });
      const { surfaces } = buildBuilding(plan, all, undefined, (r) => (r === room ? light : lightFor(r)));
      const panels = surfaces.filter((s) => s.material === 'emitter' && s.u0 >= room.bounds.x0 && s.u1 <= room.bounds.x1 && s.v0 >= room.bounds.z0 && s.v1 <= room.bounds.z1);
      assert.equal(panels.length, isClosed(id) ? 0 : room.skylights.length, `${room.id} ${id}`);
      assert.ok(panels.every((s) => s.glow?.light === light.sky));
    }
  }
});

test('a click on the floor leads to exactly that point, however far, and always on foot', () => {
  const building = buildBuilding(plan, all);
  const walk = new Walkable(building);
  const picker = new Picker(building.surfaces, []);
  let exact = 0;
  let farthest = 0;
  for (const room of ROOMS) {
    const b = room.bounds;
    for (const [fx, fz] of [[0.2, 0.2], [0.5, 0.3], [0.8, 0.8]] as const) {
      const eye = { ...walk.nearest(b.x0 + (b.x1 - b.x0) * fx, b.z0 + (b.z1 - b.z0) * fz), y: 1.65 };
      for (let i = 0; i < 24; i++) {
        for (const pitch of [-1.2, -0.5, -0.2, -0.1, -0.06, 0, 0.1]) {
          const yaw = (i / 24) * Math.PI * 2;
          const dir = { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };
          const spot = destinationFor(walk, picker, eye, dir);
          const reach = pitch < 0 ? eye.y / -dir.y : Infinity;
          // On a wall, a bench or the ceiling there is nowhere to go.
          if (reach === Infinity || picker.distance(eye, dir, reach) < reach) assert.equal(spot, null);
          if (!spot) continue;
          const where = `${room.id} yaw ${yaw.toFixed(2)} pitch ${pitch}`;
          assert.ok(walk.has(spot.x, spot.z), where);
          const t = eye.y / -dir.y;
          const floor = { x: eye.x + dir.x * t, z: eye.z + dir.z * t };
          if (pitch < 0 && picker.distance(eye, dir, t) === t && walk.has(floor.x, floor.z)) {
            exact++;
            assert.ok(Math.hypot(floor.x - spot.x, floor.z - spot.z) < 1e-6, where);
            farthest = Math.max(farthest, spot.distance);
          }
          let at: { x: number; z: number } = eye;
          for (const corner of walk.route(eye, spot)) {
            assert.ok(walk.clear(at, corner), where);
            at = corner;
          }
          assert.deepEqual([at.x, at.z], [spot.x, spot.z]);
        }
      }
    }
  }
  assert.ok(exact > 1000 && farthest > 20, `${exact} exact, farthest ${farthest}`);
});

test('the way around a bench is a detour, not a dead end', () => {
  const walk = new Walkable(buildBuilding(plan, all));
  const way = walk.route({ x: -0.05, z: 2 }, { x: 0.05, z: -4 });
  assert.ok(way.length > 1 && way.length <= 4);
});

test('the top of a bench is not floor', () => {
  const building = buildBuilding(plan, all);
  const picker = new Picker(building.surfaces, []);
  // From two metres away, looking at the middle of the first bench in the avenue.
  const eye = { x: 0, y: 1.65, z: 1.4 };
  const to = { x: 0, y: 0.45 - 1.65, z: -1 - 1.4 };
  const length = Math.hypot(to.y, to.z);
  assert.equal(destinationFor(new Walkable(building), picker, eye, { x: 0, y: to.y / length, z: to.z / length }), null);
});

test('every wall and every light on offer can be drawn, and saved', async () => {
  // Found when it runs: the image of the frontend is built without the backend.
  const saved: { FINISHES: string[]; LIGHTING: string[] } = await import(new URL('../../backend/src/looks.ts', import.meta.url).href);
  assert.deepEqual(FINISHES.map((f) => f.id).sort(), [...saved.FINISHES].sort());
  assert.deepEqual(PRESETS.map((p) => p.id).sort(), [...saved.LIGHTING].sort());
  // The shaders tell painted walls, other walls and everything else apart by their order.
  const order = Object.entries(MATERIAL_INDEX).sort((a, b) => a[1] - b[1]).map(([name]) => name);
  assert.equal(new Set(order).size, order.length);
  assert.deepEqual(order.slice(0, FINISHES.length).sort(), FINISHES.map((f) => f.id).sort());
  assert.equal(order[6], 'red');
  assert.equal(order[FINISHES.length - 1], 'steel');
  for (const [name, colour] of Object.entries(ALBEDO)) assert.ok(colour.every((c) => c >= 0 && c < 0.9), name);
  assert.ok(isDark('charcoal') && isDark('brick') && !isDark('plaster') && !isDark('concrete') && !isDark('oak'));
  for (const { id } of PRESETS) {
    const { sky, panel, lamp, level } = lightFor({ lighting: id, brightness: 1.6 });
    assert.equal(!sky, isClosed(id));
    assert.ok([...panel, ...lamp, level].every((v) => v >= 0 && v < 3), id);
    assert.ok(sky || level > 1, `${id}: a room without a sky has strong lamps`);
  }
  // Lettering: black by day, light on dark walls and in the dark, and black again on white under lamps.
  const ink = (finish: Finish, lighting: LightingId, lamps = false) => needsLightInk(finish, lightFor({ lighting, brightness: 1 }), lamps);
  assert.ok(!ink('plaster', 'daylight') && !ink('concrete', 'soft') && !ink('oak', 'golden'));
  assert.ok(ink('charcoal', 'noon') && ink('brick', 'daylight', true) && ink('plaster', 'spotlights') && ink('concrete', 'neon') && ink('grey', 'darkroom'));
  assert.ok(!ink('plaster', 'spotlights', true) && !ink('plaster', 'moonlight', true));
});
