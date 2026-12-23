import type { Finish, RoomPlan } from '../plan.ts';
import { ALBEDO, DAYLIGHT, isDark, luminance, PANEL, SPOT_COLOR, type RGB } from './palette.ts';

export type LightingId =
  | 'daylight' | 'noon' | 'soft' | 'dawn' | 'golden' | 'storm' | 'dusk' | 'moonlight' | 'spotlights' | 'streetlamps' | 'neon' | 'darkroom';

/** What the light baker needs to know about one room. */
export interface RoomLight {
  id: LightingId;
  /** Radiance of the skylights; null closes them. */
  sky: RGB | null;
  /** How bright the skylights themselves are drawn. */
  panel: RGB;
  lamp: RGB;
  /** Light each picture receives from its lamp. */
  level: number;
}

interface Preset {
  id: LightingId;
  name: string;
  note: string;
  sky: RGB | null;
  lamp: RGB;
  level: number;
}

const WARM: RGB = [1.12, 0.95, 0.72];

export const PRESETS: Preset[] = [
  { id: 'daylight', name: 'Daylight', note: 'Bright skylights, the pictures lit a touch above the room', sky: DAYLIGHT, lamp: SPOT_COLOR, level: 0.36 },
  { id: 'noon', name: 'Midday sun', note: 'As bright as it gets, with hardly a trace of the lamps', sky: [9.4, 9.1, 8.3], lamp: SPOT_COLOR, level: 0.2 },
  { id: 'soft', name: 'Overcast', note: 'Calmer daylight with clearer pools of light', sky: [3.7, 3.85, 4.0], lamp: SPOT_COLOR, level: 0.7 },
  { id: 'dawn', name: 'Dawn', note: 'First light, pink and still low', sky: [4.1, 3.0, 3.15], lamp: WARM, level: 0.55 },
  { id: 'golden', name: 'Golden hour', note: 'Low, warm evening sun', sky: [5.8, 4.6, 3.15], lamp: WARM, level: 0.5 },
  { id: 'storm', name: 'Before a storm', note: 'Heavy grey-green sky, clear lamps', sky: [1.45, 1.75, 1.72], lamp: SPOT_COLOR, level: 0.95 },
  { id: 'dusk', name: 'Blue hour', note: 'Fading blue sky, warm lamps', sky: [0.62, 0.95, 1.75], lamp: WARM, level: 1.05 },
  { id: 'moonlight', name: 'Moonlight', note: 'A cold night, with lamps as pale as the moon', sky: [0.2, 0.32, 0.62], lamp: [0.86, 0.96, 1.12], level: 0.9 },
  { id: 'spotlights', name: 'Spotlights only', note: 'Skylights closed, only the pictures are lit', sky: null, lamp: SPOT_COLOR, level: 1.45 },
  { id: 'streetlamps', name: 'Street lamps', note: 'Skylights closed, the lamps orange like old street lights', sky: null, lamp: [1.5, 0.78, 0.26], level: 1.4 },
  { id: 'neon', name: 'Neon', note: 'Pink from above, blue-green lamps', sky: [2.5, 0.5, 1.9], lamp: [0.35, 1.05, 1.2], level: 0.85 },
  { id: 'darkroom', name: 'Darkroom', note: 'The red safelight prints are developed under', sky: [1.5, 0.07, 0.035], lamp: [1.4, 0.42, 0.28], level: 0.75 },
];

/** Whether only its lamps light a room. */
export const isClosed = (id: LightingId): boolean => !PRESETS.find((p) => p.id === id)!.sky;

const scaled = (c: RGB, by: number): RGB => [c[0] * by, c[1] * by, c[2] * by];

export function lightFor({ lighting, brightness }: Pick<RoomPlan, 'lighting' | 'brightness'>): RoomLight {
  const preset = PRESETS.find((p) => p.id === lighting)!;
  const { id, lamp } = preset;
  const sky = preset.sky && scaled(preset.sky, brightness);
  // The panels keep the colour of their light, but never glare.
  const shown = sky ? ([0, 1, 2].map((i) => Math.min(PANEL[i]!, (sky[i]! / DAYLIGHT[i]!) * PANEL[i]! * 1.25)) as unknown as RGB) : PANEL;
  return { id, sky, panel: shown, lamp, level: preset.level * brightness };
}

/** Whether lettering has to be light to stand out from a wall: under lamps, or where only the sky and what the walls return reach it. */
export function needsLightInk(finish: Finish, { sky, lamp, level }: RoomLight, underLamps: boolean): boolean {
  const light = (sky ? luminance(sky) / luminance(DAYLIGHT) : 0.05) + (underLamps ? luminance(lamp) * level : 0);
  // Between black and white, this is the grey that both stand out from equally well.
  return isDark(finish) || luminance(ALBEDO[finish]) * light < 0.17;
}
