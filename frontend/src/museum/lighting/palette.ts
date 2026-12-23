import type { Material } from '../building.ts';
import type { Finish } from '../plan.ts';

export type RGB = readonly [number, number, number];

/** Linear reflectance of every finish. The light baker and the visible shaders share these. */
export const ALBEDO: Record<Material, RGB> = {
  // Painted plaster …
  plaster: [0.8, 0.785, 0.755],
  warm: [0.74, 0.685, 0.605],
  grey: [0.5, 0.495, 0.485],
  charcoal: [0.09, 0.09, 0.095],
  green: [0.062, 0.105, 0.08],
  blue: [0.032, 0.054, 0.112],
  red: [0.175, 0.042, 0.042],
  // … and walls with a grain of their own.
  concrete: [0.47, 0.46, 0.44],
  board: [0.4, 0.392, 0.374],
  brick: [0.33, 0.138, 0.088],
  whitebrick: [0.72, 0.708, 0.678],
  travertine: [0.66, 0.595, 0.5],
  oak: [0.56, 0.415, 0.285],
  walnut: [0.152, 0.092, 0.064],
  steel: [0.195, 0.092, 0.054],
  floor: [0.27, 0.262, 0.25],
  ceiling: [0.84, 0.835, 0.82],
  emitter: [0, 0, 0],
  bench: [0.03, 0.027, 0.025],
};

/** Index used by the shaders to pick a texture treatment. */
export const MATERIAL_INDEX = Object.fromEntries(Object.keys(ALBEDO).map((name, i) => [name, i])) as Record<Material, number>;

export const luminance = ([r, g, b]: RGB): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Whether black lettering would be lost on it, even in daylight. */
export const isDark = (finish: Finish): boolean => luminance(ALBEDO[finish]) < 0.2;

/** Overcast north light through the skylights … */
export const DAYLIGHT: RGB = [6.7, 6.68, 6.6];
/** The panels themselves are drawn just past white; at full strength they would glare in the floor. */
export const PANEL: RGB = [1.5, 1.54, 1.58];
/** … against warm-white picture lights. */
export const SPOT_COLOR: RGB = [1.05, 0.985, 0.87];
