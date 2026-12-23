import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { FRAME, MAT } from '../hang.ts';
import { player } from '../player/state.ts';
import { useMuseum } from '../store.ts';
import type { TextureStreamer } from '../textures/TextureStreamer.ts';
import type { Artwork } from '../types.ts';
import { linear, WallShapes, type FaceColors } from './geometry.ts';
import { drawLabels } from './labels.ts';

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Photographs skip tone mapping: the pixels on the wall are the pixels in the file. */
const PHOTO = /* glsl */ `
uniform sampler2D uCurrent;
uniform sampler2D uNext;
uniform float uMix;
uniform vec2 uSize;
uniform float uLip;
varying vec2 vUv;
void main() {
  vec3 color = mix(texture2D(uCurrent, vUv).rgb, texture2D(uNext, vUv).rgb, uMix);
  // The frame's lip shades the top few millimetres of the print.
  float lip = 1.0 - uLip * 0.4 * (1.0 - smoothstep(0.0, 0.014, (1.0 - vUv.y) * uSize.y));
  gl_FragColor = vec4(color * 0.94 * lip, 1.0);
  #include <colorspace_fragment>
}`;

/** Soft contact shadow of each frame: a blurred rectangle has a closed form. */
const SHADOW_VERTEX = /* glsl */ `
attribute vec2 local;
attribute vec2 half_;
varying vec2 vLocal;
varying vec2 vHalf;
void main() {
  vLocal = local;
  vHalf = half_;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;
const SHADOW = /* glsl */ `
varying vec2 vLocal;
varying vec2 vHalf;
vec2 erf(vec2 x) {
  vec2 s = sign(x), a = abs(x);
  x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
  x *= x;
  return s - s / (x * x);
}
float blurred(vec2 p, vec2 h, float sigma) {
  vec2 a = 0.5 + 0.5 * erf((p + h) * (0.70710678 / sigma));
  vec2 b = 0.5 + 0.5 * erf((p - h) * (0.70710678 / sigma));
  return (a.x - b.x) * (a.y - b.y);
}
void main() {
  // The lamp is above, so the shadow drops: tight near the frame, wide below it.
  float tight = blurred(vLocal + vec2(0.0, 0.012), vHalf, 0.011) * 0.42;
  float wide = blurred(vLocal + vec2(0.0, 0.05), vHalf - 0.01, 0.05) * 0.34;
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - (1.0 - tight) * (1.0 - wide));
}`;

const BLACK: FaceColors = { front: linear('#1d1c1b'), top: linear('#4b4844'), side: linear('#161514'), bottom: linear('#080808') };
const BOARD = linear('#efeeea');
const BEVEL: FaceColors = { front: BOARD, top: linear('#ffffff'), side: linear('#d9d7d2'), bottom: linear('#aba8a2') };
const METAL: FaceColors = { front: linear('#8b8a88'), top: linear('#dcdad6'), side: linear('#77756f'), bottom: linear('#34322f') };

export const yawOf = (a: Artwork): number => Math.atan2(a.axis === 0 ? a.sign : 0, a.axis === 2 ? a.sign : 0);

/** How far the print sits off the wall in each mounting style. */
const PRINT_DEPTH = { mat: 0.02, black: 0.026, float: 0.03 };

function frameGeometry(artworks: Artwork[]): THREE.BufferGeometry {
  const s = new WallShapes();
  for (const a of artworks) {
    const w = a.w / 2;
    const h = a.h / 2;
    s.at(a.x, a.y, a.z, yawOf(a));
    if (a.frame === 'mat') {
      const [z, W, H] = [0.026, w + MAT, h + MAT];
      const b = 0.004;
      s.quad([-W, h + b, z], [W, h + b, z], [W, H, z], [-W, H, z], BOARD)
        .quad([-W, -H, z], [W, -H, z], [W, -h - b, z], [-W, -h - b, z], BOARD)
        .quad([-W, -h - b, z], [-w - b, -h - b, z], [-w - b, h + b, z], [-W, h + b, z], BOARD)
        .quad([w + b, -h - b, z], [W, -h - b, z], [W, h + b, z], [w + b, h + b, z], BOARD);
      // The bevelled window: its lower edge catches the lamp, its upper edge does not.
      const p = PRINT_DEPTH.mat;
      s.quad([-w, h, p], [w, h, p], [w + b, h + b, z], [-w - b, h + b, z], BEVEL.bottom)
        .quad([-w - b, -h - b, z], [w + b, -h - b, z], [w, -h, p], [-w, -h, p], BEVEL.top)
        .quad([-w - b, -h - b, z], [-w, -h, p], [-w, h, p], [-w - b, h + b, z], BEVEL.side)
        .quad([w, -h, p], [w + b, -h - b, z], [w + b, h + b, z], [w, h, p], BEVEL.side)
        .ring(W, H, FRAME, 0, 0.038, BLACK);
    } else if (a.frame === 'black') {
      s.ring(w, h, FRAME, 0, 0.038, BLACK);
    } else {
      s.box(-w, w, -h, h, 0.014, PRINT_DEPTH.float - 0.001, METAL);
    }
  }
  return s.build();
}

function shadowGeometry(artworks: Artwork[]): THREE.BufferGeometry {
  const position: number[] = [];
  const local: number[] = [];
  const half: number[] = [];
  const point = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  for (const a of artworks) {
    matrix.makeRotationY(yawOf(a)).setPosition(a.x, a.y, a.z);
    const w = a.w / 2 + a.border;
    const h = a.h / 2 + a.border;
    const m = 0.2;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      const lx = x * (w + m);
      const ly = y * (h + m);
      point.set(lx, ly, 0.002).applyMatrix4(matrix);
      position.push(point.x, point.y, point.z);
      local.push(lx, ly);
      half.push(w, h);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('local', new THREE.Float32BufferAttribute(local, 2));
  g.setAttribute('half_', new THREE.Float32BufferAttribute(half, 2));
  return g;
}

function photoMaterial(art: Artwork, blank: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: PHOTO, toneMapped: false,
    uniforms: {
      uCurrent: { value: blank }, uNext: { value: blank }, uMix: { value: 0 },
      uSize: { value: new THREE.Vector2(art.w, art.h) }, uLip: { value: art.frame === 'float' ? 0 : 1 },
    },
  });
}

export function Artworks({ artworks, streamer }: { artworks: Artwork[]; streamer: TextureStreamer }) {
  const gl = useThree((s) => s.gl);

  const plane = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const items = useMemo(() => {
    const blank = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255]), 1, 1);
    blank.colorSpace = THREE.SRGBColorSpace;
    blank.needsUpdate = true;
    return artworks.map((art) => {
      const material = photoMaterial(art, blank);
      streamer.add(art, material);
      const out = PRINT_DEPTH[art.frame];
      const position: [number, number, number] = [
        art.x + (art.axis === 0 ? art.sign * out : 0), art.y, art.z + (art.axis === 2 ? art.sign * out : 0),
      ];
      return { art, material, position };
    });
  }, [artworks, streamer]);

  const frames = useMemo(() => frameGeometry(artworks), [artworks]);
  const shadows = useMemo(() => shadowGeometry(artworks), [artworks]);
  const labels = useMemo(() => drawLabels(artworks, gl), [artworks, gl]);

  useEffect(() => {
    void streamer.loadPlaceholders();
  }, [items, streamer]);

  useFrame((_, delta) => streamer.update(Math.min(delta, 0.1), player.position, useMuseum.getState().focusId));

  return (
    <group>
      {items.map(({ art, material, position }) => (
        <mesh key={art.photo.id} geometry={plane} material={material} position={position} rotation-y={yawOf(art)} scale={[art.w, art.h, 1]} />
      ))}
      <mesh geometry={frames} frustumCulled={false}>
        <meshBasicMaterial vertexColors toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={shadows} frustumCulled={false} renderOrder={1}>
        <shaderMaterial vertexShader={SHADOW_VERTEX} fragmentShader={SHADOW} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
      </mesh>
      {labels && (
        <mesh geometry={labels.geometry} frustumCulled={false} renderOrder={2}>
          <meshBasicMaterial map={labels.texture} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}
