import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Artwork, Hangable } from '../../museum/hang.ts';
import { titlePlace, type Area, type Door, type FloorPlan as Layout, type Plan } from '../../museum/plan.ts';
import { boundsOf, contains, depth, outline, width } from '../../museum/shape.ts';
import { labelFor } from '../../ui/FloorMap.tsx';
import {
  addDoor, addItem, addPart, addRoom, areaOf, BENCH_DEPTH, changeDoor, changeItem, doorArea, doorAt, isInside, MIN_SIDE, moveRoom, moveStart,
  neighboursOf, onGrid, PARTITION_THICKNESS, resizePart, shift, snapEdge, snapMove, tidy, turnStart, type Item,
} from './edit.ts';

export type Selection =
  | { kind: 'room'; id: string; part: number }
  | { kind: 'door'; id: string }
  | { kind: Item; room: string; index: number }
  | { kind: 'start' }
  | null;

export type Tool = 'select' | 'room' | 'part' | 'door' | 'wall' | 'bench';

interface Point {
  x: number;
  z: number;
}

interface View extends Point {
  /** Pixels per metre. */
  scale: number;
}

interface Props {
  plan: Plan;
  layout: Layout;
  artworks: Artwork<Hangable>[];
  open: ReadonlySet<string>;
  troubled: ReadonlySet<string>;
  selection: Selection;
  tool: Tool;
  onSelect: (s: Selection) => void;
  /** A room was clicked twice. */
  onOpen: (room: string) => void;
  /** While something is being dragged; null puts it back. */
  onLive: (plan: Plan | null) => void;
  onChange: (plan: Plan, select?: Selection) => void;
  /** A tool has done its job, or could not. */
  onDone: (complaint?: string) => void;
}

/** What the pointer is doing. `move` returns the plan as it would be if the button were let go now. */
type Drag =
  | { kind: 'pan'; from: { x: number; y: number }; view: View; moved: boolean }
  | { kind: 'change'; move: (p: Point) => Plan; plan: Plan | null }
  | { kind: 'draw'; from: Point };

const HANDLES = [
  ['x0', 'z0'], [null, 'z0'], ['x1', 'z0'], ['x1', null], ['x1', 'z1'], [null, 'z1'], ['x0', 'z1'], ['x0', null],
] as const;
const CURSOR: Record<string, string> = { x0z0: 'nwse-resize', x1z1: 'nwse-resize', x1z0: 'nesw-resize', x0z1: 'nesw-resize', x0: 'ew-resize', x1: 'ew-resize', z0: 'ns-resize', z1: 'ns-resize' };

const metres = (v: number) => String(tidy(Math.round(v * 10) / 10));
const Box = ({ area, ...rest }: { area: Area } & React.SVGProps<SVGRectElement>) => <rect x={area.x0} y={area.z0} width={width(area)} height={depth(area)} {...rest} />;

export function PlanCanvas({ plan, layout, artworks, open, troubled, selection, tool, onSelect, onOpen, onLive, onChange, onDone }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [box, setBox] = useState<Area | null>(null);
  const [ghost, setGhost] = useState<Door | null>(null);

  const fit = useCallback((w: number, h: number) => {
    const b = boundsOf(plan.rooms.flatMap((r) => r.parts));
    const scale = Math.min(90, (w - 90) / width(b), (h - 90) / depth(b));
    setView({ scale, x: (b.x0 + b.x1) / 2 - w / scale / 2, z: (b.z0 + b.z1) / 2 - h / scale / 2 });
  }, [plan.rooms]);

  // Fits the plan once there is a size to fit it to; after that the view belongs to the user.
  const fitted = useRef(false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry!.contentRect;
      setSize({ w, h });
      if (w && h && !fitted.current) {
        fitted.current = true;
        fit(w, h);
      }
    });
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, [fit]);

  const zoom = useCallback((by: number, at?: { x: number; y: number }) => {
    setView((v) => {
      if (!v) return v;
      const scale = Math.min(120, Math.max(3, v.scale * by));
      const p = at ?? { x: size.w / 2, y: size.h / 2 };
      return { scale, x: v.x + p.x / v.scale - p.x / scale, z: v.z + p.y / v.scale - p.y / scale };
    });
  }, [size]);

  useEffect(() => {
    const el = svg.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.004)), { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    // React listens passively, which would let the page scroll as well.
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  // A tool that was put away takes its preview along.
  useEffect(() => {
    setGhost(null);
    setBox(null);
  }, [tool]);

  const { scale } = view ?? { scale: 10 };
  /** Sizes given in pixels, whatever the zoom. */
  const px = (n: number) => n / scale;
  const reach = px(9);

  const pointAt = (e: { clientX: number; clientY: number }): Point => {
    const rect = svg.current!.getBoundingClientRect();
    return { x: view!.x + (e.clientX - rect.left) / scale, z: view!.z + (e.clientY - rect.top) / scale };
  };

  /** The rectangle between two corners, settled against whatever is near. */
  const drawn = (a: Point, b: Point): Area => {
    const id = tool === 'part' && selection?.kind === 'room' ? selection.id : null;
    const near = neighboursOf(plan, id);
    const raw = areaOf(a.x, a.z, b.x, b.z);
    return areaOf(snapEdge('x0', raw, near, reach), snapEdge('z0', raw, near, reach), snapEdge('x1', raw, near, reach), snapEdge('z1', raw, near, reach));
  };

  /** A bench or wall between two points: straight, and as thick as such things are. */
  const strip = (a: Point, b: Point): Area => {
    const thick = (tool === 'bench' ? BENCH_DEPTH : PARTITION_THICKNESS) / 2;
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    // A click without a drag gets one of a usual size.
    const plain = tool === 'bench' ? 2.2 : 4;
    const idle = Math.hypot(dx, dz) < px(6);
    const [x, z] = [onGrid(a.x), onGrid(a.z)];
    if (idle) return areaOf(x - plain / 2, z - thick, x + plain / 2, z + thick);
    return Math.abs(dx) >= Math.abs(dz) ? areaOf(x, z - thick, onGrid(b.x), z + thick) : areaOf(x - thick, z, x + thick, onGrid(b.z));
  };

  const startChange = (move: (p: Point) => Plan) => {
    drag.current = { kind: 'change', move, plan: null };
  };

  const grab = (hit: string, at: Point) => {
    const [kind, a, b, c] = hit.split('|');
    if (kind === 'room') {
      const id = a!;
      onSelect({ kind: 'room', id, part: Number(b) });
      const { parts } = plan.rooms.find((r) => r.id === id)!;
      const near = neighboursOf(plan, id);
      startChange((p) => moveRoom(plan, id, ...snapMove(parts, p.x - at.x, p.z - at.z, near, reach)));
    } else if (kind === 'handle' && selection?.kind === 'room') {
      const { id, part } = selection;
      const { parts } = plan.rooms.find((r) => r.id === id)!;
      const from = parts[part]!;
      const near = neighboursOf(plan, id, part);
      const edges = [a, b].filter((e): e is 'x0' | 'x1' | 'z0' | 'z1' => !!e && e !== '-');
      startChange((p) => {
        const next = { ...from };
        for (const edge of edges) {
          const raw = { ...from, [edge]: from[edge] + (edge[0] === 'x' ? p.x - at.x : p.z - at.z) };
          const v = snapEdge(edge, raw, near, reach);
          const other = `${edge[0]}${edge[1] === '0' ? 1 : 0}` as typeof edge;
          next[edge] = tidy(edge[1] === '0' ? Math.min(v, from[other] - MIN_SIDE) : Math.max(v, from[other] + MIN_SIDE));
        }
        return resizePart(plan, id, part, next);
      });
    } else if (kind === 'door') {
      const door = plan.doors.find((d) => d.id === a)!;
      onSelect({ kind: 'door', id: door.id });
      const middle = (door.from + door.to) / 2;
      startChange((p) => changeDoor(plan, door.id, { middle: middle + (door.axis === 'x' ? p.z - at.z : p.x - at.x) }));
    } else if (kind === 'partitions' || kind === 'benches') {
      const [room, index] = [a!, Number(b)];
      const item: Area = plan.rooms.find((r) => r.id === room)![kind][index]!;
      if (c) {
        // One end of it.
        const edge = c as 'x0' | 'x1' | 'z0' | 'z1';
        startChange((p) => {
          const v = onGrid(item[edge] + (edge[0] === 'x' ? p.x - at.x : p.z - at.z));
          const other = item[`${edge[0]}${edge[1] === '0' ? 1 : 0}` as typeof edge];
          return changeItem(plan, kind, room, index, { [edge]: tidy(edge[1] === '0' ? Math.min(v, other - 1) : Math.max(v, other + 1)) });
        });
        return;
      }
      onSelect({ kind, room, index });
      startChange((p) => changeItem(plan, kind, room, index, shift(item, onGrid(p.x - at.x), onGrid(p.z - at.z))));
    } else if (kind === 'start') {
      onSelect({ kind: 'start' });
      const { x, z } = plan.start;
      startChange((p) => moveStart(plan, x + p.x - at.x, z + p.z - at.z));
    } else if (kind === 'turn') {
      const { x, z } = plan.start;
      const step = Math.PI / 12;
      startChange((p) => turnStart(plan, Math.round(Math.atan2(-(p.x - x), -(p.z - z)) / step) * step));
    }
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!view || (e.button !== 0 && e.button !== 1)) return;
    svg.current!.setPointerCapture(e.pointerId);
    svg.current!.focus({ preventScroll: true });
    const at = pointAt(e);
    const hit = (e.target as Element).closest('[data-hit]')?.getAttribute('data-hit');
    const pan = () => {
      drag.current = { kind: 'pan', from: { x: e.clientX, y: e.clientY }, view, moved: false };
    };
    if (e.button === 1) return pan();
    if (tool === 'select') {
      if (hit) grab(hit, at);
      else pan();
    } else if (tool === 'door') {
      const door = doorAt(plan, at.x, at.z, Math.max(1, px(24)));
      if (!door) return onDone('A door goes where two rooms stand wall to wall. Click such a wall.');
      const [next, id] = addDoor(plan, door);
      onChange(next, { kind: 'door', id });
      onDone();
    } else {
      drag.current = { kind: 'draw', from: at };
      setBox(tool === 'room' || tool === 'part' ? null : strip(at, at));
    }
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!view) return;
    const d = drag.current;
    if (!d) {
      if (tool === 'door') {
        const at = pointAt(e);
        setGhost(doorAt(plan, at.x, at.z, Math.max(1, px(24))));
      }
      return;
    }
    if (d.kind === 'pan') {
      const [dx, dy] = [e.clientX - d.from.x, e.clientY - d.from.y];
      if (Math.hypot(dx, dy) > 3) d.moved = true;
      if (d.moved) setView({ ...d.view, x: d.view.x - dx / d.view.scale, z: d.view.z - dy / d.view.scale });
    } else if (d.kind === 'change') {
      d.plan = d.move(pointAt(e));
      onLive(d.plan);
    } else {
      setBox(tool === 'room' || tool === 'part' ? drawn(d.from, pointAt(e)) : strip(d.from, pointAt(e)));
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'pan') {
      if (!d.moved && tool === 'select') onSelect(null);
      return;
    }
    if (d.kind === 'change') {
      if (d.plan) onChange(d.plan);
      onLive(null);
      return;
    }
    const to = pointAt(e);
    setBox(null);
    if (tool === 'room' || tool === 'part') {
      const area = drawn(d.from, to);
      if (width(area) < MIN_SIDE || depth(area) < MIN_SIDE) return onDone(`Drag from corner to corner. A room is at least ${MIN_SIDE} metres wide.`);
      if (tool === 'room') {
        const [next, id] = addRoom(plan, area);
        onChange(next, { kind: 'room', id, part: 0 });
      } else if (selection?.kind === 'room') {
        const next = addPart(plan, selection.id, area);
        if (!next) return onDone('The new part has to touch the room it belongs to.');
        onChange(next, { ...selection, part: next.rooms.find((r) => r.id === selection.id)!.parts.length - 1 });
      }
    } else {
      const kind: Item = tool === 'bench' ? 'benches' : 'partitions';
      const added = addItem(plan, kind, strip(d.from, to));
      if (!added) return onDone(tool === 'bench' ? 'A bench has to stand inside a room.' : 'A wall has to stand inside a room.');
      onChange(added[0], { kind, ...added[1] });
    }
    onDone();
  };

  const onDoubleClick = (e: MouseEvent<SVGSVGElement>) => {
    if (!view || tool !== 'select') return;
    const at = pointAt(e);
    const room = plan.rooms.find((r) => r.parts.some((p) => contains(p, at.x, at.z)));
    if (room) onOpen(room.id);
  };

  const cancel = () => {
    if (drag.current?.kind === 'change') onLive(null);
    drag.current = null;
    setBox(null);
  };

  const title = useMemo(() => titlePlace(layout), [layout]);
  const chosen = selection?.kind === 'room' ? plan.rooms.find((r) => r.id === selection.id) : undefined;
  const part = chosen?.parts[selection?.kind === 'room' ? selection.part : 0];
  const { start } = plan;
  const boxFits = !box || tool === 'room' || tool === 'part' || plan.rooms.some((r) => isInside(r.parts, box));
  const grid = scale > 16 ? 1 : 5;

  return (
    <div className={`plan-canvas tool-${tool}`}>
      <svg ref={svg} tabIndex={0} aria-label="Floor plan" viewBox={view && size.w ? `${view.x} ${view.z} ${size.w / scale} ${size.h / scale}` : '0 0 1 1'}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancel} onDoubleClick={onDoubleClick} onPointerLeave={() => setGhost(null)}>
        <defs>
          <pattern id="plan-grid" width={grid} height={grid} patternUnits="userSpaceOnUse">
            <path d={`M${grid} 0H0V${grid}`} fill="none" stroke="#d9d6ce" strokeWidth={px(1)} />
          </pattern>
        </defs>
        {view && <rect x={view.x} y={view.z} width={size.w / scale} height={size.h / scale} fill="url(#plan-grid)" />}

        {plan.rooms.map((r) => <path key={r.id} className={`plan-walls ${troubled.has(r.id) ? 'bad' : ''}`} d={outline(r.parts)} />)}
        {plan.rooms.map((r) => (
          <g key={r.id} className={`plan-room ${r.id === chosen?.id ? 'on' : ''} ${open.has(r.id) ? '' : 'closed'} ${troubled.has(r.id) ? 'bad' : ''}`}>
            {r.parts.map((p, i) => <Box key={i} area={p} data-hit={`room|${r.id}|${i}`} />)}
            {r.skylights.map((s, i) => <Box key={`s${i}`} area={s} className="plan-sky" strokeWidth={px(1)} />)}
          </g>
        ))}
        {part && <Box area={part} className="plan-part" strokeWidth={px(2.5)} />}

        {artworks.map((a) => {
          const off = a.sign * 0.14;
          const half = a.w / 2;
          return a.axis === 0
            ? <line key={a.photo.id} className="plan-art" x1={a.x + off} x2={a.x + off} y1={a.z - half} y2={a.z + half} />
            : <line key={a.photo.id} className="plan-art" x1={a.x - half} x2={a.x + half} y1={a.z + off} y2={a.z + off} />;
        })}
        {title && (title.axis === 0
          ? <line className="plan-title" x1={title.d + title.sign * 0.14} x2={title.d + title.sign * 0.14} y1={title.u0} y2={title.u1} />
          : <line className="plan-title" x1={title.u0} x2={title.u1} y1={title.d + title.sign * 0.14} y2={title.d + title.sign * 0.14} />)}

        {plan.rooms.flatMap((r) => (['partitions', 'benches'] as const).flatMap((kind) => r[kind].map((item, i) => {
          const on = selection?.kind === kind && selection.room === r.id && selection.index === i;
          const spare = 'spare' in item && item.spare;
          const long = depth(item) > width(item) ? (['z0', 'z1'] as const) : (['x0', 'x1'] as const);
          const h = px(5);
          return (
            <g key={`${r.id}-${kind}-${i}`} className={`plan-item ${kind} ${on ? 'on' : ''} ${spare ? 'spare' : ''}`}>
              <Box area={item} data-hit={`${kind}|${r.id}|${i}`} strokeWidth={px(on ? 2.5 : 1)} />
              {on && long.map((edge) => {
                const x = edge[0] === 'x' ? item[edge] : (item.x0 + item.x1) / 2;
                const z = edge[0] === 'z' ? item[edge] : (item.z0 + item.z1) / 2;
                return <rect key={edge} className="plan-handle" x={x - h} y={z - h} width={2 * h} height={2 * h} strokeWidth={px(1.5)} style={{ cursor: CURSOR[edge] }} data-hit={`${kind}|${r.id}|${i}|${edge}`} />;
              })}
            </g>
          );
        })))}

        {plan.doors.map((d) => {
          const a = doorArea(d);
          const on = selection?.kind === 'door' && selection.id === d.id;
          // Generous to the hand: walls are only a few pixels thick.
          const pad = Math.max(0, px(5) - (d.axis === 'x' ? width(a) : depth(a)) / 2) + 0.05;
          const wide = d.axis === 'x' ? { ...a, x0: a.x0 - pad, x1: a.x1 + pad } : { ...a, z0: a.z0 - pad, z1: a.z1 + pad };
          return (
            <g key={d.id} className={`plan-door ${on ? 'on' : ''}`} style={{ cursor: tool === 'select' ? CURSOR[d.axis === 'x' ? 'z0' : 'x0'] : undefined }}>
              <Box area={a} />
              <Box area={wide} className="plan-grip" data-hit={`door|${d.id}`} strokeWidth={px(2)} />
            </g>
          );
        })}
        {plan.rooms.map((r) => {
          const tiles = layout.room(r.id)?.tiles ?? r.parts;
          const label = labelFor({ tiles, name: r.name }, Math.min(1.5, px(15)));
          if (label.size * scale < 7) return null;
          const b = boundsOf(r.parts);
          const rows = [...label.lines, `${metres(width(b))} × ${metres(depth(b))} m`];
          return (
            <text key={r.id} className={`plan-name ${r.id === chosen?.id ? 'on' : open.has(r.id) ? '' : 'closed'}`} textAnchor="middle" fontSize={label.size} transform={`translate(${label.x} ${label.z}) ${label.turned ? 'rotate(-90)' : ''}`}>
              {rows.map((row, i) => (
                <tspan key={i} x="0" y={((i - (rows.length - 1) / 2) * 1.25 + 0.35) * label.size} className={i === rows.length - 1 ? 'dims' : ''}>{row}</tspan>
              ))}
            </text>
          );
        })}

        {ghost && <Box area={doorArea(ghost)} className="plan-ghost" strokeWidth={px(2)} />}

        <g className={`plan-start ${selection?.kind === 'start' ? 'on' : ''}`} transform={`translate(${start.x} ${start.z}) rotate(${(-start.yaw * 180) / Math.PI}) scale(${Math.max(1, px(13))})`}>
          <title>The entrance: drag to move it, drag the dot to turn it</title>
          <path data-hit="start" d="M0 -0.95 L0.62 0.65 L0 0.3 L-0.62 0.65 Z" strokeWidth="0.12" />
          {selection?.kind === 'start' && <circle data-hit="turn" cx="0" cy="-1.7" r="0.36" strokeWidth="0.12" />}
        </g>

        {part && selection?.kind === 'room' && tool === 'select' && HANDLES.map(([ex, ez]) => {
          const x = ex ? part[ex] : (part.x0 + part.x1) / 2;
          const z = ez ? part[ez] : (part.z0 + part.z1) / 2;
          const h = px(5);
          return <rect key={`${ex}${ez}`} className="plan-handle" x={x - h} y={z - h} width={2 * h} height={2 * h} strokeWidth={px(1.5)} style={{ cursor: CURSOR[`${ex ?? ''}${ez ?? ''}`] }} data-hit={`handle|${ex ?? '-'}|${ez ?? '-'}`} />;
        })}

        {box && (
          <g className={`plan-box ${boxFits ? '' : 'bad'}`}>
            <Box area={box} strokeWidth={px(2)} />
            <text textAnchor="middle" x={(box.x0 + box.x1) / 2} y={box.z0 - px(8)} fontSize={px(14)} strokeWidth={px(4)}>{metres(width(box))} × {metres(depth(box))} m</text>
          </g>
        )}
      </svg>
      <div className="plan-zoom">
        <button onClick={() => zoom(1.3)} aria-label="Zoom in">+</button>
        <button onClick={() => zoom(1 / 1.3)} aria-label="Zoom out">−</button>
        <button onClick={() => fit(size.w, size.h)}>Fit</button>
      </div>
    </div>
  );
}
