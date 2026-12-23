import type { Surface } from '../building.ts';

export interface Chart {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Atlas {
  width: number;
  height: number;
  charts: Chart[];
}

/** Tall enough for a large museum in full detail; beyond it, everything is lit a little more coarsely. */
const MAX_HEIGHT = 2600;

/** Packs one rectangle of lightmap per surface. */
export function packAtlas(surfaces: Surface[], width = 1024): Atlas {
  let detail = 1;
  let atlas = pack(surfaces, width, detail);
  while (atlas.height > MAX_HEIGHT) {
    detail *= Math.min(0.95, Math.sqrt(MAX_HEIGHT / atlas.height));
    atlas = pack(surfaces, width, detail);
  }
  return atlas;
}

/** On shelves, tallest first. */
function pack(surfaces: Surface[], width: number, detail: number): Atlas {
  const charts: Chart[] = surfaces.map((s) => ({
    x: 0,
    y: 0,
    w: Math.min(width, Math.max(2, Math.ceil((s.u1 - s.u0) * s.density * detail) + 1)),
    h: Math.max(2, Math.ceil((s.v1 - s.v0) * s.density * detail) + 1),
  }));
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const chart of [...charts].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x + chart.w > width) {
      x = 0;
      y += shelf + 1;
      shelf = 0;
    }
    chart.x = x;
    chart.y = y;
    x += chart.w + 1;
    shelf = Math.max(shelf, chart.h);
  }
  return { width, height: y + shelf, charts };
}

/**
 * Atlas position of a point on a surface. Surface edges map to the centres of the
 * outermost texels, so filtering never reaches into a neighbouring chart.
 */
export function atlasUv(atlas: Atlas, index: number, s: Surface, u: number, v: number): [number, number] {
  const c = atlas.charts[index]!;
  return [
    (c.x + 0.5 + ((u - s.u0) / (s.u1 - s.u0)) * (c.w - 1)) / atlas.width,
    (c.y + 0.5 + ((v - s.v0) / (s.v1 - s.v0)) * (c.h - 1)) / atlas.height,
  ];
}
