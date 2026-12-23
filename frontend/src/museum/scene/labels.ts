import * as THREE from 'three';
import type { Artwork } from '../types.ts';
import { yawOf } from './Artworks.tsx';
import { canvasTexture, clip, FACE, wrapText } from './text.ts';

const WIDTH = 0.2;
const HEIGHT = 0.1;
const CELL = [400, 200] as const;

/** The small cards beside each picture. All of them share one texture and one draw call. */
export function drawLabels(artworks: Artwork[], renderer: THREE.WebGLRenderer): { geometry: THREE.BufferGeometry; texture: THREE.Texture } | null {
  const titled = artworks.filter((a) => a.photo.title);
  if (!titled.length) return null;
  const columns = Math.min(10, titled.length);
  const rows = Math.ceil(titled.length / columns);
  const canvas = document.createElement('canvas');
  canvas.width = columns * CELL[0];
  canvas.height = rows * CELL[1];
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#efeeeb';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const position: number[] = [];
  const uv: number[] = [];
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  titled.forEach((a, i) => {
    const x = (i % columns) * CELL[0];
    const y = Math.floor(i / columns) * CELL[1];
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#191817';
    ctx.font = `600 32px ${FACE}`;
    const lines = wrapText(ctx, a.photo.title, 340);
    if (lines.length > 2) lines.splice(1, lines.length, clip(ctx, lines.slice(1).join(' '), 340));
    lines.forEach((line, n) => ctx.fillText(clip(ctx, line, 340), x + 30, y + 58 + n * 38));
    const detail = [a.photo.exif?.location, a.photo.exif?.date?.slice(0, 4)].filter(Boolean).join(', ');
    if (detail) {
      ctx.fillStyle = '#6b6966';
      ctx.font = `400 25px ${FACE}`;
      ctx.fillText(clip(ctx, detail, 340), x + 30, y + 58 + lines.length * 38 + 4);
    }

    matrix.makeRotationY(yawOf(a)).setPosition(a.x, a.y, a.z);
    const left = a.w / 2 + a.border + 0.07;
    const top = -Math.min(a.h / 2 + a.border - HEIGHT, 0.38);
    const e = 1.5;
    for (const [px, py] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const) {
      point.set(left + px * WIDTH, top - py * HEIGHT, 0.004).applyMatrix4(matrix);
      position.push(point.x, point.y, point.z);
      uv.push((x + (px ? CELL[0] - e : e)) / canvas.width, 1 - (y + (py ? CELL[1] - e : e)) / canvas.height);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return { geometry, texture: canvasTexture(canvas, renderer) };
}
