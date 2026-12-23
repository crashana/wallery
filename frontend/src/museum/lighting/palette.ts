import type { Material } from '../building.ts';

export type RGB = readonly [number, number, number];

/** Linear reflectance of every finish. The light baker and the visible shaders share these. */
export const ALBEDO: Record<Material, RGB> = {
  plaster: [0.8, 0.785, 0.755],
  warm: [0.74, 0.685, 0.605],
  concrete: [0.47, 0.46, 0.44],
  floor: [0.27, 0.262, 0.25],
  ceiling: [0.84, 0.835, 0.82],
  emitter: [0, 0, 0],
  bench: [0.03, 0.027, 0.025],
};

/** Index used by the shaders to pick a texture treatment. */
export const MATERIAL_INDEX: Record<Material, number> = {
  plaster: 0, warm: 1, concrete: 2, floor: 3, ceiling: 4, emitter: 5, bench: 6,
};

/** Overcast north light through the skylights … */
export const DAYLIGHT: RGB = [6.7, 6.68, 6.6];
/** The panels themselves are drawn just past white; at full strength they would glare in the floor. */
export const PANEL: RGB = [1.5, 1.54, 1.58];
/** … against warm-white picture lights. */
export const SPOT_COLOR: RGB = [1.05, 0.985, 0.87];
