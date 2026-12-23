import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDoor, addItem, addPart, addRoom, areaOf, changeDoor, changeItem, changeRoom, doorAt, moveRoom, moveStart, neighboursOf, removeItem, removePart,
  removeRoom, resizePart, shift, singleRoom, snapEdge, snapMove, turnStart,
} from '../src/admin/plan/edit.ts';
import { problemsIn } from '../src/admin/plan/problems.ts';
import { buildBuilding, solidPieces } from '../src/museum/building.ts';
import { comfortableCapacity, hangExhibition } from '../src/museum/hang.ts';
import { pictureLights, titleLights } from '../src/museum/lighting/spots.ts';
import { lightFor } from '../src/museum/lighting/presets.ts';
import { hangingRooms, isReachable, layOut, openings, titlePlace, type Plan } from '../src/museum/plan.ts';
import { contains, depth, floorArea, isOnePiece, tilesOf, wallLoops, width } from '../src/museum/shape.ts';
import { Walkable } from '../src/museum/walkable.ts';
import { dice, housed, original, photos } from './plans.ts';

const L = [areaOf(0, 0, 10, 4), areaOf(0, 4, 4, 12)];
const U = [areaOf(0, 0, 3, 10), areaOf(3, 7, 9, 10), areaOf(9, 0, 12, 10)];
const RING = [areaOf(0, 0, 12, 3), areaOf(0, 3, 3, 9), areaOf(9, 3, 12, 9), areaOf(0, 9, 12, 12)];

/** Whatever was drawn, the museum built from it must hold together. */
function check(plan: Plan, about: string) {
  const layout = layOut(plan);
  const title = titlePlace(layout);
  const capacity = hangingRooms(layout).reduce((sum, r) => sum + comfortableCapacity(layout, r), 0);
  for (const n of [0, 3, Math.ceil(capacity / 2), capacity]) {
    const { artworks, open, bare, unplaced } = hangExhibition(layout, photos(n));
    const where = `${about}, ${n} photos`;
    assert.equal(artworks.length + unplaced.length, n, where);
    assert.equal(new Set(artworks.map((a) => a.photo.id)).size, artworks.length, where);
    if (n <= capacity / 2 && n <= 3) assert.equal(unplaced.length, 0, where);
    const building = buildBuilding(layout, open, bare);
    const { surfaces, rooms } = building;

    for (const s of surfaces) {
      const size = (p: { u0: number; u1: number; v0: number; v1: number }) => (p.u1 - p.u0) * (p.v1 - p.v0);
      assert.ok(size(s) > 0, `${where}: a surface has no size`);
      assert.ok(Math.abs([...solidPieces(s), ...s.holes].reduce((sum, p) => sum + size(p), 0) - size(s)) < 1e-6, `${where}: ${s.material} is covered`);
    }

    const walk = new Walkable(building);
    for (const [i, a] of artworks.entries()) {
      const [u, d] = a.axis === 0 ? [a.z, a.x] : [a.x, a.z];
      const [u0, u1] = [u - a.w / 2 - a.border, u + a.w / 2 + a.border];
      const wall = surfaces.find((s) => s.axis === a.axis && s.sign === a.sign && s.d === d && s.u0 <= u0 && s.u1 >= u1);
      assert.ok(wall, `${where}: ${a.photo.id} is on a wall`);
      assert.ok(wall.holes.every((h) => h.u1 <= u0 || h.u0 >= u1), `${where}: ${a.photo.id} clears the doors`);
      assert.ok(a.y + a.h / 2 + a.border < wall.v1 && a.y - a.h / 2 - a.border > 0.3, `${where}: ${a.photo.id} fits the height of the wall`);
      if (title && title.axis === a.axis && title.sign === a.sign && title.d === d) assert.ok(title.u1 <= u0 || title.u0 >= u1, `${where}: ${a.photo.id} clears the title`);
      for (const b of artworks.slice(i + 1)) {
        if (a.axis !== b.axis || a.sign !== b.sign || (b.axis === 0 ? b.x : b.z) !== d) continue;
        const v = b.axis === 0 ? b.z : b.x;
        assert.ok(v + b.w / 2 + b.border <= u0 || v - b.w / 2 - b.border >= u1, `${where}: ${a.photo.id} and ${b.photo.id} are apart`);
      }
      // Its lamp hangs inside the room, and someone can stand in front of it.
      const room = rooms.find((r) => r.id === a.roomId)!;
      const [spot] = pictureLights(layout, [a], lightFor);
      const at = (x: number, z: number) => room.tiles.some((t) => contains(t, x, z));
      assert.ok(at(spot!.position[0], spot!.position[2]), `${where}: the lamp of ${a.photo.id} is in the room`);
      const from = walk.nearest(a.x + (a.axis === 0 ? a.sign * 0.7 : 0), a.z + (a.axis === 2 ? a.sign * 0.7 : 0));
      assert.ok(at(from.x, from.z) && Math.hypot(from.x - a.x, from.z - a.z) < 2.2, `${where}: ${a.photo.id} can be looked at`);
    }
    for (const spot of titleLights(layout.entrance, title, lightFor({ lighting: 'spotlights', brightness: 1 }))) {
      assert.ok([...spot.position, ...spot.direction, spot.power].every(Number.isFinite), where);
    }
    // Every open room can be walked to from the entrance.
    for (const room of rooms) {
      const to = room.walls.length ? walk.nearest((room.tiles[0]!.x0 + room.tiles[0]!.x1) / 2, (room.tiles[0]!.z0 + room.tiles[0]!.z1) / 2) : plan.start;
      const way = walk.route(plan.start, to);
      const end = way.at(-1) ?? plan.start;
      assert.ok(Math.hypot(end.x - to.x, end.z - to.z) < 1e-6, `${where}: there is a way to ${room.name}`);
    }
  }
}

const roomOf = (plan: Plan, id: string) => plan.rooms.find((r) => r.id === id)!;

test('floors and walls follow the shape of the room', () => {
  assert.equal(floorArea(L), 72);
  assert.equal(floorArea([areaOf(0, 0, 4, 4), areaOf(2, 2, 6, 6)]), 28);
  for (const [parts, walls, loops] of [[[areaOf(0, 0, 4, 4)], 4, 1], [L, 6, 1], [U, 8, 1], [RING, 8, 2]] as const) {
    const found = wallLoops([...parts]);
    assert.equal(found.length, loops);
    assert.equal(found.flat().length, walls);
    const length = found.flat().reduce((sum, w) => sum + w.u1 - w.u0, 0);
    // Walls that face opposite ways are equally long in total, or there would be a gap.
    for (const axis of [0, 2]) assert.equal(found.flat().filter((w) => w.axis === axis).reduce((sum, w) => sum + w.sign * (w.u1 - w.u0), 0), 0);
    assert.ok(length > 0);
    const tiles = tilesOf([...parts]);
    for (const [i, a] of tiles.entries()) for (const b of tiles.slice(i + 1)) assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.z1 <= b.z0 || b.z1 <= a.z0);
  }
  assert.ok(isOnePiece(U));
  assert.ok(!isOnePiece([areaOf(0, 0, 2, 2), areaOf(2, 2, 4, 4)]), 'corners alone do not join');
});

test('the original plan has nothing to complain about', () => {
  assert.deepEqual(problemsIn(original()), []);
  check(original(), 'original');
});

test('a museum can start from one empty room and grow into any shape', () => {
  let plan = singleRoom();
  check(plan, 'one room');
  assert.deepEqual(problemsIn(plan).filter((p) => p.serious), []);

  // A corridor off the entrance gets its door by itself, and so does a room at its end.
  let corridor: string, gallery: string;
  [plan, corridor] = addRoom(plan, areaOf(6.4, -1.4, 30, 1.4));
  assert.equal(plan.doors.length, 1);
  [plan, gallery] = addRoom(plan, areaOf(30.4, -8, 40, 8));
  assert.equal(plan.doors.length, 2);
  plan = addPart(plan, gallery, areaOf(40, 2, 48, 8))!;
  assert.equal(roomOf(plan, gallery).parts.length, 2);
  assert.equal(addPart(plan, gallery, areaOf(60, 60, 66, 66)), null);
  const layout = layOut(plan);
  assert.ok([corridor, gallery].every((id) => isReachable(layout, id)));
  assert.deepEqual(problemsIn(plan), []);
  check(plan, 'corridor and L');

  // Pictures at the far end open the corridor on the way there, and nothing else.
  assert.equal(hangExhibition(layOut(housed(plan, gallery, photos(2))), photos(2)).open.size, 3);
  assert.deepEqual([...openings(layout, [])], [layout.entrance.id]);
});

test('rooms of every shape can be furnished, entered and filled', () => {
  for (const [name, parts] of [['L', L], ['U', U], ['ring', RING]] as const) {
    let plan = singleRoom();
    let id: string;
    [plan, id] = addRoom(plan, shift(parts[0]!, 6.4, -4));
    for (const p of parts.slice(1)) {
      const next = addPart(plan, id, shift(p, 6.4, -4));
      assert.ok(next, name);
      plan = next;
    }
    assert.deepEqual(problemsIn(plan).filter((p) => p.serious), [], name);
    check(plan, name);
    const small = removePart(plan, id, parts.length - 1);
    if (small) check(small, `${name} without its last part`);
  }
});

test('doors stay with their walls, or go when the rooms part', () => {
  let plan = singleRoom();
  const entrance = plan.rooms[0]!.id;
  let id: string;
  [plan, id] = addRoom(plan, areaOf(6.4, -5, 14, 5));
  const door = plan.doors[0]!;
  assert.deepEqual([...door.planes].sort((a, b) => a - b), [6, 6.4]);

  const wider = resizePart(plan, entrance, 0, areaOf(-6, -5, 6.2, 5));
  assert.equal(wider.doors[0]!.id, door.id);
  assert.ok(wider.doors[0]!.planes.includes(6.2));

  const along = moveRoom(plan, id, 0, 6);
  assert.equal(along.doors.length, 1);
  assert.ok(along.doors[0]!.from >= 1 && along.doors[0]!.to <= 5);

  const away = moveRoom(plan, id, 10, 0);
  assert.equal(away.doors.length, 0);
  assert.match(problemsIn(away).map((p) => p.text).join(), /no door/);
  assert.equal(moveRoom(away, id, -10, 0).doors.length, 1, 'coming back makes a door again');

  const low = changeRoom(plan, id, { height: 2.8 });
  assert.ok(low.doors[0]!.height < 2.8);
  const slid = changeDoor(plan, door.id, { middle: 100, width: 100 }).doors[0]!;
  assert.deepEqual([slid.from, slid.to], [-4.8, 4.8]);
  assert.equal(removeRoom(plan, id).doors.length, 0);
});

test('a click on a shared wall makes a door there, beside the ones it has', () => {
  let plan = singleRoom();
  [plan] = addRoom(plan, areaOf(6.4, -5, 14, 5));
  assert.equal(doorAt(plan, -6, 0, 1), null, 'an outer wall leads nowhere');
  const second = doorAt(plan, 6.2, 4, 1)!;
  const [both] = addDoor(plan, second);
  const [a, b] = both.doors.map((d) => [d.from, d.to]).sort((p, q) => p[0]! - q[0]!);
  assert.ok(a![1]! < b![0]!);
  assert.equal(layOut(both).doors.length, 2);
  check(both, 'two doors in one wall');
});

test('nothing is left standing outside when a room shrinks or moves', () => {
  let plan = original();
  const square = roomOf(plan, 'square');
  const inside = (p: Plan, id: string) => {
    const r = roomOf(p, id);
    const tiles = tilesOf(r.parts);
    return [...r.partitions, ...r.benches, ...r.skylights].every((i) => tiles.some((t) => i.x0 >= t.x0 && i.x1 <= t.x1 && i.z0 >= t.z0 && i.z1 <= t.z1));
  };
  const part = square.parts[0]!;
  plan = resizePart(plan, 'square', 0, { ...part, x1: part.x0 + width(part) / 2, z1: part.z0 + depth(part) / 2 });
  assert.ok(inside(plan, 'square'));
  plan = moveRoom(original(), 'foyer', 0, 1);
  assert.equal(layOut(plan).entrance.id, 'foyer', 'the entrance goes with its room');
  const without = removeRoom(original(), 'foyer');
  assert.ok(without.rooms.some((r) => r.parts.some((p) => contains(p, without.start.x, without.start.z))));
});

test('mistakes are pointed out, and the serious ones as such', () => {
  const serious = (p: Plan) => problemsIn(p).filter((x) => x.serious).map((x) => x.text).join('\n');
  const [two] = addRoom(singleRoom(), areaOf(4, -2, 12, 2));
  assert.match(serious(two), /overlap/);
  const [close] = addRoom(singleRoom(), areaOf(6.1, -2, 12, 2));
  assert.match(serious(close), /too close/);

  let [plan, id] = addRoom(singleRoom(), areaOf(6.4, -5, 14, 5));
  const door = plan.doors[0]!;
  const blocked = addItem(plan, 'partitions', areaOf(6.6, door.from - 1, 7, door.to + 1))!;
  assert.match(serious(blocked[0]), /in the way/);
  assert.equal(serious(removeItem(blocked[0], 'partitions', id, 0)), '');
  const bench = addItem(plan, 'benches', areaOf(-0.5, 3.8, 0.5, 4.2))!;
  assert.match(serious(bench[0]), /entrance is too close/);
  assert.match(serious(resizePart(plan, id, 0, areaOf(6.4, -40, 96, 40))), /too large/);
});

test('edges settle against neighbours at the thickness of a wall', () => {
  const plan = singleRoom();
  const near = neighboursOf(plan, null);
  assert.equal(snapEdge('x0', areaOf(6.71, -4.8, 12, 3), near, 0.4), 6.4);
  assert.equal(snapEdge('z0', areaOf(6.4, -4.8, 12, 3), near, 0.4), -5);
  assert.equal(snapEdge('x1', areaOf(6.4, -5, 12.33, 3), near, 0.4), 12.4);
  assert.deepEqual(snapMove([areaOf(20, 0, 26, 6)], -13.4, -0.9, near, 0.4), [-13.6, -1]);
});

test('whatever is drawn, in any order, the building holds together', () => {
  let sound = 0;
  for (let seed = Number(process.env.FROM ?? 1); seed <= Number(process.env.SEEDS ?? 60); seed++) {
    const roll = dice(seed * 7919);
    const pick = <T,>(list: T[]): T => list[Math.floor(roll(list.length))]!;
    const grid = (sides: number) => Math.round(roll(sides) / 0.2) * 0.2;
    let plan = seed % 3 ? singleRoom() : original();
    for (let n = 0; n < 14; n++) {
      const room = pick(plan.rooms);
      const part = Math.floor(roll(room.parts.length));
      const p = room.parts[part]!;
      // Beside an existing part, a wall away, or flush with it for a wing.
      const beside = (gap: number) => {
        const [w, d] = [3 + grid(9), 3 + grid(9)];
        const slide = grid(6) - 3;
        return pick([
          areaOf(p.x1 + gap, p.z0 + slide, p.x1 + gap + w, p.z0 + slide + d), areaOf(p.x0 - gap - w, p.z0 + slide, p.x0 - gap, p.z0 + slide + d),
          areaOf(p.x0 + slide, p.z1 + gap, p.x0 + slide + w, p.z1 + gap + d), areaOf(p.x0 + slide, p.z0 - gap - d, p.x0 + slide + w, p.z0 - gap),
        ]);
      };
      const spot = () => [p.x0 + grid(width(p)), p.z0 + grid(depth(p))] as const;
      const before = plan;
      const job = Math.floor(roll(13));
      if (job < 4) [plan] = addRoom(plan, beside(0.4));
      else if (job === 4) plan = addPart(plan, room.id, beside(0)) ?? plan;
      else if (job === 5) plan = resizePart(plan, room.id, part, { ...p, x1: p.x0 + Math.max(2, width(p) + grid(6) - 3) });
      else if (job === 6) plan = moveRoom(plan, room.id, grid(4) - 2, grid(4) - 2);
      else if (job === 7) plan = removeRoom(plan, room.id);
      else if (job === 8) {
        const door = doorAt(plan, ...spot(), 20);
        if (door) [plan] = addDoor(plan, door);
      } else if (job === 9 && plan.doors.length) plan = changeDoor(plan, pick(plan.doors).id, { middle: grid(20) - 10, width: 1 + grid(6) });
      else if (job === 10) {
        const [x, z] = spot();
        plan = addItem(plan, 'partitions', roll(2) < 1 ? areaOf(x - 0.2, z - 2, x + 0.2, z + 2) : areaOf(x - 2, z - 0.2, x + 2, z + 0.2))?.[0] ?? plan;
      } else if (job === 11) plan = turnStart(moveStart(plan, ...spot()), (Math.floor(roll(24)) * Math.PI) / 12);
      else if (room.partitions.length) plan = changeItem(plan, 'partitions', room.id, 0, { spare: roll(2) < 1 });
      // Someone who sees a serious mistake takes it back.
      if (problemsIn(plan).some((x) => x.serious)) plan = before;
    }
    if (problemsIn(plan).some((x) => x.serious)) continue;
    sound++;
    check(plan, `seed ${seed}`);
  }
  assert.ok(sound > 50, `${sound} sound plans`);
});
