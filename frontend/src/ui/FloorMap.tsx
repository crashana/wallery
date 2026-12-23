import { useEffect, useMemo, useRef } from 'react';
import { openRooms } from '../museum/building.ts';
import { hangExhibition } from '../museum/hang.ts';
import { DOORS, START, type Room } from '../museum/plan.ts';
import { controls, player } from '../museum/player/state.ts';
import { useMuseum } from '../museum/store.ts';
import type { Exhibition } from '../museum/types.ts';

/** Just inside a room's door, looking in. */
function entrance(room: Room): { x: number; z: number; yaw: number } {
  if (room.id === 'foyer') return START;
  const door = DOORS.find((d) => d.rooms[1] === room.id)!;
  const plane = door.planes[1];
  const middle = (door.from + door.to) / 2;
  const b = room.bounds;
  if (door.axis === 'x') return plane === b.x0 ? { x: plane + 1.1, z: middle, yaw: -Math.PI / 2 } : { x: plane - 1.1, z: middle, yaw: Math.PI / 2 };
  return plane === b.z0 ? { x: middle, z: plane + 1.1, yaw: Math.PI } : { x: middle, z: plane - 1.1, yaw: 0 };
}

function lines(name: string): string[] {
  const words = name.split(' ');
  if (name.length < 11 || words.length < 2) return [name];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

export function FloorMap({ exhibition }: { exhibition: Exhibition }) {
  const set = useMuseum((s) => s.set);
  const you = useRef<SVGGElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { rooms, doors, artworks } = useMemo(() => {
    const hang = hangExhibition(exhibition.photos);
    return { ...openRooms(hang.open, hang.bare), artworks: hang.artworks };
  }, [exhibition]);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    let frame = 0;
    const follow = () => {
      const degrees = (-player.yaw * 180) / Math.PI;
      you.current?.setAttribute('transform', `translate(${player.position.x} ${player.position.z}) rotate(${degrees})`);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, []);

  const go = (room: Room) => {
    const to = entrance(room);
    set({ mapOpen: false, veiled: true });
    controls.lock();
    window.setTimeout(() => {
      controls.teleport(to.x, to.z, to.yaw);
      set({ veiled: false });
    }, 260);
  };

  // Framed around the rooms in use: empty ones are closed and take no space on the plan.
  const left = Math.min(...rooms.map((r) => r.bounds.x0)) - 1;
  const right = Math.max(...rooms.map((r) => r.bounds.x1)) + 1;
  const top = Math.min(...rooms.map((r) => r.bounds.z0)) - 1;
  const bottom = Math.max(...rooms.map((r) => r.bounds.z1)) + 1;
  return (
    <div className="map-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ mapOpen: false })}>
      <div className="map" ref={panel} role="dialog" aria-label="Floor plan" tabIndex={-1}>
        <svg viewBox={`${left} ${top} ${right - left} ${bottom - top}`}>
          {rooms.map((room) => {
            const b = room.bounds;
            const name = exhibition.roomNames[room.id] || room.name;
            const text = lines(name);
            const narrow = room.id === 'avenue';
            const cx = (b.x0 + b.x1) / 2;
            const cz = (b.z0 + b.z1) / 2;
            return (
              <g key={room.id} className="map-room" role="button" tabIndex={0} aria-label={`Go to ${name}`} onClick={() => go(room)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); go(room); } }}>
                <rect x={b.x0 - 0.2} y={b.z0 - 0.2} width={b.x1 - b.x0 + 0.4} height={b.z1 - b.z0 + 0.4} />
                <text transform={`translate(${cx} ${cz}) ${narrow ? 'rotate(-90)' : ''}`} textAnchor="middle">
                  {text.map((line, i) => <tspan key={line} x="0" y={(i - (text.length - 1) / 2) * 1.5 + 0.42}>{line}</tspan>)}
                </text>
              </g>
            );
          })}
          {rooms.flatMap((r) => r.partitions.map((p) => <rect key={`${r.id}${p.x0}`} className="map-wall" x={p.x0} y={p.z0} width={p.x1 - p.x0} height={p.z1 - p.z0} />))}
          {doors.map((d) => {
            const p = Math.min(...d.planes) - 0.12;
            const box = d.axis === 'x' ? { x: p, y: d.from, width: 0.64, height: d.to - d.from } : { x: d.from, y: p, width: d.to - d.from, height: 0.64 };
            return <rect key={d.rooms.join()} className="map-door" {...box} />;
          })}
          {artworks.map((a) => {
            const half = a.w / 2;
            const off = a.sign * 0.32;
            return a.axis === 0
              ? <line key={a.photo.id} className="map-art" x1={a.x + off} x2={a.x + off} y1={a.z - half} y2={a.z + half} />
              : <line key={a.photo.id} className="map-art" x1={a.x - half} x2={a.x + half} y1={a.z + off} y2={a.z + off} />;
          })}
          <g ref={you} className="map-you"><path d="M0 -1.25 L0.8 0.85 L0 0.4 L-0.8 0.85 Z" /></g>
        </svg>
        <p>Choose a room to go there</p>
      </div>
    </div>
  );
}
