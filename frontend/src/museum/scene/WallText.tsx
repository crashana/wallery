import { useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import type * as THREE from 'three';
import type { Door, Room } from '../plan.ts';
import { roomById } from '../plan.ts';
import type { Exhibition } from '../types.ts';
import { canvasTexture, clip, FACE, wrapText } from './text.ts';

interface Panel {
  texture: THREE.Texture;
  width: number;
  height: number;
}

function draw(renderer: THREE.WebGLRenderer, width: number, height: number, density: number, paint: (ctx: CanvasRenderingContext2D) => void): Panel {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const ctx = canvas.getContext('2d')!;
  // Painting is done in metres.
  ctx.scale(density, density);
  ctx.textBaseline = 'alphabetic';
  paint(ctx);
  return { texture: canvasTexture(canvas, renderer), width, height };
}

const INK = '#171615';

/** The exhibition's title and introduction, as vinyl lettering on the foyer wall. */
function titlePanel(renderer: THREE.WebGLRenderer, { title, subtitle, intro, photos }: Exhibition): Panel {
  const width = 6.7;
  const height = 3.3;
  return draw(renderer, width, height, 420, (ctx) => {
    ctx.fillStyle = INK;
    let size = 1.42;
    const font = (s: number) => `720 ${s}px ${FACE}`;
    ctx.letterSpacing = '-0.03px';
    ctx.font = font(1);
    size = Math.min(size, (width - 0.1) / ctx.measureText(title).width);
    ctx.font = font(size);
    let y = Math.max(1.0, size * 0.8);
    ctx.fillText(title, -size * 0.045, y);
    ctx.letterSpacing = '0px';
    if (subtitle) {
      y += 0.42;
      ctx.font = `450 0.27px ${FACE}`;
      ctx.fillText(clip(ctx, subtitle, width), 0.02, y);
    }
    y += 0.42;
    const text = photos.length ? intro : 'The exhibition is being hung. Please come back soon.';
    ctx.font = `430 0.118px ${FACE}`;
    for (const line of wrapText(ctx, text, 3.9)) {
      if (y > height - 0.05) break;
      ctx.fillText(line, 0.02, y);
      y += 0.175;
    }
  });
}

function signPanel(renderer: THREE.WebGLRenderer, name: string): Panel {
  return draw(renderer, 3.4, 0.34, 300, (ctx) => {
    ctx.fillStyle = INK;
    ctx.font = `620 0.235px ${FACE}`;
    ctx.fillText(clip(ctx, name, 3.3), 0.01, 0.24);
  });
}

function Lettering({ panel, position, yaw }: { panel: Panel; position: [number, number, number]; yaw: number }) {
  return (
    <mesh position={position} rotation-y={yaw} renderOrder={1}>
      <planeGeometry args={[panel.width, panel.height]} />
      <meshBasicMaterial map={panel.texture} transparent opacity={0.93} toneMapped={false} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}

/** Which way a door's wall faces inside `room`, as seen by someone standing there. */
function facing(door: Door, room: Room, plane: number): number {
  if (door.axis === 'x') return plane === room.bounds.x0 ? Math.PI / 2 : -Math.PI / 2;
  return plane === room.bounds.z0 ? 0 : Math.PI;
}

export function WallText({ exhibition, doors }: { exhibition: Exhibition; doors: Door[] }) {
  const gl = useThree((s) => s.gl);
  const title = useMemo(() => titlePanel(gl, exhibition), [gl, exhibition]);

  const signs = useMemo(() => {
    const panels = new Map<string, Panel>();
    return doors.flatMap((door) =>
      door.rooms.flatMap((id, i) => {
        const room = roomById(id)!;
        const next = roomById(door.rooms[1 - i]!)!;
        // The way out needs no announcement, and the title already sits by the way in.
        if (next.id === 'foyer' || (id === 'foyer' && next.id === 'avenue')) return [];
        if (!panels.has(next.id)) panels.set(next.id, signPanel(gl, exhibition.roomNames[next.id] || next.name));
        const panel = panels.get(next.id)!;
        const plane = door.planes[i]!;
        const yaw = facing(door, room, plane);
        // Left-aligned with the opening, as the visitor sees it.
        const right = door.axis === 'x' ? -Math.sin(yaw) : Math.cos(yaw);
        const along = (right > 0 ? door.from : door.to) + right * (panel.width / 2);
        const off = 0.004;
        const y = door.height + 0.3;
        const position: [number, number, number] =
          door.axis === 'x' ? [plane + Math.sin(yaw) * off, y, along] : [along, y, plane + Math.cos(yaw) * off];
        return [{ key: `${id}-${next.id}`, panel, position, yaw }];
      }),
    );
  }, [doors, exhibition, gl]);

  return (
    <group>
      <Lettering panel={title} position={[-9.25 + title.width / 2, 1.83, 10.404]} yaw={0} />
      {signs.map(({ key, ...sign }) => (
        <Lettering key={key} {...sign} />
      ))}
    </group>
  );
}
