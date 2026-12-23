import { Vector3 } from 'three';
import { EYE_HEIGHT, type Start } from '../plan.ts';

/**
 * The visitor. Changes every frame, so it lives outside React: components that
 * follow it (the map, texture streaming) read it on their own animation frames.
 */
export const player = {
  /** Where the visitor stands; y is eye height. */
  position: new Vector3(0, EYE_HEIGHT, 0),
  yaw: 0,
  pitch: 0,
};

export interface Mark {
  visible: boolean;
  x: number;
  z: number;
}

/** The marks on the floor; written by <Player>, drawn by <Guide>. */
export const guide: { cursor: Mark; goal: Mark } = {
  cursor: { visible: false, x: 0, z: 0 },
  goal: { visible: false, x: 0, z: 0 },
};

export function placeAt({ x, z, yaw }: Start): void {
  player.position.set(x, EYE_HEIGHT, z);
  Object.assign(player, { yaw, pitch: 0 });
}

type Teleport = (x: number, z: number, yaw: number) => void;
type Focus = (id: string | null) => void;

/** Commands the interface can give; filled in by <Player> while it is mounted. */
export const controls: { teleport: Teleport; focus: Focus; neighbour: (step: 1 | -1) => void } = {
  teleport: () => {},
  focus: () => {},
  neighbour: () => {},
};
