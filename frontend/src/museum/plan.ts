/**
 * The floor plan, in metres. x runs east, z runs south, y is up; visitors arrive
 * in the south and look north (−z). Everything else (geometry, light, collision,
 * the hang, the map) is derived from this file.
 *
 *                 ┌────── Square ──────┐
 *                 └───────┐   ┌────────┘
 *   ┌── Reflections ──────┐│ A │┌───── Side Streets ──┐
 *   └──────────────────────  v  ──────────────────────┘
 *        ┌─ Light &  ─────┐│ e │┌─── After ───┐
 *        │   Shadow       ─  n  ─    Dark     │
 *        ├──────  ────────┤│ u │├─────  ──────┤
 *        │  Strangers     ─  e  ─  Crossings  │
 *        └────────────────┘│   │└─────────────┘
 *   ┌── Quiet ───┐┌────────┘   └┐┌──── The ────────┐
 *   │   Hours    ─    Foyer     ─     Market       │
 *   └────────────┘└────   ──────┘└─────────────────┘
 *               ┌──────   ─────────┐
 *               │   The Station    │
 *               └──────────────────┘
 *
 * Rooms without photographs are walled off, so every room that hangs pictures
 * needs a door of its own to the foyer or the avenue: a room reached only
 * through another one would be cut off whenever that one is empty.
 */

import type { LightingId } from './lighting/presets.ts';

export interface Area {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export type Finish = 'plaster' | 'warm' | 'concrete';
export type FrameStyle = 'mat' | 'black' | 'float';
export type Side = 'west' | 'north' | 'east' | 'south';

export interface Partition extends Area {
  height: number;
}

export interface Room {
  id: string;
  name: string;
  bounds: Area;
  height: number;
  finish: Finish;
  /** Whether photographs hang here. */
  hangs: boolean;
  frame: FrameStyle;
  /** Typical print area in m² before the hang is scaled to fit. */
  printArea: number;
  /** The first wall on the visitor's left as they come in; the hang runs clockwise from it. */
  firstWall: Side;
  /** Present in every room; the lighting decides whether they are open. */
  skylights: Area[];
  /** How the room is lit unless the admin chooses otherwise. */
  lighting: LightingId;
  partitions: Partition[];
  benches: Area[];
}

export interface Door {
  /** Always listed as [nearer the entrance, further in]. */
  rooms: [string, string];
  /** Axis the opening faces along. */
  axis: 'x' | 'z';
  /** Wall planes on the side of rooms[0] and rooms[1]. */
  planes: [number, number];
  from: number;
  to: number;
  height: number;
}

export const EYE_HEIGHT = 1.65;
/** Centre line of every picture: standard museum practice. */
export const HANG_HEIGHT = 1.55;

const area = (x0: number, x1: number, z0: number, z1: number): Area => ({ x0, x1, z0, z1 });

export const ROOMS: Room[] = [
  {
    id: 'foyer',
    name: 'Foyer',
    bounds: area(-10, 4, 10.4, 19),
    height: 4.2,
    finish: 'plaster',
    hangs: false,
    frame: 'black',
    printArea: 1.4,
    firstWall: 'west',
    skylights: [area(-9.2, -3.2, 11.4, 13.4), area(-1.6, 2.6, 12.6, 17.2)],
    lighting: 'daylight',
    partitions: [],
    benches: [],
  },
  {
    id: 'avenue',
    name: 'The Avenue',
    bounds: area(-4, 4, -22, 10),
    height: 6.4,
    finish: 'plaster',
    hangs: true,
    frame: 'black',
    printArea: 2,
    firstWall: 'west',
    skylights: Array.from({ length: 8 }, (_, i) => area(-1.5, 1.5, 6.6 - i * 4, 9.4 - i * 4)),
    lighting: 'daylight',
    partitions: [],
    benches: [area(-0.28, 0.28, -2.1, 0.1), area(-0.28, 0.28, -15.1, -12.9)],
  },
  {
    id: 'strangers',
    name: 'Strangers',
    bounds: area(-14.4, -4.4, 0.4, 10),
    height: 4.4,
    finish: 'plaster',
    hangs: true,
    frame: 'mat',
    printArea: 1.15,
    firstWall: 'south',
    skylights: [area(-12.2, -6.6, 2.9, 7.5)],
    lighting: 'daylight',
    partitions: [],
    benches: [area(-10.5, -8.3, 4.92, 5.48)],
  },
  {
    id: 'crossings',
    name: 'Crossings',
    bounds: area(4.4, 16.4, -4, 10),
    height: 4.4,
    finish: 'warm',
    hangs: true,
    frame: 'black',
    printArea: 1.35,
    firstWall: 'north',
    skylights: [area(6.6, 9, -1.2, 7.2), area(12.2, 14.6, -1.2, 7.2)],
    lighting: 'daylight',
    partitions: [{ ...area(10.4, 10.8, 2.2, 7.8), height: 3.3 }],
    benches: [],
  },
  {
    id: 'light-and-shadow',
    name: 'Light & Shadow',
    bounds: area(-14.4, -4.4, -14, 0),
    height: 4.4,
    finish: 'plaster',
    hangs: true,
    frame: 'mat',
    printArea: 1.15,
    firstWall: 'south',
    skylights: [area(-13.2, -10.8, -11, -3), area(-8, -5.6, -11, -3)],
    lighting: 'daylight',
    partitions: [{ ...area(-9.6, -9.2, -9.8, -4.2), height: 3.3 }],
    benches: [],
  },
  {
    id: 'after-dark',
    name: 'After Dark',
    bounds: area(4.4, 14.4, -14.4, -4.4),
    height: 4,
    finish: 'concrete',
    hangs: true,
    frame: 'black',
    printArea: 1.5,
    firstWall: 'north',
    skylights: [area(6.6, 12.2, -11.6, -7.2)],
    lighting: 'spotlights',
    partitions: [],
    benches: [area(8.3, 10.5, -9.68, -9.12)],
  },
  {
    id: 'square',
    name: 'The Square',
    bounds: area(-10, 10, -36.4, -22.4),
    height: 5.6,
    finish: 'plaster',
    hangs: true,
    frame: 'float',
    printArea: 2.1,
    firstWall: 'west',
    skylights: [area(-8.7, -6.3, -33.5, -25.3), area(-2.4, 2.4, -33.5, -25.3), area(6.3, 8.7, -33.5, -25.3)],
    lighting: 'daylight',
    partitions: [
      { ...area(-4.8, -4.4, -32.4, -26.6), height: 3.6 },
      { ...area(4.4, 4.8, -32.4, -26.6), height: 3.6 },
    ],
    benches: [area(-0.28, 0.28, -30.6, -28.4)],
  },
  {
    id: 'market',
    name: 'The Market',
    bounds: area(4.4, 18.4, 10.4, 19),
    height: 4.4,
    finish: 'warm',
    hangs: true,
    frame: 'black',
    printArea: 1.35,
    firstWall: 'north',
    skylights: [area(6.4, 16.4, 11.5, 13.3), area(6.4, 16.4, 16.1, 17.9)],
    lighting: 'daylight',
    partitions: [{ ...area(8.8, 14.4, 14.5, 14.9), height: 3.3 }],
    benches: [],
  },
  {
    id: 'reflections',
    name: 'Reflections',
    bounds: area(-18.4, -4.4, -22, -14.4),
    height: 4.4,
    finish: 'concrete',
    hangs: true,
    frame: 'mat',
    printArea: 1.25,
    firstWall: 'south',
    skylights: [area(-16.6, -12.8, -20.2, -16.2), area(-10, -6.2, -20.2, -16.2)],
    lighting: 'daylight',
    partitions: [],
    benches: [area(-12.5, -10.3, -18.48, -17.92)],
  },
  {
    id: 'side-streets',
    name: 'Side Streets',
    bounds: area(4.4, 18.4, -22, -14.8),
    height: 4.4,
    finish: 'plaster',
    hangs: true,
    frame: 'black',
    printArea: 1.25,
    firstWall: 'north',
    skylights: [area(6.2, 10, -20.2, -16.6), area(12.8, 16.6, -20.2, -16.6)],
    lighting: 'daylight',
    partitions: [],
    benches: [area(10.3, 12.5, -18.68, -18.12)],
  },
  {
    id: 'quiet-hours',
    name: 'Quiet Hours',
    bounds: area(-22.4, -10.4, 10.4, 19),
    height: 4.4,
    finish: 'plaster',
    hangs: true,
    frame: 'mat',
    printArea: 1.15,
    firstWall: 'south',
    skylights: [area(-19.4, -13.4, 12.6, 16.8)],
    lighting: 'daylight',
    partitions: [],
    benches: [area(-17.5, -15.3, 14.42, 14.98)],
  },
  {
    id: 'station',
    name: 'The Station',
    bounds: area(-12, 6, 19.4, 31.4),
    height: 5.4,
    finish: 'warm',
    hangs: true,
    frame: 'float',
    printArea: 1.9,
    firstWall: 'east',
    skylights: [area(-10.9, -8.5, 21.6, 29.2), area(-5.4, -0.6, 21.6, 29.2), area(2.5, 4.9, 21.6, 29.2)],
    lighting: 'daylight',
    partitions: [
      { ...area(-7.7, -7.3, 22.6, 28.2), height: 3.6 },
      { ...area(1.3, 1.7, 22.6, 28.2), height: 3.6 },
    ],
    benches: [area(-3.28, -2.72, 24.3, 26.5)],
  },
];

export const DOORS: Door[] = [
  { rooms: ['foyer', 'avenue'], axis: 'z', planes: [10.4, 10], from: -2.2, to: 3, height: 3.4 },
  { rooms: ['avenue', 'strangers'], axis: 'x', planes: [-4, -4.4], from: 3.7, to: 6.3, height: 3 },
  { rooms: ['avenue', 'crossings'], axis: 'x', planes: [4, 4.4], from: 3.7, to: 6.3, height: 3 },
  { rooms: ['avenue', 'light-and-shadow'], axis: 'x', planes: [-4, -4.4], from: -8.3, to: -5.7, height: 3 },
  { rooms: ['avenue', 'after-dark'], axis: 'x', planes: [4, 4.4], from: -8.3, to: -5.7, height: 3 },
  { rooms: ['strangers', 'light-and-shadow'], axis: 'z', planes: [0.4, 0], from: -12.6, to: -10.2, height: 3 },
  { rooms: ['crossings', 'after-dark'], axis: 'z', planes: [-4, -4.4], from: 10.6, to: 13, height: 3 },
  { rooms: ['avenue', 'square'], axis: 'z', planes: [-22, -22.4], from: -2.2, to: 2.2, height: 4.2 },
  { rooms: ['foyer', 'market'], axis: 'x', planes: [4, 4.4], from: 13.4, to: 16, height: 3 },
  { rooms: ['avenue', 'reflections'], axis: 'x', planes: [-4, -4.4], from: -19.7, to: -17.1, height: 3 },
  { rooms: ['avenue', 'side-streets'], axis: 'x', planes: [4, 4.4], from: -19.7, to: -17.1, height: 3 },
  { rooms: ['foyer', 'quiet-hours'], axis: 'x', planes: [-10, -10.4], from: 13.4, to: 16, height: 3 },
  { rooms: ['foyer', 'station'], axis: 'z', planes: [19, 19.4], from: -4.5, to: -1.5, height: 3 },
];

/** Never sealed, whatever hangs in them: the way in, and the spine. Every other room opens off one of the two. */
export const ALWAYS_OPEN: ReadonlySet<string> = new Set(['foyer', 'avenue']);

/** Title wall on the left, the length of the avenue on the right. */
export const START = { x: -4, z: 18.4, yaw: 0.02 };

export const roomById = (id: string): Room | undefined => ROOMS.find((r) => r.id === id);

export const roomAt = (x: number, z: number): Room | undefined =>
  ROOMS.find(({ bounds: b }) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);
