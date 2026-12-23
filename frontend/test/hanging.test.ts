import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addItem, addRoom, areaOf, changeItem, changeRoom, moveRoom, removeItem, resizePart, singleRoom } from '../src/admin/plan/edit.ts';
import {
  findPlace, hangAt, letMuseum, nameOfWall, reorder, resizeOn, roomOf, sendTo, setFrame, settleOn, sizeOn, snapOn, spaceEvenly, takeDown, takeOver, wallsOfRoom, type Walls,
} from '../src/admin/walls/hanging.ts';
import { CARD, fitOn, hangExhibition, isOn, outer, uOf, type Artwork, type Hangable, type Rect } from '../src/museum/hang.ts';
import { doorsOn, HANG_HEIGHT, hangingRooms, layOut, titlePlace, type Plan } from '../src/museum/plan.ts';
import { lightFor } from '../src/museum/lighting/presets.ts';
import { pictureLights, trackHeights } from '../src/museum/lighting/spots.ts';
import { dice, housed, original, photos } from './plans.ts';

const ROOM = 'square';
const wallsIn = (plan: Plan, list: Hangable[], room = ROOM): Walls => wallsOfRoom(layOut(plan), room, hangExhibition(layOut(plan), list).artworks)!;
const find = (walls: Walls, id: string): Artwork => walls.artworks.find((a) => a.photo.id === id)!;
const where = (a: Artwork) => [a.roomId, a.axis, a.sign, ...[a.x, a.y, a.z, a.w].map((v) => Math.round(v * 200) / 200)].join(' ');
const meet = (a: Rect, b: Rect, by = 0) => Math.abs(a.u - b.u) < (a.w + b.w) / 2 - by && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - by;

/** Whatever places the plan asks for, the walls must make sense. */
function check(plan: Plan, list: Hangable[], about: string) {
  const layout = layOut(plan);
  const { artworks, unplaced, open } = hangExhibition(layout, list);
  assert.deepEqual([...artworks.map((a) => a.photo.id), ...unplaced.map((p) => p.id)].sort(), list.map((p) => p.id).sort(), `${about}: none is lost or doubled`);
  const title = titlePlace(layout);
  for (const id of new Set(artworks.map((a) => a.roomId))) {
    assert.ok(open.has(id), about);
    const { faces, room } = wallsOfRoom(layout, id, artworks)!;
    const here = artworks.filter((a) => a.roomId === id);
    for (const a of here) {
      const what = `${about}: ${a.photo.id} in ${id}`;
      const face = faces.find((f) => isOn(f, a));
      assert.ok(face, `${what} is on a wall`);
      const r = outer(a);
      assert.ok(r.u - r.w / 2 > face.u0 && r.u + r.w / 2 < face.u1 && r.y - r.h / 2 > 0.15 && r.y + r.h / 2 < face.height, `${what} is within it`);
      assert.ok(Math.abs(a.w / a.h - a.photo.width / a.photo.height) < 1e-6, `${what} keeps its proportions`);
      const doors = doorsOn(layout.doors, id, face).filter((d) => plan.rooms.find((x) => x.id === id)!.photos.some((p) => p.place) || d.rooms.every((x) => open.has(x)));
      assert.ok(doors.every((d) => d.to <= r.u - r.w / 2 || d.from >= r.u + r.w / 2), `${what} clears the doors`);
      if (title && room === layout.entrance && title.axis === a.axis && title.sign === a.sign && title.d === face.d) assert.ok(title.u1 <= r.u - r.w / 2 || title.u0 >= r.u + r.w / 2, `${what} clears the title`);
      const others = here.filter((b) => b !== a && isOn(face, b)).map(outer);
      assert.ok(others.every((o) => !meet(r, o)), `${what} clears its neighbours`);
      if (a.card) {
        const card = { u: r.u + (face.reverse ? -1 : 1) * (a.card[0] + CARD.width / 2), y: r.y + a.card[1] - CARD.height / 2, w: CARD.width, h: CARD.height };
        assert.ok(![r, ...others].some((o) => meet(card, o, 1e-9)) && card.u - 0.1 > face.u0 && card.u + 0.1 < face.u1 && card.y > 0, `${what} has a card one can read`);
      }
    }
  }
  return { artworks, unplaced };
}

test('a photograph hangs exactly where it was put, and stays there', () => {
  const list = photos(6);
  let plan = housed(original(), ROOM, list);
  const walls = wallsIn(plan, list);
  const face = walls.faces[0]!;
  const place = settleOn(walls, face, list[2]!, { u: (face.u0 + face.u1) / 2, y: 1.8, w: 0.7 })!;
  assert.equal(place.w, 0.7);
  plan = setFrame(hangAt(plan, walls, list[2]!.id, place), ROOM, list[2]!.id, 'mat');
  const { artworks } = check(plan, list, 'one moved');
  const art = artworks.find((a) => a.photo.id === list[2]!.id)!;
  assert.ok(Math.abs(uOf(art) - place.u) < 2e-3 && Math.abs(art.y - place.y) < 2e-3 && art.w === 0.7 && art.frame === 'mat');
  // The museum may add to other rooms, but not to this one.
  assert.equal(check(plan, [...list, ...photos(40, 'more')], 'with more').artworks.filter((a) => a.roomId === ROOM).length, 6);
});

test('moving one picture leaves the others where they hang', () => {
  for (const n of [1, 3, 8, 15, 24]) {
    const list = photos(n);
    for (const room of ['square', 'avenue', 'after-dark', 'strangers']) {
      const plan = housed(original(), room, list);
      const before = wallsIn(plan, list, room);
      const after = wallsIn(takeOver(plan, before), list, room);
      const doors = before.layout.doors;
      for (const a of before.artworks) {
        const r = outer(a);
        // Those over the door of a closed room make way for it.
        const over = before.faces.some((f) => isOn(f, a) && doorsOn(doors, room, f).some((d) => d.from - 0.11 < r.u + r.w / 2 && d.to + 0.11 > r.u - r.w / 2));
        if (!over) assert.equal(where(find(after, a.photo.id)), where(a), `${n} in ${room}`);
      }
      check(takeOver(plan, before), list, `${n} taken over in ${room}`);
    }
  }
});

test('what is taken down goes elsewhere, and does not come back by itself', () => {
  const list = photos(9);
  const plan = original();
  const { artworks } = hangExhibition(layOut(plan), list);
  const first = artworks[0]!;
  const next = takeDown(plan, wallsIn(plan, list, first.roomId), first.photo.id);
  const after = check(next, list, 'taken down');
  assert.notEqual(after.artworks.find((a) => a.photo.id === first.photo.id)?.roomId, first.roomId);
  assert.equal(after.artworks.filter((a) => a.roomId === first.roomId).length, artworks.filter((a) => a.roomId === first.roomId).length - 1);
  // Left to the museum again, the room keeps what it has.
  assert.equal(check(letMuseum(next, first.roomId), list, 'left to the museum').artworks.filter((a) => a.roomId === first.roomId).length, after.artworks.filter((a) => a.roomId === first.roomId).length);
});

test('a photograph is in one room at a time', () => {
  const list = photos(5);
  let plan = housed(original(), ROOM, list);
  const ids = (p: Plan, room: string) => p.rooms.find((r) => r.id === room)!.photos.map((h) => h.id);
  plan = sendTo(plan, [list[1]!.id, list[3]!.id], 'avenue');
  assert.deepEqual(ids(plan, ROOM), [0, 2, 4].map((i) => list[i]!.id));
  plan = sendTo(plan, [list[0]!.id], 'avenue', list[3]!.id);
  assert.deepEqual(ids(plan, 'avenue'), [1, 0, 3].map((i) => list[i]!.id));
  // Straight from one room's walls to another's.
  const walls = wallsIn(plan, list, 'strangers');
  const place = findPlace(walls, list[0]!)!;
  assert.ok(place);
  plan = hangAt(plan, walls, list[0]!.id, place);
  assert.equal(roomOf(plan, list[0]!.id)!.id, 'strangers');
  assert.equal(plan.rooms.flatMap((r) => r.photos).length, 5);
  check(plan, list, 'shared out');
  assert.equal(roomOf(sendTo(plan, [list[0]!.id], null), list[0]!.id), undefined);
});

test('pictures make space for each other: beside, above, smaller, or not at all', () => {
  const list = photos(3);
  let plan = housed(original(), ROOM, list);
  let walls = wallsIn(plan, list);
  const face = walls.faces.find((f) => f.partition === null && !f.blocked.length)!;
  const middle = (face.u0 + face.u1) / 2;
  plan = hangAt(plan, walls, list[0]!.id, settleOn(walls, face, list[0]!, { u: middle, y: HANG_HEIGHT, w: 1 })!);
  walls = wallsIn(plan, list);
  const beside = settleOn(walls, face, list[1]!, { u: middle + 0.3, y: HANG_HEIGHT, w: 0.8 })!;
  assert.ok(beside.u - middle >= 0.9 && beside.u - middle < 1.1 && beside.y === HANG_HEIGHT);
  const above = settleOn(walls, face, list[1]!, { u: middle, y: 2.6, w: 0.5 })!;
  assert.ok(Math.abs(above.u - middle) < 1e-9 && above.y > 2.2, JSON.stringify(above));
  const huge = settleOn(walls, face, list[1]!, { u: middle, y: HANG_HEIGHT, w: 30 })!;
  assert.ok(huge.w > 1 && !settleOn(walls, face, list[1]!, { ...huge, w: huge.w + 0.02 })!.w.toFixed(2).startsWith((huge.w + 0.02).toFixed(2)), 'as large as there is space, to the centimetre');

  // Pulling at a corner stops at the neighbour, and grows to where there is space instead.
  plan = hangAt(plan, walls, list[1]!.id, beside);
  walls = wallsIn(plan, list);
  const art = find(walls, list[1]!.id);
  const larger = resizeOn(walls, face, list[1]!, { u: uOf(art), y: art.y, w: art.w }, 2)!;
  assert.ok(larger.w === 2 && Math.abs(larger.u - larger.w / 2 - (uOf(art) - art.w / 2)) < 5e-3, `${larger.u}`);
  assert.ok(resizeOn(walls, face, list[1]!, { u: uOf(art), y: art.y, w: art.w }, 0.3)!.w === 0.3);
  check(plan, list, 'side by side');
});

test('a picture can be as large as its wall', () => {
  const list = photos(3);
  for (const height of [2.8, 4, 5.6, 7.1]) {
    let plan = changeRoom(housed(original(), ROOM, [list[0]!]), ROOM, { height });
    let walls = wallsIn(plan, [list[0]!]);
    const face = walls.faces.find((f) => f.partition === null && !f.blocked.length)!;
    plan = hangAt(plan, walls, list[0]!.id, settleOn(walls, face, list[0]!, { u: (face.u0 + face.u1) / 2, y: HANG_HEIGHT, w: 1 })!);
    walls = wallsIn(plan, [list[0]!]);
    const now = { u: (face.u0 + face.u1) / 2, y: HANG_HEIGHT, w: 1 };
    const ratio = list[0]!.width / list[0]!.height;
    for (const make of [resizeOn, sizeOn]) {
      const place = make(walls, face, list[0]!, now, 60)!;
      // Up to the floor and the ceiling, or to both corners.
      assert.ok(place.w / ratio > height - 0.55 || place.w > face.u1 - face.u0 - 0.3, `${height}: ${place.w}`);
      const after = check(hangAt(plan, walls, list[0]!.id, place), [list[0]!], `${height} high`).artworks[0]!;
      assert.ok(Math.abs(after.w - place.w) < 1e-9 && after.card, 'it hangs like that, with a card');
      assert.ok(after.y + after.card[1] < 1.7, 'which can be read');
    }
  }
});

/** The largest size is found to the half centimetre. */
const HALF = 6e-3;

test('a corner pulls away from the one across, and never over a neighbour', () => {
  for (let seed = Number(process.env.FROM ?? 1); seed <= Number(process.env.SEEDS ?? 40); seed++) {
    const roll = dice(seed * 911);
    const list = photos(7);
    let plan = original();
    let walls = wallsIn(plan, []);
    const face = walls.faces[Math.floor(roll(walls.faces.length))]!;
    for (const [i, photo] of list.entries()) {
      const place = settleOn(walls, face, photo, { u: face.u0 + roll(face.u1 - face.u0), y: 0.5 + roll(3), w: 0.4 + roll(1.2) });
      if (place) plan = hangAt(plan, walls, photo.id, place);
      walls = wallsIn(plan, list.slice(0, i + 1));
    }
    for (const art of walls.artworks) {
      const others = walls.artworks.filter((a) => a !== art && isOn(face, a)).map(outer);
      const at = { u: uOf(art), y: art.y, w: art.w };
      const towards = { u: roll(2) < 1 ? 1 : -1, y: roll(2) < 1 ? 1 : -1 };
      const what = `seed ${seed}, ${art.photo.id}`;
      const ratio = art.photo.width / art.photo.height;
      let before = 0;
      for (const w of [0.25, art.w * 0.7, art.w, art.w * 1.3, art.w * 2, 12]) {
        const place = resizeOn(walls, face, art.photo, at, w, towards)!;
        assert.ok(place && place.w <= w + 1e-9 && place.w >= before - HALF, `${what}: ${w} gives ${place?.w}`);
        before = place.w;
        const [du, dy] = [place.u - at.u, place.y - at.y];
        const by = Math.abs(place.w - at.w) / 2;
        assert.ok(Math.abs(du) <= by + 3e-3 && Math.abs(dy) <= by / ratio + 3e-3, `${what}: it stays where it is`);
        const r = { u: place.u, y: place.y, w: place.w + 2 * art.border, h: place.w / ratio + 2 * art.border };
        assert.ok(others.every((o) => !meet(r, o)), `${what}: clear of the others`);
        if (w < art.w) assert.ok(Math.abs(du - towards.u * (w - at.w) / 2) < 3e-3 && Math.abs(dy - (towards.y * (w - at.w)) / 2 / ratio) < 3e-3, `${what}: the corner across stays`);
        if (place.w < w - 0.02) assert.ok(!resizeOn(walls, face, art.photo, at, place.w + 0.011, towards) || resizeOn(walls, face, art.photo, at, place.w + 0.011, towards)!.w < place.w + 0.011, `${what}: no larger one fits`);
      }
      // Anywhere on the wall there is space for at least as much.
      assert.ok(sizeOn(walls, face, art.photo, at, 12)!.w >= before - HALF, what);
      assert.ok(fitOn(walls.room, face, art.photo, art.frame, at, others), what);
    }
  }
});

test('a picture that fills a gap stays in it once places are stored', () => {
  for (const { id } of hangingRooms(layOut(original()))) {
    for (let n = 4; n <= 24; n += 2) {
      const list = photos(n);
      const plan = housed(original(), id, list);
      const wallsNow = (p: Plan) => wallsOfRoom(layOut(p), id, hangExhibition(layOut(p), list).artworks)!;
      // The museum hung these, so the first change stores the places of all of them at once.
      const walls = wallsNow(plan);
      for (const art of walls.artworks) {
        const face = walls.faces.find((f) => isOn(f, art))!;
        const place = settleOn(walls, face, art.photo, { u: uOf(art), y: art.y, w: 12 })!;
        const after = wallsNow(hangAt(plan, walls, art.photo.id, place)).artworks.find((a) => a.photo.id === art.photo.id)!;
        assert.ok(Math.hypot(uOf(after) - place.u, after.y - place.y, after.w - place.w) < 2e-3, `${id}, ${n} photographs, ${art.photo.id}: ${uOf(after)} instead of ${place.u}`);
      }
    }
  }
});

test('lamps make way for a tall picture, and only on its wall', () => {
  const [tall, small, far] = photos(3);
  const all = [tall!, small!, far!];
  let plan = changeRoom(housed(original(), ROOM, all), ROOM, { height: 7.1 });
  let walls = wallsIn(plan, all);
  const [face, other] = walls.faces.filter((f) => f.partition === null && !f.blocked.length);
  const put = (photo: Hangable, on: typeof face, wish: { u: number; y: number; w: number }) => {
    plan = hangAt(plan, walls, photo.id, settleOn(walls, on!, photo, wish)!);
    walls = wallsIn(plan, all);
  };
  put(small!, face, { u: face!.u0 + 1, y: HANG_HEIGHT, w: 0.8 });
  put(far!, other, { u: (other!.u0 + other!.u1) / 2, y: HANG_HEIGHT, w: 0.8 });
  put(tall!, face, { u: (face!.u0 + face!.u1) / 2 + 1, y: 3.4, w: 8.5 });
  const { artworks } = hangExhibition(layOut(plan), all);
  const track = trackHeights(layOut(plan), artworks);
  const [a, b, c] = all.map((p) => artworks.find((x) => x.photo.id === p.id)!);
  assert.ok(a!.h > 5 && track(a!) > a!.y + a!.h / 2 && track(a!) <= 7.1 - 0.139);
  assert.equal(track(b!), track(a!), 'one track along the wall');
  assert.equal(track(c!), 4.15);
  const lamps = pictureLights(layOut(plan), artworks, lightFor);
  assert.equal(lamps.length, 2 + Math.ceil(a!.w / 3.6));
  assert.ok(lamps.every((l) => [...l.position, ...l.direction, l.power, l.cosInner, l.cosOuter].every(Number.isFinite) && l.cosInner > l.cosOuter && l.cosOuter > 0));
});

test('pictures settle on the centre line and halfway between their neighbours', () => {
  const list = photos(4);
  let plan = housed(original(), ROOM, []);
  let walls = wallsIn(plan, []);
  const face = walls.faces.find((f) => f.partition === null && !f.blocked.length)!;
  const at = face.u0 + 1.5;
  for (const [i, u] of [at, at + 4].entries()) {
    plan = hangAt(plan, walls, list[i]!.id, settleOn(walls, face, list[i]!, { u, y: HANG_HEIGHT, w: 1 })!);
    walls = wallsIn(plan, list.slice(0, i + 1));
  }
  const snapped = snapOn(walls, face, list[2]!, { u: at + 2.06, y: 1.5, w: 1 }, 0.1);
  assert.equal(snapped.y, HANG_HEIGHT);
  assert.ok(Math.abs(snapped.u - (at + 2)) < 0.02 && snapped.guides.u !== null);
  // As far from the second as that is from the first.
  const third = snapOn(walls, face, list[2]!, { u: at + 8.05, y: 1.55, w: 1 }, 0.1);
  assert.ok(Math.abs(third.u - (at + 8)) < 0.02);
  const free = snapOn(walls, face, list[2]!, { u: at + 2.6, y: 2.4, w: 0.3 }, 0.05);
  assert.deepEqual([free.u, free.y, free.guides], [at + 2.6, 2.4, { u: null, y: null }]);

  plan = hangAt(plan, walls, list[2]!.id, settleOn(walls, face, list[2]!, { u: at + 5.4, y: 1.7, w: 0.6 })!);
  walls = wallsIn(plan, list.slice(0, 3));
  walls = wallsIn(spaceEvenly(plan, walls, face), list.slice(0, 3));
  const row = walls.artworks.filter((a) => isOn(face, a)).map(outer).sort((a, b) => a.u - b.u);
  const gaps = row.slice(1).map((r, i) => r.u - r.w / 2 - row[i]!.u - row[i]!.w / 2);
  assert.ok(row.length === 3 && Math.abs(gaps[0]! - gaps[1]!) < 4e-3, gaps.join());
  assert.ok(Math.abs(find(walls, list[2]!.id).y - 1.7) < 2e-3, 'heights stay as they were');
});

test('another order hands the places on', () => {
  const list = photos(5);
  let plan = housed(original(), ROOM, list);
  plan = takeOver(plan, wallsIn(plan, list));
  const slots = wallsIn(plan, list).artworks;
  const ids = plan.rooms.find((r) => r.id === ROOM)!.photos.map((p) => p.id);
  const turned = [...ids.slice(1), ids[0]!];
  const after = wallsIn(reorder(plan, ROOM, turned, new Map(list.map((p) => [p.id, p]))), list).artworks;
  assert.deepEqual(after.map((a) => a.photo.id), turned);
  after.forEach((a, i) => {
    assert.ok(Math.abs(uOf(a) - uOf(slots[i]!)) < 0.05 && a.axis === slots[i]!.axis && Math.abs(a.w * a.h - slots[i]!.w * slots[i]!.h) < 0.02);
  });
});

test('pictures go along when a room or a free-standing wall is moved, resized or turned', () => {
  const list = photos(4);
  let [plan, id] = addRoom(singleRoom(), areaOf(6.4, -6, 20, 6));
  plan = addItem(plan, 'partitions', areaOf(13, -2, 13.4, 2))![0];
  plan = housed(plan, id, list);
  let walls = wallsIn(plan, list, id);
  const side = walls.faces.find((f) => f.partition === 0 && f.sign === 1)!;
  const north = walls.faces.find((f) => f.partition === null && f.axis === 2 && f.sign === 1)!;
  plan = hangAt(plan, walls, list[0]!.id, settleOn(walls, side, list[0]!, { u: 0.5, y: 1.55, w: 0.8 })!);
  walls = wallsIn(plan, list, id);
  plan = hangAt(plan, walls, list[1]!.id, settleOn(walls, north, list[1]!, { u: 10, y: 1.7, w: 0.6 })!);
  const placeOf = (p: Plan, i: number) => p.rooms.find((r) => r.id === id)!.photos.find((h) => h.id === list[i]!.id)!.place;
  assert.deepEqual([placeOf(plan, 0)!.d, placeOf(plan, 0)!.u, placeOf(plan, 1)!.d, placeOf(plan, 1)!.u], [13.4, 0.5, -6, 10]);

  const moved = moveRoom(plan, id, 1, 0.4);
  assert.deepEqual([placeOf(moved, 0)!.d, placeOf(moved, 0)!.u, placeOf(moved, 1)!.d, placeOf(moved, 1)!.u], [14.4, 0.9, -5.6, 11]);
  const larger = resizePart(plan, id, 0, areaOf(6.4, -9, 20, 6));
  assert.deepEqual([placeOf(larger, 0)!.d, placeOf(larger, 1)!.d, placeOf(larger, 1)!.u], [13.4, -9, 10], 'the wall it hangs on moves outwards');
  const shifted = changeItem(plan, 'partitions', id, 0, areaOf(15, -1, 15.4, 3));
  assert.deepEqual([placeOf(shifted, 0)!.d, placeOf(shifted, 0)!.u], [15.4, 1.5]);
  const longer = changeItem(plan, 'partitions', id, 0, { z1: 4 });
  assert.equal(placeOf(longer, 0)!.u, 0.5);
  const turned = changeItem(plan, 'partitions', id, 0, areaOf(11.2, -0.2, 15.2, 0.2));
  assert.deepEqual([placeOf(turned, 0)!.axis, placeOf(turned, 0)!.d, placeOf(turned, 0)!.u], [2, 0.2, 13.7]);
  assert.equal(placeOf(removeItem(plan, 'partitions', id, 0), 0), null);
  for (const [name, p] of Object.entries({ plan, moved, larger, shifted, longer, turned, removed: removeItem(plan, 'partitions', id, 0), low: changeRoom(plan, id, { height: 2.8 }) })) check(p, list, name);
});

test('a room that opens later does not push hand-hung pictures aside', () => {
  const list = photos(20);
  let plan = original();
  const layout = layOut(plan);
  const walls = wallsIn(plan, [], 'avenue');
  for (const [i, face] of walls.faces.entries()) {
    const now = wallsIn(plan, list.slice(0, i), 'avenue');
    const place = settleOn(now, face, list[i]!, { u: (face.u0 + face.u1) / 2, y: HANG_HEIGHT, w: 1 });
    if (place) plan = hangAt(plan, now, list[i]!.id, place);
  }
  const before = hangExhibition(layOut(plan), list).artworks.filter((a) => a.roomId === 'avenue').map(where);
  const more = photos(layout.rooms.length, 'more');
  let all = plan;
  layout.rooms.forEach((r, i) => { if (r.id !== 'avenue') all = housed(all, r.id, [more[i]!]); });
  assert.deepEqual(hangExhibition(layOut(all), [...list, ...more]).artworks.filter((a) => a.roomId === 'avenue').map(where), before);
});

test('no photograph is ever lost, however full the rooms are', () => {
  const own = photos(4);
  const one = housed(singleRoom(), singleRoom().rooms[0]!.id, []);
  const id = one.rooms[0]!.id;
  for (const n of [0, 1, 3, 9, 40]) check(housed(one, id, own), [...own, ...photos(n, 'more')], `one room and ${n} more`);
  const closed = { ...one, rooms: one.rooms.map((r) => ({ ...r, automatic: false })) };
  assert.equal(check(closed, photos(3), 'a room that takes none').unplaced.length, 3);
});

test('whatever is asked for by hand, the walls hold together', () => {
  for (let seed = Number(process.env.FROM ?? 1); seed <= Number(process.env.SEEDS ?? 60); seed++) {
    const roll = dice(seed * 6151);
    const pick = <T,>(all: T[]): T => all[Math.floor(roll(all.length))]!;
    const list = photos(4 + Math.floor(roll(26)));
    let plan = original();
    for (let n = 0; n < 24; n++) {
      const about = `seed ${seed}, step ${n}`;
      const layout = layOut(plan);
      const { artworks } = hangExhibition(layout, list);
      const room = pick(hangingRooms(layout));
      const walls = wallsOfRoom(layout, room.id, artworks)!;
      const photo = pick(list);
      const face = pick(walls.faces);
      const wish = { u: face.u0 - 1 + roll(face.u1 - face.u0 + 2), y: roll(4), w: 0.1 + roll(roll(4) < 1 ? 12 : 3) };
      const job = Math.floor(roll(10));
      if (job < 5) {
        const snapped = roll(2) < 1 ? wish : snapOn(walls, face, photo, wish, 0.2);
        const place = settleOn(walls, face, photo, snapped);
        if (place) {
          plan = hangAt(plan, walls, photo.id, place);
          // What is shown while dragging is what comes of it.
          const now = hangExhibition(layOut(plan), list).artworks.find((a) => a.photo.id === photo.id);
          assert.ok(now, `${about}: it hangs`);
          const closed = walls.artworks.some((a) => { const r = outer(a); return walls.faces.some((f) => isOn(f, a) && doorsOn(layout.doors, room.id, f).some((d) => d.from - 0.11 < r.u + r.w / 2 && d.to + 0.11 > r.u - r.w / 2)); });
          if (!closed) assert.ok(Math.hypot(uOf(now) - place.u, now.y - place.y) < 0.01, `${about}: ${uOf(now)} ${now.y} ${JSON.stringify(place)}`);
        }
      } else if (job === 5) plan = takeDown(plan, walls, photo.id);
      else if (job === 6) plan = sendTo(plan, [photo.id, pick(list).id].filter((x, i, all) => all.indexOf(x) === i), room.id);
      else if (job === 7) plan = spaceEvenly(plan, walls, face);
      else if (job === 8 && room.partitions.length) plan = changeItem(plan, 'partitions', room.id, 0, { x0: room.partitions[0]!.x0 + 0.4, x1: room.partitions[0]!.x1 + 0.4 });
      else plan = pick([(p: Plan) => changeRoom(p, room.id, { height: 2.8 + roll(4), frame: pick(['mat', 'black', 'float'] as const) }), (p: Plan) => letMuseum(p, room.id), (p: Plan) => resizePart(p, room.id, 0, { ...room.parts[0]!, x1: room.parts[0]!.x1 - 0.6 })])(plan);
      const ids = plan.rooms.flatMap((r) => r.photos.map((p) => p.id));
      assert.equal(new Set(ids).size, ids.length, `${about}: one room each`);
      check(plan, list, about);
    }
  }
});

test('every wall has a name of its own', () => {
  for (const { id, layout } of layOut(original()).rooms.map((r) => ({ id: r.id, layout: layOut(original()) }))) {
    const { faces } = wallsOfRoom(layout, id, [])!;
    assert.equal(new Set(faces.map((f) => nameOfWall(faces, f))).size, faces.length, id);
  }
});
