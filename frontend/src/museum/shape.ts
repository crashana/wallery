/** Rooms are made of one or more rectangles. These turn them into floors and walls. */

export interface Area {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** A straight run of wall. `sign` points into the room. */
export interface Wall {
  /** 0: the wall stands at x = d and u is z. 2: it stands at z = d and u is x. */
  axis: 0 | 2;
  sign: 1 | -1;
  d: number;
  u0: number;
  u1: number;
}

export const width = (a: Area): number => a.x1 - a.x0;
export const depth = (a: Area): number => a.z1 - a.z0;
export const contains = (a: Area, x: number, z: number): boolean => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1;
export const overlap = (a: Area, b: Area): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

export const boundsOf = (areas: Area[]): Area => ({
  x0: Math.min(...areas.map((a) => a.x0)),
  x1: Math.max(...areas.map((a) => a.x1)),
  z0: Math.min(...areas.map((a) => a.z0)),
  z1: Math.max(...areas.map((a) => a.z1)),
});

/** True when walls run from the viewer's right to left as u grows. */
export const isReversed = ({ axis, sign }: Pick<Wall, 'axis' | 'sign'>): boolean => (axis === 0 ? sign === 1 : sign === -1);

/** Rotation of something that hangs on the wall and faces the room. */
export const facing = ({ axis, sign }: Pick<Wall, 'axis' | 'sign'>): number =>
  axis === 0 ? (sign * Math.PI) / 2 : sign === 1 ? 0 : Math.PI;

const lines = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/** The plane cut along every edge, and which of the resulting cells belong to the room. */
function cells(parts: Area[]) {
  const xs = lines(parts.flatMap((p) => [p.x0, p.x1]));
  const zs = lines(parts.flatMap((p) => [p.z0, p.z1]));
  const inside = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= zs.length - 1) return false;
    const x = (xs[i]! + xs[i + 1]!) / 2;
    const z = (zs[j]! + zs[j + 1]!) / 2;
    return parts.some((p) => contains(p, x, z));
  };
  return { xs, zs, inside };
}

/** The same floor as rectangles that do not overlap. */
export function tilesOf(parts: Area[]): Area[] {
  if (parts.length === 1) return [{ ...parts[0]! }];
  const { xs, zs, inside } = cells(parts);
  const done: Area[] = [];
  let open: Area[] = [];
  for (let j = 0; j < zs.length - 1; j++) {
    const row: Area[] = [];
    for (let i = 0; i < xs.length - 1; i++) {
      if (!inside(i, j)) continue;
      const last = row[row.length - 1];
      if (last?.x1 === xs[i]) last!.x1 = xs[i + 1]!;
      else row.push({ x0: xs[i]!, x1: xs[i + 1]!, z0: zs[j]!, z1: zs[j + 1]! });
    }
    // A run as wide as the one above it continues it.
    const next = row.map((r) => {
      const above = open.find((o) => o.x0 === r.x0 && o.x1 === r.x1);
      return above ? { ...above, z1: r.z1 } : r;
    });
    done.push(...open.filter((o) => !next.some((n) => n.x0 === o.x0 && n.x1 === o.x1)));
    open = next;
  }
  return [...done, ...open];
}

type Corner = [x: number, z: number];

/** Where a wall begins and ends for someone walking along it with the wall on their left. */
export function ends({ axis, sign, d, u0, u1 }: Wall): [Corner, Corner] {
  const [from, to] = isReversed({ axis, sign }) ? [u1, u0] : [u0, u1];
  return axis === 0 ? [[d, from], [d, to]] : [[from, d], [to, d]];
}

/** The walls around the floor, as closed loops walked clockwise. */
export function wallLoops(parts: Area[]): Wall[][] {
  const { xs, zs, inside } = cells(parts);
  const found: Wall[] = [];
  const trace = (axis: 0 | 2, across: number[], along: number[], at: (c: number, a: number) => boolean) => {
    for (const [c, d] of across.entries()) {
      let last: Wall | undefined;
      for (let a = 0; a < along.length - 1; a++) {
        const before = at(c - 1, a);
        const after = at(c, a);
        if (before === after) {
          last = undefined;
          continue;
        }
        const sign = after ? 1 : -1;
        if (last?.sign === sign) last.u1 = along[a + 1]!;
        else found.push((last = { axis, sign, d, u0: along[a]!, u1: along[a + 1]! }));
      }
    }
  };
  trace(0, xs, zs, (i, j) => inside(i, j));
  trace(2, zs, xs, (j, i) => inside(i, j));

  const same = (a: Corner, b: Corner) => a[0] === b[0] && a[1] === b[1];
  const loops: Wall[][] = [];
  const left = new Set(found);
  for (const first of found) {
    if (!left.delete(first)) continue;
    const loop = [first];
    for (let end = ends(first)[1]; ; ) {
      const next = [...left].find((w) => same(ends(w)[0], end));
      if (!next) break;
      left.delete(next);
      loop.push(next);
      end = ends(next)[1];
    }
    loops.push(loop);
  }
  return loops;
}

/** The outline as an SVG path; fill it with the even-odd rule. */
export const outline = (parts: Area[]): string =>
  wallLoops(parts)
    .map((loop) => `M${loop.map((w) => ends(w)[0].join(' ')).join('L')}Z`)
    .join('');

/** Whether the rectangles make one floor: joined along an edge, not just at a corner. */
export function isOnePiece(parts: Area[]): boolean {
  const touch = (a: Area, b: Area) => {
    const x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const z = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
    return x >= 0 && z >= 0 && x + z > 0;
  };
  const reached = new Set([0]);
  for (const i of reached) parts.forEach((p, k) => touch(parts[i]!, p) && reached.add(k));
  return reached.size === parts.length;
}

export const floorArea = (parts: Area[]): number => tilesOf(parts).reduce((sum, t) => sum + width(t) * depth(t), 0);
