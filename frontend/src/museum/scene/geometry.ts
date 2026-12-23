import * as THREE from 'three';
import { solidPieces, type Span2, type Surface } from '../building.ts';
import { atlasUv, type Atlas } from '../lighting/atlas.ts';
import { MATERIAL_INDEX } from '../lighting/palette.ts';

const FOOTING = 0.3;

/** Merges surfaces into one mesh, so the whole building is a single draw call. */
export function surfaceGeometry(surfaces: Surface[], atlas: Atlas, include: (s: Surface) => boolean): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const planeUv: number[] = [];
  const lightUv: number[] = [];
  const material: number[] = [];
  const glow: number[] = [];
  const index: number[] = [];

  surfaces.forEach((s, i) => {
    if (!include(s)) return;
    const pieces: Span2[] = solidPieces(s);
    // Walls reach a little below the floor. Nobody sees it, but without it the reflection
    // peers under their lower edge into the next room.
    if (s.axis !== 1) pieces.push(...pieces.filter((p) => p.v0 === 0).map((p) => ({ ...p, v0: -FOOTING, v1: 0 })));
    for (const p of pieces) {
      const first = position.length / 3;
      for (const [u, v] of [[p.u0, p.v0], [p.u1, p.v0], [p.u1, p.v1], [p.u0, p.v1]] as const) {
        position.push(...(s.axis === 0 ? [s.d, v, u] : s.axis === 1 ? [u, s.d, v] : [u, v, s.d]));
        normal.push(s.axis === 0 ? s.sign : 0, s.axis === 1 ? s.sign : 0, s.axis === 2 ? s.sign : 0);
        planeUv.push(u, v);
        lightUv.push(...atlasUv(atlas, i, s, u, Math.max(v, s.v0)));
        material.push(MATERIAL_INDEX[s.material]);
        glow.push(...(s.glow?.panel ?? [0, 0, 0]));
      }
      // (u, v) is right-handed about the normal only for +z; x- and y-planes are mirrored.
      const counterClockwise = (s.axis === 2) === (s.sign === 1);
      const q = counterClockwise ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      index.push(...q.map((k) => first + k));
    }
  });

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('planeUv', new THREE.Float32BufferAttribute(planeUv, 2));
  g.setAttribute('lightUv', new THREE.Float32BufferAttribute(lightUv, 2));
  g.setAttribute('materialId', new THREE.Float32BufferAttribute(material, 1));
  g.setAttribute('glow', new THREE.Float32BufferAttribute(glow, 3));
  g.setIndex(index);
  return g;
}

type RGB = readonly [number, number, number];
export interface FaceColors {
  front: RGB;
  top: RGB;
  side: RGB;
  bottom: RGB;
}

export const linear = (hex: string): RGB => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};

/** Collects vertex-coloured shapes placed relative to a wall: x right, y up, z out into the room. */
export class WallShapes {
  private readonly position: number[] = [];
  private readonly color: number[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly point = new THREE.Vector3();

  at(x: number, y: number, z: number, yaw: number): this {
    this.matrix.makeRotationY(yaw).setPosition(x, y, z);
    return this;
  }

  quad(a: RGB, b: RGB, c: RGB, d: RGB, color: RGB): this {
    for (const p of [a, b, c, a, c, d]) {
      this.point.set(...p).applyMatrix4(this.matrix);
      this.position.push(this.point.x, this.point.y, this.point.z);
      this.color.push(...color);
    }
    return this;
  }

  /** A box without its back face. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: FaceColors): this {
    return this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], c.front)
      .quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], c.top)
      .quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], c.bottom)
      .quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], c.side)
      .quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], c.side);
  }

  /** Four bars around an opening of half-size (w, h). */
  ring(w: number, h: number, width: number, z0: number, z1: number, c: FaceColors): this {
    const W = w + width;
    const H = h + width;
    return this.box(-W, W, h, H, z0, z1, c)
      .box(-W, W, -H, -h, z0, z1, c)
      .box(-W, -w, -h, h, z0, z1, c)
      .box(w, W, -h, h, z0, z1, c);
  }

  /** A cylinder from `a` to `b` in world space, lit from its far cap. */
  tube(a: THREE.Vector3, b: THREE.Vector3, radius: number, color: RGB, cap: RGB): this {
    const axis = b.clone().sub(a).normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(axis);
    if (u.lengthSq() < 1e-4) u.set(1, 0, 0);
    u.normalize();
    const v = axis.clone().cross(u);
    const sides = 14;
    const ring = (o: THREE.Vector3, i: number, r = radius): RGB => {
      const t = (i / sides) * Math.PI * 2;
      const p = o.clone().addScaledVector(u, Math.cos(t) * r).addScaledVector(v, Math.sin(t) * r);
      return [p.x, p.y, p.z];
    };
    this.matrix.identity();
    for (let i = 0; i < sides; i++) {
      const shade = 0.6 + 0.6 * Math.max(0, Math.cos((i / sides) * Math.PI * 2));
      this.quad(ring(a, i), ring(a, i + 1), ring(b, i + 1), ring(b, i), [color[0] * shade, color[1] * shade, color[2] * shade]);
      const centre: RGB = [b.x, b.y, b.z];
      const back: RGB = [a.x, a.y, a.z];
      const recess = b.clone().addScaledVector(axis, -0.012);
      this.quad(centre, ring(b, i), ring(b, i + 1), centre, color);
      this.quad([recess.x + axis.x * 0.014, recess.y + axis.y * 0.014, recess.z + axis.z * 0.014], ring(recess.clone().addScaledVector(axis, 0.014), i, radius * 0.72), ring(recess.clone().addScaledVector(axis, 0.014), i + 1, radius * 0.72), centre, cap);
      this.quad(back, ring(a, i + 1), ring(a, i), back, color);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    return g;
  }
}
