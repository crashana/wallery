import { useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import type * as THREE from 'three';
import type { Building } from '../building.ts';
import { needsLightInk } from '../lighting/presets.ts';
import { doorSign, doorsOn, TITLE, titlePlace, type Door, type Room, type TitlePlace } from '../plan.ts';
import { facing, isReversed } from '../shape.ts';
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
/** On dark walls, and in the dark. */
const CHALK = '#ece9e2';

/** The exhibition's title and introduction, as vinyl lettering on the wall visitors face first. */
function titlePanel(renderer: THREE.WebGLRenderer, { title, subtitle, intro, photos }: Exhibition, ink: string): Panel {
  const { width, height } = TITLE;
  return draw(renderer, width, height, 420, (ctx) => {
    ctx.fillStyle = ink;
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

function signPanel(renderer: THREE.WebGLRenderer, name: string, width: number, ink: string): Panel {
  return draw(renderer, width, 0.34, 300, (ctx) => {
    ctx.fillStyle = ink;
    ctx.font = `620 0.235px ${FACE}`;
    ctx.fillText(clip(ctx, name, width - 0.1), 0.01, 0.24);
  });
}

function Lettering({ panel, position, yaw, scale = 1 }: { panel: Panel; position: [number, number, number]; yaw: number; scale?: number }) {
  return (
    <mesh position={position} rotation-y={yaw} scale={scale} renderOrder={1}>
      <planeGeometry args={[panel.width, panel.height]} />
      <meshBasicMaterial map={panel.texture} transparent opacity={0.93} toneMapped={false} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}

const OFF = 0.004;

/** A room's name above the opening that leads to it, left-aligned with it as the visitor sees it. */
function sign(gl: THREE.WebGLRenderer, doors: Door[], door: Door, side: 0 | 1, room: Room, next: Room, title: TitlePlace | null, ink: string) {
  const wall = room.walls.find((w) => doorsOn([door], room.id, w).length);
  if (!wall) return null;
  // Beside the title, a lone doorway explains itself.
  if (title && title.axis === wall.axis && title.sign === wall.sign && title.d === wall.d && doorsOn(doors, room.id, wall).length === 1) return null;
  const y = door.height + 0.3;
  const width = Math.min(3.4, (isReversed(wall) ? door.to - wall.u0 : wall.u1 - door.from) - 0.1);
  if (y + 0.17 > room.height || width < 0.8) return null;
  const orientation = { axis: wall.axis, sign: doorSign(door, side) };
  const yaw = facing(orientation);
  const u = isReversed(orientation) ? door.to - width / 2 : door.from + width / 2;
  const plane = door.planes[side] + orientation.sign * OFF;
  const position: [number, number, number] = door.axis === 'x' ? [plane, y, u] : [u, y, plane];
  return { key: `${door.id}-${side}`, panel: signPanel(gl, next.name, width, ink), position, yaw };
}

export function WallText({ exhibition, building }: { exhibition: Exhibition; building: Building }) {
  const gl = useThree((s) => s.gl);
  const { plan, rooms, doors, lightOf } = building;
  const inkIn = (room: Room, underLamps: boolean) => (needsLightInk(room.finish, lightOf(room), underLamps) ? CHALK : INK);
  const panel = useMemo(() => titlePanel(gl, exhibition, inkIn(plan.entrance, true)), [gl, exhibition, building]);
  const title = useMemo(() => titlePlace(plan), [plan]);

  const signs = useMemo(
    () =>
      doors.flatMap((door) =>
        ([0, 1] as const).flatMap((side) => {
          const [room, next] = [door.rooms[side], door.rooms[1 - side]!].map((id) => rooms.find((r) => r.id === id)!);
          // The way out needs no announcement.
          return next!.id === plan.entrance.id ? [] : (sign(gl, doors, door, side, room!, next!, title, inkIn(room!, false)) ?? []);
        }),
      ),
    [building, gl, title],
  );

  const middle = title && (title.u0 + title.u1) / 2;
  return (
    <group>
      {title && (
        <Lettering panel={panel} yaw={facing(title)} scale={title.scale}
          position={title.axis === 0 ? [title.d + title.sign * OFF, TITLE.middle, middle!] : [middle!, TITLE.middle, title.d + title.sign * OFF]} />
      )}
      {signs.map(({ key, ...s }) => (
        <Lettering key={key} {...s} />
      ))}
    </group>
  );
}
