import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBuilding, solidPieces } from '../src/museum/building.ts';
import { hangExhibition, type Hangable } from '../src/museum/hang.ts';
import { lightFor, PRESETS } from '../src/museum/lighting/presets.ts';
import { ALWAYS_OPEN, DOORS, ROOMS, START } from '../src/museum/plan.ts';
import { destinationFor } from '../src/museum/player/destination.ts';
import { Picker } from '../src/museum/player/picking.ts';
import { Walkable } from '../src/museum/walkable.ts';

const SHAPES = [[3000, 2000], [2000, 3000], [2000, 2000], [4000, 1700], [1600, 2000]] as const;
const photos = (n: number, roomId: string | null = null): Hangable[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${roomId}-${i}`, width: SHAPES[i % 5]![0], height: SHAPES[i % 5]![1], roomId }));
const all = new Set(ROOMS.map((r) => r.id));

test('every photo hangs exactly once, in proportion, up to a full house', () => {
  for (const n of [0, 1, 2, 5, 9, 24, 60, 100, 130, 220]) {
    const { artworks, unplaced } = hangExhibition(photos(n));
    assert.equal(unplaced.length, 0, `${n} photos`);
    assert.equal(new Set(artworks.map((a) => a.photo.id)).size, n);
    for (const a of artworks) assert.ok(Math.abs(a.w / a.h - a.photo.width / a.photo.height) < 1e-6);
  }
});

test('pictures never overlap each other, a doorway or a corner', () => {
  for (const n of [1, 7, 24, 60, 100, 130, 220]) {
    const { artworks, open, bare } = hangExhibition(photos(n));
    const { surfaces } = buildBuilding(open, bare);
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
  const { artworks, open } = hangExhibition([...photos(4), ...photos(3, 'after-dark')]);
  assert.equal(artworks.filter((a) => a.roomId === 'after-dark').length, 3);
  assert.deepEqual([...open].sort(), ['after-dark', 'avenue', 'foyer']);
});

test('free-standing walls come down when nothing hangs on them', () => {
  const few = hangExhibition(photos(3, 'square'));
  assert.ok(few.bare.has('square'));
  assert.ok(buildBuilding(few.open, few.bare).rooms.every((r) => r.id !== 'square' || !r.partitions.length));
  assert.ok(!hangExhibition(photos(24, 'square')).bare.has('square'));
});

test('an overfull room spills into others before anything is left out', () => {
  const { artworks, unplaced } = hangExhibition(photos(45, 'strangers'));
  assert.equal(unplaced.length, 0);
  assert.ok(artworks.some((a) => a.roomId !== 'strangers'));
  assert.ok(hangExhibition(photos(600)).unplaced.length > 0);
});

test('an unknown room falls back to automatic placement', () => {
  assert.equal(hangExhibition(photos(3, 'demolished')).artworks.length, 3);
});

test('solid pieces and holes together cover each surface exactly', () => {
  const size = (s: { u0: number; u1: number; v0: number; v1: number }) => (s.u1 - s.u0) * (s.v1 - s.v0);
  for (const s of buildBuilding(all).surfaces) {
    const covered = [...solidPieces(s), ...s.holes].reduce((sum, p) => sum + size(p), 0);
    assert.ok(Math.abs(covered - size(s)) < 1e-6);
  }
});

test('surfaces are grouped zone by zone, as the light baker expects', () => {
  const { surfaces, rooms, doors } = buildBuilding(all);
  const zones = surfaces.map((s) => s.zone);
  assert.deepEqual(zones, [...zones].sort((a, b) => a - b));
  assert.deepEqual([...new Set(zones)], Array.from({ length: rooms.length + doors.length }, (_, i) => i + 1));
});

test('every open room can be reached on foot, and walls stop you', () => {
  const walk = new Walkable(buildBuilding(all));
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
    const { open, artworks } = hangExhibition(photos(3, room.id));
    assert.ok(artworks.every((a) => a.roomId === room.id));
    assert.deepEqual([...open].sort(), [...new Set([...ALWAYS_OPEN, room.id])].sort());
    assert.ok(ALWAYS_OPEN.has(room.id) || DOORS.some((d) => d.rooms[1] === room.id && ALWAYS_OPEN.has(d.rooms[0])), room.id);
  }
});

test('each room takes the light it is given, and falls back to its own design', () => {
  const [day, dark] = ['square', 'after-dark'].map((id) => ROOMS.find((r) => r.id === id)!);
  assert.equal(lightFor(day!).id, 'daylight');
  assert.equal(lightFor(dark!).id, 'spotlights');
  assert.equal(lightFor(day!, { lighting: 'no-longer-offered', brightness: 1 }).id, 'daylight');
  for (const { id } of PRESETS) {
    for (const room of ROOMS) {
      const light = lightFor(room, { lighting: id, brightness: 1.2 });
      const { surfaces } = buildBuilding(all, undefined, (r) => (r === room ? light : lightFor(r)));
      const panels = surfaces.filter((s) => s.material === 'emitter' && s.u0 >= room.bounds.x0 && s.u1 <= room.bounds.x1 && s.v0 >= room.bounds.z0 && s.v1 <= room.bounds.z1);
      assert.equal(panels.length, id === 'spotlights' ? 0 : room.skylights.length, `${room.id} ${id}`);
      assert.ok(panels.every((s) => s.glow?.light === light.sky));
    }
  }
});

test('a click on the floor leads to exactly that point, however far, and always on foot', () => {
  const building = buildBuilding(all);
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
  const walk = new Walkable(buildBuilding(all));
  const way = walk.route({ x: -0.05, z: 2 }, { x: 0.05, z: -4 });
  assert.ok(way.length > 1 && way.length <= 4);
});

test('the top of a bench is not floor', () => {
  const building = buildBuilding(all);
  const picker = new Picker(building.surfaces, []);
  // From two metres away, looking at the middle of the first bench in the avenue.
  const eye = { x: 0, y: 1.65, z: 1.4 };
  const to = { x: 0, y: 0.45 - 1.65, z: -1 - 1.4 };
  const length = Math.hypot(to.y, to.z);
  assert.equal(destinationFor(new Walkable(building), picker, eye, { x: 0, y: to.y / length, z: to.z / length }), null);
});
