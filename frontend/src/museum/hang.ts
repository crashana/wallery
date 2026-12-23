import { clearance, hangingSpans, openRooms, type HangingSpan } from './building.ts';
import { HANG_HEIGHT, hangingRooms, openings, titlePlace, type FloorPlan, type FrameStyle, type Room } from './plan.ts';

/** The least a photograph needs to be placed; both the scene and the admin panel pass richer objects. */
export interface Hangable {
  id: string;
  width: number;
  height: number;
  roomId: string | null;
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
  /** Overall scale of this room's hang, 1 = as designed. */
  scale: number;
  /** Free floor in front of it. */
  clear: number;
}

export interface Hang<P extends Hangable = Hangable> {
  open: Set<string>;
  /** Rooms whose spare walls carry nothing, and are therefore taken down. */
  bare: Set<string>;
  artworks: Artwork<P>[];
  /** Photos for which no wall was left. */
  unplaced: P[];
}

export const MAT = 0.085;
export const FRAME = 0.018;
const GAP = 1.05;
const LARGEST = 1.2;
const SMALLEST = 0.55;
/** Rooms are opened once the ones before them are this full. */
const COMFORT = 0.5;

const borderOf = (style: FrameStyle) => (style === 'mat' ? MAT + FRAME : style === 'black' ? FRAME : 0);

/** Whether a photograph can be sent to this room. */
export const isKnownRoom = (plan: FloorPlan, id: string | null): id is string => hangingRooms(plan).some((r) => r.id === id);

function printSize(room: Room, photo: Hangable, scale: number, clear: number): { w: number; h: number } {
  // Equal area, not equal width: portraits and panoramas carry the same weight on the wall.
  const ratio = Math.min(4, Math.max(0.25, photo.width / photo.height));
  const target = room.printArea * scale * scale;
  let w = Math.sqrt(target * ratio);
  let h = w / ratio;
  // In a narrow room nobody can stand back far enough for a large print.
  const limit = Math.min(1, Math.min(1.9, clear * 0.6) / h, Math.min(3.2, clear) / w);
  w *= limit;
  h *= limit;
  // The clamp above only shapes the frame; the photo's own proportions are restored exactly.
  const exact = photo.width / photo.height;
  return exact > w / h ? { w, h: w / exact } : { w: h * exact, h };
}

const footprint = (room: Room, photo: Hangable, scale: number, clear: number) =>
  printSize(room, photo, scale, clear).w + 2 * borderOf(room.frame) + GAP * scale;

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

function hangRoom<P extends Hangable>(room: Room, all: HangingSpan[], photos: P[]): { artworks: Artwork<P>[]; left: P[] } {
  let hung = photos;
  const clear = Math.min(...all.map((s) => s.clear));
  // Spare walls are only put up once the others are full at the designed scale.
  const standing = all.filter((s) => !s.spare);
  const fits = balance(photos.map((p) => footprint(room, p, 1, clear)), standing.map((s) => s.u1 - s.u0 + GAP));
  const spans = fits ? standing : all;
  // With fewer pictures than walls, use the longest walls and leave the rest bare.
  const chosen =
    photos.length < spans.length
      ? [...spans].sort((a, b) => b.u1 - b.u0 - (a.u1 - a.u0)).slice(0, photos.length)
      : spans;
  const used = spans.filter((s) => chosen.includes(s));
  // The trailing gap of each span overhangs into its margin.
  const lengthsAt = (scale: number) => used.map((s) => s.u1 - s.u0 + GAP * scale);

  let scale = LARGEST;
  let counts: number[] | null = null;
  for (; scale >= SMALLEST - 1e-6; scale -= 0.05) {
    counts = balance(photos.map((p) => footprint(room, p, scale, clear)), lengthsAt(scale));
    if (counts) break;
  }
  if (!counts) {
    scale = SMALLEST;
    while (hung.length && !counts) {
      hung = hung.slice(0, -1);
      counts = balance(hung.map((p) => footprint(room, p, scale, clear)), lengthsAt(scale));
    }
  }

  const border = borderOf(room.frame);
  const artworks: Artwork<P>[] = [];
  let index = 0;
  for (const [i, span] of used.entries()) {
    const group = hung.slice(index, index + (counts?.[i] ?? 0));
    index += group.length;
    const sizes = group.map((p) => printSize(room, p, scale, clear));
    const total = sizes.reduce((sum, s) => sum + s.w + 2 * border, 0);
    const length = span.u1 - span.u0;
    // Loose hangs breathe towards the corners; tight ones use the whole run.
    const space = Math.min((length - total) / Math.max(1, group.length - 1), (length - total) / (group.length + 0.4), 3.2);
    let cursor = (length - total - space * (group.length - 1)) / 2;
    for (const [j, photo] of group.entries()) {
      const { w, h } = sizes[j]!;
      const along = cursor + border + w / 2;
      cursor += w + 2 * border + space;
      const u = span.reverse ? span.u1 - along : span.u0 + along;
      artworks.push({
        photo, roomId: room.id, axis: span.axis, sign: span.sign,
        x: span.axis === 0 ? span.d : u,
        y: HANG_HEIGHT,
        z: span.axis === 0 ? u : span.d,
        w, h, frame: room.frame, border, scale, clear: clearance(span.across, u - w / 2, u + w / 2),
      });
    }
  }
  return { artworks, left: photos.slice(hung.length) };
}

/** How many average photographs a room takes at its designed scale. */
export function comfortableCapacity(plan: FloorPlan, room: Room): number {
  const spans = hangingSpans(room, plan.doors, titleIn(plan, room));
  const clear = Math.min(...spans.map((s) => s.clear));
  const each = footprint(room, { id: '', width: 5, height: 4, roomId: null }, 1, clear);
  return spans.reduce((sum, s) => sum + Math.floor((s.u1 - s.u0 + GAP) / each), 0);
}

const titleIn = (plan: FloorPlan, room: Room) => (room.id === plan.entrance.id ? titlePlace(plan) : null);

/** Shares photos without a room among the fewest rooms that hold them comfortably. */
function placeAutomatically<P extends Hangable>(plan: FloorPlan, photos: P[], byRoom: Map<string, P[]>): void {
  const rooms = hangingRooms(plan);
  const space = rooms.map((r) => Math.max(0, comfortableCapacity(plan, r) * COMFORT - byRoom.get(r.id)!.length));
  let count = 0;
  let total = 0;
  while (count < rooms.length && total < photos.length) total += space[count++]!;
  if (total <= 0) return;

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
  const byRoom = new Map<string, P[]>(candidates.map((r) => [r.id, []]));
  const automatic: P[] = [];
  for (const photo of photos) {
    const room = photo.roomId === null ? undefined : byRoom.get(photo.roomId);
    (room ?? automatic).push(photo);
  }
  placeAutomatically(plan, automatic, byRoom);

  // A room with nothing to show is walled off, so nobody walks into an empty one.
  const artworks: Artwork<P>[] = [];
  let homeless: P[] = [];
  const open = () => openings(plan, [...byRoom].filter(([, list]) => list.length).map(([id]) => id));

  for (let attempt = 0; attempt < candidates.length; attempt++) {
    artworks.length = 0;
    homeless = [];
    const { rooms, doors } = openRooms(plan, open());
    const spare: Room[] = [];
    for (const room of rooms.filter((r) => byRoom.has(r.id))) {
      const list = byRoom.get(room.id)!;
      const result = hangRoom(room, hangingSpans(room, doors, titleIn(plan, room)), list);
      artworks.push(...result.artworks);
      homeless.push(...result.left);
      if (!result.left.length && comfortableCapacity(plan, room) && (result.artworks[0]?.scale ?? 1) > SMALLEST + 0.1) spare.push(room);
    }
    if (!homeless.length) break;
    const target = spare[0] ?? candidates.find((r) => !byRoom.get(r.id)!.length && comfortableCapacity(plan, r));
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
  return { open: open(), bare, artworks, unplaced: homeless };
}
