import { Vector3 } from 'three';
import { EYE_HEIGHT, START } from '../plan.ts';

/**
 * The visitor. Changes every frame, so it lives outside React: components that
 * follow it (the map, texture streaming) read it on their own animation frames.
 */
export const player = {
  /** Where the visitor stands; y is eye height. */
  position: new Vector3(START.x, EYE_HEIGHT, START.z),
  yaw: START.yaw,
  pitch: 0,
};

type Teleport = (x: number, z: number, yaw: number) => void;
type Focus = (id: string | null) => void;

/** Commands the interface can give; filled in by <Player> while it is mounted. */
export const controls: { teleport: Teleport; focus: Focus; neighbour: (step: 1 | -1) => void; lock: () => void } = {
  teleport: () => {},
  focus: () => {},
  neighbour: () => {},
  lock: () => {},
};
