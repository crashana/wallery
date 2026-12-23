import type { Walkable } from '../walkable.ts';
import type { Picker } from './picking.ts';

interface Vector {
  x: number;
  y: number;
  z: number;
}

export interface Destination {
  x: number;
  z: number;
  /** Heading from the visitor to it. */
  yaw: number;
  distance: number;
}

const FARTHEST = 60;
/** Closer than this, the visitor is already there. */
const NEAREST = 0.35;

/**
 * Where a click along `direction` leads: the very point of the floor under the
 * cursor. Nothing when the cursor is on anything else. Along the skirting and
 * beside benches, where nobody can stand, the closest spot that works.
 */
export function destinationFor(walkable: Walkable, picker: Picker, eye: Vector, direction: Vector): Destination | null {
  if (direction.y >= 0) return null;
  const reach = eye.y / -direction.y;
  if (reach >= FARTHEST || picker.distance(eye, direction, reach) < reach) return null;

  const { x, z } = walkable.nearest(eye.x + direction.x * reach, eye.z + direction.z * reach);
  const distance = Math.hypot(x - eye.x, z - eye.z);
  if (distance < NEAREST || !walkable.has(x, z)) return null;
  return { x, z, yaw: Math.atan2(-(x - eye.x), -(z - eye.z)), distance };
}
