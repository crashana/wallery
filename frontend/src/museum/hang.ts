import { clearance, facesOf, hangingSpans, openRooms, type Face } from './building.ts';
import { highestTrack, trackHeight } from './lighting/spots.ts';
import { HANG_HEIGHT, hangingRooms, openings, runs, titlePlace, type Door, type FloorPlan, type FrameStyle, type Place, type Room } from './plan.ts';
import type { Wall } from './shape.ts';

/** The least a photograph needs to be placed; both the scene and the admin panel pass richer objects. */
export interface Hangable {
  id: string;
  width: number;
  height: number;
}

export interface Artwork<P extends Hangable = Hangable> {
  photo: P;
  roomId: string;
  axis: 0 | 2;
  sign: 1 | -1;
  /** Centre of the image, on the wall plane. */
  x: number;
  y: number;
  z: number;
  /** Image size in metres, without mount or frame. */
  w: number;
  h: number;
  frame: FrameStyle;
  /** Mount plus frame, per side. */
  border: number;
  /** Free floor in front of it. */
  clear: number;
  /** Top left corner of its card, seen from its centre. Null when there is no space for one. */
  card: [x: number, y: number] | null;
}

export interface Hang<P extends Hangable = Hangable> {
  open: Set<string>;
  /** Rooms whose spare walls carry nothing, and are therefore taken down. */
  bare: Set<string>;
  artworks: Artwork<P>[];
  /** Photos for which no wall was left. */
  unplaced: P[];
}

/** A frame on a wall: its centre, and its outer size. */
export interface Rect {
  u: number;
  y: number;
  w: number;
  h: number;
}

export const MAT = 0.085;
export const FRAME = 0.018;
/** The museum prints nothing wider by itself. */
export const WIDEST = 3.2;
export const CARD = { width: 0.2, height: 0.1 };
const GAP = 1.05;
const LARGEST = 1.2;
const SMALLEST = 0.55;
/** Rooms are opened once the ones before them are this full. */
const COMFORT = 0.5;

/** What is hung by hand keeps at least this far from corners, doors and the top of a wall, from other frames, and from the floor. */
const EDGE = 0.1;
const APART = 0.05;
const KNEE = 0.2;
/** Narrowest print. */
export const MIN_PRINT = 0.2;
/** Places are stored to the millimetre, so frames may be this much closer than they should. */
export const ROUNDING = 1.5e-3;
/** A place that was good before it was rounded has to be good afterwards. */
const STORED = 2 * ROUNDING;

export const borderOf = (style: FrameStyle): number => (style === 'mat' ? MAT + FRAME : style === 'black' ? FRAME : 0);

/** Where a picture is along its wall. */
export const uOf = (a: Pick<Artwork, 'axis' | 'x' | 'z'>): number => (a.axis === 0 ? a.z : a.x);

export const outer = (a: Artwork): Rect => ({ u: uOf(a), y: a.y, w: a.w + 2 * a.border, h: a.h + 2 * a.border });

/** The middle of a picture or, when it is wider than usual, the part of it nearest to someone. */
export function nearestPart({ axis, x, z, w }: Artwork, viewer: { x: number; z: number }): { x: number; z: number } {
  const spare = Math.max(0, w - WIDEST) / 2;
  const towards = (from: number, to: number) => from + Math.min(spare, Math.max(-spare, to - from));
  return axis === 0 ? { x, z: towards(z, viewer.z) } : { x: towards(x, viewer.x), z };
}

export const isOn = (wall: Wall, a: Artwork): boolean =>
  a.axis === wall.axis && a.sign === wall.sign && (a.axis === 0 ? a.x : a.z) === wall.d && uOf(a) >= wall.u0 && uOf(a) <= wall.u1;

/** Whether photographs can be sent to this room. */
export const isKnownRoom = (plan: FloorPlan, id: string | null): id is string => hangingRooms(plan).some((r) => r.id === id);

/** How high frames reach on a wall of this height: they stay below the lamps, which can only make way for the ones hung by hand. */
const topOf = (room: Room, wallHeight: number, byHand = false): number => Math.min(wallHeight, byHand ? highestTrack(room) : trackHeight(room)) - EDGE;

// --- By hand -----------------------------------------------------------------

const clashes = (a: Rect, b: Rect, tolerance: number): boolean =>
  Math.abs(a.u - b.u) < (a.w + b.w) / 2 + APART - tolerance && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + APART - tolerance;

/** Bounds for the centre of a picture. */
interface Within {
  u: readonly [number, number];
  y: readonly [number, number];
}

const ANYWHERE: Within = { u: [-Infinity, Infinity], y: [-Infinity, Infinity] };

/** The spot nearest to `wish` where this frame is clear of everything else on the wall. */
function settle(face: Face, top: number, wish: Rect, others: Rect[], within: Within, tolerance: number): Pick<Rect, 'u' | 'y'> | null {
  const { w, h } = wish;
  const [low, high] = [Math.max(KNEE + h / 2, within.y[0]), Math.min(top - h / 2, within.y[1])];
  if (high < low) return null;
  const free = runs(face, face.blocked)
    .map(([a, b]) => [Math.max(a + EDGE + w / 2, within.u[0]), Math.min(b - EDGE - w / 2, within.u[1])] as const)
    .filter(([a, b]) => b >= a);
  // The nearest spot always lines up with the wish, with an end of the wall or with the edge of another frame.
  const us = [wish.u, ...free.flat(), ...others.flatMap((o) => [-1, 1].map((s) => o.u + s * ((o.w + w) / 2 + APART)))]
    .filter((u) => free.some(([a, b]) => u >= a - tolerance && u <= b + tolerance));
  const ys = [Math.min(high, Math.max(low, wish.y)), low, high, ...others.flatMap((o) => [-1, 1].map((s) => o.y + s * ((o.h + h) / 2 + APART)))]
    .filter((y) => y >= low && y <= high);
  let best: Pick<Rect, 'u' | 'y'> | null = null;
  let nearest = Infinity;
  for (const u of us) {
    for (const y of ys) {
      // Rather along the wall than up or down.
      const away = Math.hypot(u - wish.u, 2 * (y - wish.y));
      if (away >= nearest || others.some((o) => clashes({ u, y, w, h }, o, tolerance))) continue;
      best = { u, y };
      nearest = away;
    }
  }
  return best;
}

type Wish = Pick<Place, 'u' | 'y' | 'w'>;

/** Hangs a photograph in exactly this size, as near to where it is wanted as the wall allows. */
export function fitOn(room: Room, face: Face, photo: Hangable, frame: FrameStyle, { u, y, w }: Wish, others: Rect[], within = ANYWHERE, tolerance = ROUNDING): Place | null {
  const border = borderOf(frame);
  const at = settle(face, topOf(room, face.height, true), { u, y, w: w + 2 * border, h: (w * photo.height) / photo.width + 2 * border }, others, within, tolerance);
  return at && { axis: face.axis, sign: face.sign, d: face.d, ...at, w };
}

/** The largest size between two for which `fits` finds a place. The smaller one is known to fit. */
export function largest(from: number, to: number, fits: (w: number) => Place | null): Place | null {
  let [low, high] = [from, to];
  for (let i = 0; i < 13; i++) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  // Half centimetres survive being stored.
  return fits(Math.max(from, Math.floor(low * 200) / 200));
}

/** Hangs a photograph as near to where it is wanted as the wall allows, and smaller if it must be. Null when the wall is full. */
export function placeOn(room: Room, face: Face, photo: Hangable, frame: FrameStyle, wish: Wish, others: Rect[], tolerance = ROUNDING): Place | null {
  const fits = (w: number) => fitOn(room, face, photo, frame, { ...wish, w }, others, ANYWHERE, tolerance);
  const longest = Math.min(wish.w, face.u1 - face.u0);
  return fits(wish.w) ?? (longest > MIN_PRINT && fits(MIN_PRINT) ? largest(MIN_PRINT, longest, fits) : null);
}

/** The wall a place is on, or the nearest one that faces the same way if that wall has moved. */
export function nearestWall<W extends Wall>(walls: W[], place: Place): W | undefined {
  const away = (w: Wall) => Math.abs(w.d - place.d) + Math.max(0, w.u0 - place.u, place.u - w.u1);
  return walls.filter((w) => w.axis === place.axis && w.sign === place.sign).sort((a, b) => away(a) - away(b))[0];
}

/** Where frames of these widths begin when they share a stretch of wall. */
export function spread(length: number, widths: number[]): number[] {
  const total = widths.reduce((sum, w) => sum + w, 0);
  // Loose hangs breathe towards the corners; tight ones use the whole run.
  const space = Math.min((length - total) / Math.max(1, widths.length - 1), (length - total) / (widths.length + 0.4), 3.2);
  let cursor = (length - total - space * (widths.length - 1)) / 2;
  return widths.map((w) => {
    const start = cursor;
    cursor += w + space;
    return start;
  });
}

// --- By the museum -----------------------------------------------------------

/** What the walls of a room allow: free floor in front of the narrowest, and the tallest frame. */
interface Limits {
  clear: number;
  tall: number;
}

function printSize(room: Room, photo: Hangable, frame: FrameStyle, scale: number, { clear, tall }: Limits): { w: number; h: number } {
  // Equal area, not equal width: portraits and panoramas carry the same weight on the wall.
  const ratio = Math.min(4, Math.max(0.25, photo.width / photo.height));
  const target = room.printArea * scale * scale;
  let w = Math.sqrt(target * ratio);
  let h = w / ratio;
  // In a narrow room nobody can stand back far enough for a large print.
  const limit = Math.min(1, Math.min(1.9, clear * 0.6, tall - 2 * borderOf(frame)) / h, Math.min(WIDEST, clear) / w);
  w *= limit;
  h *= limit;
  // The clamp above only shapes the frame; the photo's own proportions are restored exactly.
  const exact = photo.width / photo.height;
  return exact > w / h ? { w, h: w / exact } : { w: h * exact, h };
}

/** Fills spans in walking order without exceeding `fill` of any; null when they do not all fit. */
function distribute(widths: number[], lengths: number[], fill: number): number[] | null {
  const counts = lengths.map(() => 0);
  let span = 0;
  let used = 0;
  for (const width of widths) {
    while (span < lengths.length && used + width > lengths[span]! * fill) {
      span++;
      used = 0;
    }
    if (span === lengths.length) return null;
    counts[span]!++;
    used += width;
  }
  return counts;
}

/** Evens out the hang by searching for the lowest fill ratio that still takes everything. */
function balance(widths: number[], lengths: number[]): number[] | null {
  if (!distribute(widths, lengths, 1)) return null;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 18; i++) {
    const middle = (low + high) / 2;
    if (distribute(widths, lengths, middle)) high = middle;
    else low = middle;
  }
  return distribute(widths, lengths, high);
}

const limitsOf = (room: Room, spans: { face: Face; clear: number }[]): Limits => ({
  clear: Math.min(...spans.map((s) => s.clear)),
  tall: 2 * (Math.min(...spans.map((s) => topOf(room, s.face.height))) - HANG_HEIGHT),
});

/** Beside the picture on the viewer's right, or else wherever there is space for it. */
function cardFor(a: Artwork, face: Face, others: Rect[]): Artwork['card'] {
  const { u, y, w, h } = outer(a);
  // At a height to read it, also beside a picture that reaches far above the visitor.
  const side = Math.max(CARD.height - h / 2, Math.min(-0.38, HANG_HEIGHT - 0.38 - y));
  const spots: [number, number][] = [[w / 2 + 0.07, side], [-w / 2 - 0.07 - CARD.width, side], [w / 2 - CARD.width, -h / 2 - 0.06], [-w / 2, -h / 2 - 0.06]];
  const walls = runs(face, face.blocked);
  return spots.find(([left, top]) => {
    const middle = u + (face.reverse ? -1 : 1) * (left + CARD.width / 2);
    const card = { u: middle, y: y + top - CARD.height / 2, w: CARD.width, h: CARD.height };
    return walls.some(([from, to]) => middle - CARD.width / 2 > from && middle + CARD.width / 2 < to)
      && others.every((o) => Math.abs(o.u - card.u) >= (o.w + card.w) / 2 || Math.abs(o.y - card.y) >= (o.h + card.h) / 2);
  }) ?? null;
}

interface Result<P extends Hangable> {
  artworks: Artwork<P>[];
  left: P[];
  /** 1: prints are as large as the room was designed for. */
  scale: number;
}

/** First what has been given a place, then the rest on the wall that remains. */
function hangRoom<P extends Hangable>(room: Room, doors: Door[], plan: FloorPlan, photos: P[]): Result<P> {
  const faces = facesOf(room, doors, titleIn(plan, room));
  const items = new Map(room.photos.map((p) => [p.id, p]));
  const frameOf = (photo: P) => items.get(photo.id)?.frame ?? room.frame;
  const hung: { art: Artwork<P>; face: Face }[] = [];
  const framesOn = (face: Face) => hung.filter((h) => h.face === face).map((h) => outer(h.art));
  const hang = (photo: P, face: Face, u: number, y: number, w: number, h: number) => {
    const frame = frameOf(photo);
    const { axis, sign, d } = face;
    hung.push({
      face,
      art: {
        photo, roomId: room.id, axis, sign, x: axis === 0 ? d : u, y, z: axis === 0 ? u : d, w, h, frame,
        border: borderOf(frame), clear: clearance(face.across, u - w / 2, u + w / 2), card: null,
      },
    });
  };

  /** Returns the ones that did not get a place. */
  const byHand = (list: P[], exactly: boolean) => list.filter((photo) => {
    const wish = items.get(photo.id)?.place;
    const face = wish && nearestWall(faces, wish);
    const place = face && placeOn(room, face, photo, frameOf(photo), wish, framesOn(face), exactly ? STORED : ROUNDING);
    if (!place || (exactly && Math.hypot(place.u - wish.u, place.y - wish.y, place.w - wish.w) > STORED)) return true;
    hang(photo, face, place.u, place.y, place.w, (place.w * photo.height) / photo.width);
    return false;
  });
  // One that has to make way, for a new door perhaps, must not take the place of another.
  const loose = byHand(byHand(photos, true), false);

  let scale = 1;
  let left: P[] = [];
  if (loose.length) {
    const all = hangingSpans(faces, (face) => framesOn(face).map((r) => ({ from: r.u - r.w / 2, to: r.u + r.w / 2 })));
    const limits = limitsOf(room, all);
    const sizesAt = (list: P[], s: number) => list.map((p) => printSize(room, p, frameOf(p), s, limits));
    const footprints = (list: P[], s: number) => sizesAt(list, s).map(({ w }, i) => w + 2 * borderOf(frameOf(list[i]!)) + GAP * s);
    // Spare walls are only put up once the others are full at the designed scale, or if something was hung there by hand.
    const standing = all.filter((s) => !s.face.spare);
    const enough = !hung.some((h) => h.face.spare) && balance(footprints(loose, 1), standing.map((s) => s.u1 - s.u0 + GAP));
    const spans = enough ? standing : all;
    // With fewer pictures than walls, use the longest walls and leave the rest bare.
    const chosen = loose.length < spans.length ? [...spans].sort((a, b) => b.u1 - b.u0 - (a.u1 - a.u0)).slice(0, loose.length) : spans;
    const used = spans.filter((s) => chosen.includes(s));
    // The trailing gap of each span overhangs into its margin.
    const lengthsAt = (s: number) => used.map(({ u0, u1 }) => u1 - u0 + GAP * s);

    let counts: number[] | null = null;
    for (scale = LARGEST; scale >= SMALLEST - 1e-6; scale -= 0.05) {
      counts = balance(footprints(loose, scale), lengthsAt(scale));
      if (counts) break;
    }
    let fitting = loose;
    if (!counts) {
      scale = SMALLEST;
      while (fitting.length && !counts) {
        fitting = fitting.slice(0, -1);
        counts = balance(footprints(fitting, scale), lengthsAt(scale));
      }
    }
    left = loose.slice(fitting.length);

    let index = 0;
    for (const [i, { face, u0, u1 }] of used.entries()) {
      const group = fitting.slice(index, index + (counts?.[i] ?? 0));
      index += group.length;
      const sizes = sizesAt(group, scale);
      const widths = sizes.map(({ w }, j) => w + 2 * borderOf(frameOf(group[j]!)));
      spread(u1 - u0, widths).forEach((start, j) => {
        const middle = start + widths[j]! / 2;
        hang(group[j]!, face, face.reverse ? u1 - middle : u0 + middle, HANG_HEIGHT, sizes[j]!.w, sizes[j]!.h);
      });
    }
  }

  for (const { art, face } of hung) art.card = cardFor(art, face, hung.filter((h) => h.face === face && h.art !== art).map((h) => outer(h.art)));
  // As they are walked past: wall by wall, from left to right.
  const step = ({ art, face }: (typeof hung)[number]) => uOf(art) * (face.reverse ? -1 : 1);
  hung.sort((a, b) => faces.indexOf(a.face) - faces.indexOf(b.face) || step(a) - step(b) || b.art.y - a.art.y);
  return { artworks: hung.map((h) => h.art), left, scale };
}

const titleIn = (plan: FloorPlan, room: Room) => (room.id === plan.entrance.id ? titlePlace(plan) : null);

/** The walls of a room, with every door it has: also the ones that stay shut while the room behind is empty. */
export const wallsIn = (plan: FloorPlan, room: Room): Face[] => facesOf(room, plan.doors, titleIn(plan, room));

/** The size the museum would print this photograph for a room. */
export function usualWidth(plan: FloorPlan, room: Room, photo: Hangable): number {
  const spans = hangingSpans(wallsIn(plan, room));
  return printSize(room, photo, room.frame, 1, spans.length ? limitsOf(room, spans) : { clear: 3, tall: 2 }).w;
}

/** How many average photographs a room takes at its designed scale. */
export function comfortableCapacity(plan: FloorPlan, room: Room): number {
  const spans = hangingSpans(wallsIn(plan, room));
  const each = printSize(room, { id: '', width: 5, height: 4 }, room.frame, 1, limitsOf(room, spans)).w + 2 * borderOf(room.frame) + GAP;
  return spans.reduce((sum, s) => sum + Math.floor((s.u1 - s.u0 + GAP) / each), 0);
}

/** Shares photos that belong to no room among the fewest rooms that hold them comfortably. */
function placeAutomatically<P extends Hangable>(plan: FloorPlan, rooms: Room[], photos: P[], byRoom: Map<string, P[]>): void {
  const capacity = rooms.map((r) => comfortableCapacity(plan, r) * COMFORT - byRoom.get(r.id)!.length);
  const space = capacity.map((n) => Math.max(0, n));
  let count = 0;
  let total = 0;
  while (count < rooms.length && total < photos.length) total += space[count++]!;
  if (total <= 0) {
    // None has space to spare, so the emptiest takes them and passes on what it cannot hold.
    byRoom.get(rooms[capacity.indexOf(Math.max(...capacity))]!.id)!.push(...photos);
    return;
  }

  let taken = 0;
  let cumulative = 0;
  for (let i = 0; i < count; i++) {
    cumulative += space[i]!;
    const until = i === count - 1 ? photos.length : Math.round((cumulative / total) * photos.length);
    // Chosen photos keep their place in front; automatic ones follow.
    byRoom.get(rooms[i]!.id)!.push(...photos.slice(taken, until));
    taken = until;
  }
}

/** Assigns every photo a wall. Pure and deterministic: same input, same exhibition. */
export function hangExhibition<P extends Hangable>(plan: FloorPlan, photos: P[]): Hang<P> {
  const candidates = hangingRooms(plan);
  const automatic = new Map(photos.map((p) => [p.id, p]));
  const byRoom = new Map<string, P[]>();
  for (const room of candidates) {
    byRoom.set(room.id, room.photos.flatMap(({ id }) => {
      const photo = automatic.get(id);
      automatic.delete(id);
      return photo ?? [];
    }));
  }
  /** Rooms the museum may add to. The others hold what they were given, and nothing else. */
  const sharing = candidates.filter((r) => r.automatic);
  if (automatic.size && sharing.length) placeAutomatically(plan, sharing, [...automatic.values()], byRoom);

  // A room with nothing to show is walled off, so nobody walks into an empty one.
  const artworks: Artwork<P>[] = [];
  let homeless: P[] = [];
  let refused: P[] = [];
  const open = () => openings(plan, [...byRoom].filter(([, list]) => list.length).map(([id]) => id));

  for (let attempt = 0; attempt < Math.max(1, candidates.length); attempt++) {
    artworks.length = 0;
    homeless = [];
    refused = [];
    const { rooms, doors } = openRooms(plan, open());
    const spare: Room[] = [];
    for (const room of rooms.filter((r) => byRoom.has(r.id))) {
      const list = byRoom.get(room.id)!;
      // What was hung by hand must not have to move when a room behind one of these walls opens.
      const byHand = !room.automatic || room.photos.some((p) => p.place);
      const result = hangRoom(room, byHand ? plan.doors : doors, plan, list);
      artworks.push(...result.artworks);
      (room.automatic ? homeless : refused).push(...result.left);
      if (room.automatic && !result.left.length && comfortableCapacity(plan, room) && result.scale > SMALLEST + 0.1) spare.push(room);
    }
    if (!homeless.length) break;
    const target = spare[0] ?? sharing.find((r) => !byRoom.get(r.id)!.length && comfortableCapacity(plan, r));
    if (!target) break;
    // Move the overflow on to a room that still has wall, then lay everything out again.
    const moving = new Set(homeless.slice(0, Math.max(1, comfortableCapacity(plan, target))));
    for (const [id, list] of byRoom) byRoom.set(id, list.filter((p) => !moving.has(p)));
    byRoom.get(target.id)!.push(...moving);
  }
  const onSpare = (a: Artwork<P>) =>
    plan.room(a.roomId)!.partitions.some((p) => p.spare && (a.axis === 0 ? a.x === p.x0 || a.x === p.x1 : a.z === p.z0 || a.z === p.z1));
  const carrying = new Set(artworks.filter(onSpare).map((a) => a.roomId));
  const bare = new Set(plan.rooms.filter((r) => r.partitions.some((p) => p.spare) && !carrying.has(r.id)).map((r) => r.id));
  return { open: open(), bare, artworks, unplaced: [...homeless, ...refused, ...(sharing.length ? [] : automatic.values())] };
}
