import { useEffect, useMemo, useRef } from 'react';
import { openRooms } from '../museum/building.ts';
import { hangExhibition } from '../museum/hang.ts';
import { doorSign, layOut, type FloorPlan, type Room, type Start } from '../museum/plan.ts';
import { controls, player } from '../museum/player/state.ts';
import { boundsOf, depth, facing, outline, width } from '../museum/shape.ts';
import { useMuseum } from '../museum/store.ts';
import type { Exhibition } from '../museum/types.ts';

/** Just inside a room's door, looking in. */
function entrance(plan: FloorPlan, room: Room): Start {
  const door = plan.wayIn.get(room.id);
  if (!door) return plan.start;
  const sign = doorSign(door, 1);
  const inside = door.planes[1] + sign * 1.1;
  const middle = (door.from + door.to) / 2;
  // Looking away from the wall means looking the way it faces.
  const yaw = facing({ axis: door.axis === 'x' ? 0 : 2, sign }) + Math.PI;
  return door.axis === 'x' ? { x: inside, z: middle, yaw } : { x: middle, z: inside, yaw };
}

/** Where a room's name fits best, and how. */
export function labelFor(room: Pick<Room, 'tiles' | 'name'>, size: number): { x: number; z: number; turned: boolean; size: number; lines: string[] } {
  const tile = room.tiles.reduce((a, b) => (width(b) * depth(b) > width(a) * depth(a) ? b : a));
  const words = room.name.split(' ');
  const half = Math.ceil(words.length / 2);
  const lines = room.name.length < 11 || words.length < 2 ? [room.name] : [words.slice(0, half).join(' '), words.slice(half).join(' ')];
  const length = Math.max(...lines.map((l) => l.length)) * 0.62;
  const turned = depth(tile) > width(tile) * 1.6 && length * size > width(tile) * 0.85;
  const space = (turned ? depth(tile) : width(tile)) * 0.88;
  return { x: (tile.x0 + tile.x1) / 2, z: (tile.z0 + tile.z1) / 2, turned, size: Math.min(size, space / length), lines };
}

export function FloorMap({ exhibition }: { exhibition: Exhibition }) {
  const set = useMuseum((s) => s.set);
  const you = useRef<SVGGElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { plan, rooms, doors, artworks } = useMemo(() => {
    const plan = layOut(exhibition.plan);
    const hang = hangExhibition(plan, exhibition.photos);
    return { plan, ...openRooms(plan, hang.open, hang.bare), artworks: hang.artworks };
  }, [exhibition]);

  // Framed around the rooms in use: empty ones are closed and take no space on the plan.
  const frame = boundsOf(rooms.map((r) => r.bounds));
  const view = [frame.x0 - 1, frame.z0 - 1, width(frame) + 2, depth(frame) + 2] as const;
  /** Lettering and the visitor's arrow are drawn for a building about this large. */
  const size = Math.min(1.3, Math.max(view[2], view[3]) / 55);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    let request = 0;
    const follow = () => {
      const degrees = (-player.yaw * 180) / Math.PI;
      you.current?.setAttribute('transform', `translate(${player.position.x} ${player.position.z}) rotate(${degrees})`);
      request = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(request);
  }, []);

  const go = (room: Room) => {
    const to = entrance(plan, room);
    set({ mapOpen: false, veiled: true });
    window.setTimeout(() => {
      controls.teleport(to.x, to.z, to.yaw);
      set({ veiled: false });
    }, 260);
  };

  return (
    <div className="map-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ mapOpen: false })}>
      <div className="map" ref={panel} role="dialog" aria-label="Floor plan" tabIndex={-1}>
        <svg viewBox={view.join(' ')}>
          {rooms.map((room) => <path key={room.id} className="map-walls" d={outline(room.parts)} />)}
          {rooms.map((room) => (
            <g key={room.id} className="map-room" role="button" tabIndex={0} aria-label={`Go to ${room.name}`} onClick={() => go(room)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); go(room); } }}>
              <path d={outline(room.parts)} fillRule="evenodd" />
            </g>
          ))}
          {rooms.flatMap((r) => r.partitions.map((p, i) => <rect key={`${r.id}-${i}`} className="map-wall" x={p.x0} y={p.z0} width={width(p)} height={depth(p)} />))}
          {doors.map((d) => {
            const p = Math.min(...d.planes) - 0.05;
            const through = Math.abs(d.planes[1] - d.planes[0]) + 0.1;
            const box = d.axis === 'x' ? { x: p, y: d.from, width: through, height: d.to - d.from } : { x: d.from, y: p, width: d.to - d.from, height: through };
            return <rect key={d.id} className="map-door" {...box} />;
          })}
          {artworks.map((a) => {
            const half = a.w / 2;
            const off = a.sign * 0.32;
            return a.axis === 0
              ? <line key={a.photo.id} className="map-art" x1={a.x + off} x2={a.x + off} y1={a.z - half} y2={a.z + half} />
              : <line key={a.photo.id} className="map-art" x1={a.x - half} x2={a.x + half} y1={a.z + off} y2={a.z + off} />;
          })}
          {rooms.map((room) => {
            const label = labelFor(room, 1.22 * size);
            return (
              <text key={room.id} className="map-name" transform={`translate(${label.x} ${label.z}) ${label.turned ? 'rotate(-90)' : ''}`} textAnchor="middle" fontSize={label.size} aria-hidden="true">
                {label.lines.map((line, i) => <tspan key={i} x="0" y={((i - (label.lines.length - 1) / 2) * 1.2 + 0.35) * label.size}>{line}</tspan>)}
              </text>
            );
          })}
          <g ref={you} className="map-you"><path transform={`scale(${size})`} d="M0 -1.25 L0.8 0.85 L0 0.4 L-0.8 0.85 Z" /></g>
        </svg>
        <p>Choose a room to go there</p>
      </div>
    </div>
  );
}
