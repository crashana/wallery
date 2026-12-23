import type { Room } from '../plan.ts';
import type { RoomSetup } from '../types.ts';
import { DAYLIGHT, PANEL, SPOT_COLOR, type RGB } from './palette.ts';

export type LightingId = 'daylight' | 'soft' | 'golden' | 'dusk' | 'spotlights';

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
  { id: 'soft', name: 'Overcast', note: 'Calmer daylight with clearer pools of light', sky: [3.7, 3.85, 4.0], lamp: SPOT_COLOR, level: 0.7 },
  { id: 'golden', name: 'Golden hour', note: 'Low, warm evening sun', sky: [5.8, 4.6, 3.15], lamp: WARM, level: 0.5 },
  { id: 'dusk', name: 'Blue hour', note: 'Fading blue sky, warm lamps', sky: [0.62, 0.95, 1.75], lamp: WARM, level: 1.05 },
  { id: 'spotlights', name: 'Spotlights only', note: 'Skylights closed, only the pictures are lit', sky: null, lamp: SPOT_COLOR, level: 1.45 },
];

const scaled = (c: RGB, by: number): RGB => [c[0] * by, c[1] * by, c[2] * by];

/** The admin's choice for a room, or the light it was designed for. */
export function lightFor(room: Room, setup?: Pick<RoomSetup, 'lighting' | 'brightness'>): RoomLight {
  const preset = PRESETS.find((p) => p.id === setup?.lighting) ?? PRESETS.find((p) => p.id === room.lighting)!;
  const brightness = setup?.brightness ?? 1;
  const { id, lamp } = preset;
  const sky = preset.sky && scaled(preset.sky, brightness);
  // The panels keep the colour of their light, but never glare.
  const shown = sky ? ([0, 1, 2].map((i) => Math.min(PANEL[i]!, (sky[i]! / DAYLIGHT[i]!) * PANEL[i]! * 1.25)) as unknown as RGB) : PANEL;
  return { id, sky, panel: shown, lamp, level: preset.level * brightness };
}
