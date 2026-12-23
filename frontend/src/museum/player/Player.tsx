import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Building } from '../building.ts';
import { nearestPart } from '../hang.ts';
import { EYE_HEIGHT, roomAt } from '../plan.ts';
import { yawOf } from '../scene/Artworks.tsx';
import { useMuseum } from '../store.ts';
import type { Artwork } from '../types.ts';
import { Walkable } from '../walkable.ts';
import { destinationFor, type Destination } from './destination.ts';
import { clamp, damp, Spring, wrapAngle } from './motion.ts';
import { Picker } from './picking.ts';
import { sound } from './sound.ts';
import { controls, guide, player } from './state.ts';

const WALK = 2.5;
const BRISK = 4.6;
const STRIDE = 0.78;
/** Turn per pixel. Slow over the floor, to pick a spot; quicker elsewhere; a flick of the mouse goes furthest. */
const AIM = 0.0011;
const LOOK = 0.0019;
const FLICK = 0.003;
/** The same with the right button held, and under a finger. */
const SWING = 0.003;
const DRAG = 0.0034;
/** How far the view tips up or down as the cursor nears the top or bottom. */
const TILT = 0.3;
/** Past this part of the half-width, the view keeps turning. */
const EDGE = 0.72;
/** Over the floor the zone is narrower, so spots off to the side stay easy to click. */
const EDGE_AIMING = 0.86;
const EDGE_SPEED = 3.4;
const MAX_PITCH = 1.25;
const MAX_ZOOM = 5;
/** How far away a photograph can be opened by clicking it. */
const REACH = 16;
/** Standing this close in front of one offers it without aiming. */
const NEAR = 2.7;
/** Pressed longer than this, the visitor follows the cursor until the button is let go. */
const HOLD = 280;
/** The mark under the cursor fades when the mouse has been still this long. */
const MARK_IDLE = 3200;

const MOVES: Record<string, 'forward' | 'back' | 'left' | 'right'> = {
  // Physical keys, so the layout (Georgian, AZERTY …) does not matter.
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const isTyping = (e: Event) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;

export function Player({ building, artworks }: { building: Building; artworks: Artwork[] }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const canvas = useThree((s) => s.gl.domElement);

  const walkable = useMemo(() => new Walkable(building), [building]);
  const picker = useMemo(() => new Picker(building.surfaces, artworks), [building, artworks]);

  const body = useRef({
    keys: new Set<string>(),
    velocity: new THREE.Vector2(),
    /** Fades out by itself: the step away from a picture. */
    glide: new THREE.Vector2(),
    /** Camera minus body; decays to zero after inspecting, so walking on is seamless. */
    offset: new THREE.Vector3(),
    targetYaw: player.yaw,
    targetPitch: 0,
    stride: 0,
    travelled: 0,
    turned: 0,
    pointer: new THREE.Vector2(0, 0),
    /** Last cursor position over the room; null while it is elsewhere. */
    cursor: null as { x: number; y: number; at: number } | null,
    /** Whether that is over the floor. */
    aiming: false,
    /** Whether the cursor may turn the view by resting at the edge. */
    edging: false,
    tilt: 0,
    press: null as { kind: 'walk' | 'turn'; mouse: boolean; moved: number; since: number; followed: number } | null,
    /** Corners still ahead on the way to a clicked spot. */
    route: null as { x: number; z: number }[] | null,
    /** Seconds without getting anywhere on that way. */
    stuck: 0,
    /** Turn left to make towards a spot clicked off to the side. */
    steer: 0,
    /** When the mouse last moved. */
    pointedAt: 0,
  }).current;

  const view = useRef({
    art: null as Artwork | null,
    x: new Spring(), y: new Spring(), z: new Spring(), yaw: new Spring(), pitch: new Spring(),
    zoom: 1,
    panX: 0,
    panY: 0,
    settled: false,
  }).current;

  /** What lies under the cursor: a photograph to open, or else a spot to walk to. */
  const look = useMemo(() => {
    const ray = new THREE.Vector3();
    return (): { aimed: Artwork | null; spot: Destination | null } => {
      camera.updateMatrixWorld();
      ray.set(body.pointer.x, body.pointer.y, 0.5).unproject(camera).sub(camera.position).normalize();
      const aimed = picker.pick(camera.position, ray, REACH);
      return { aimed, spot: aimed ? null : destinationFor(walkable, picker, camera.position, ray) };
    };
  }, [body, camera, picker, walkable]);

  const walkTo = useMemo(
    () => (spot: Destination) => {
      body.route = walkable.route(player.position, spot);
      body.stuck = 0;
      // Turn towards it, unless it is only a step to the side.
      body.steer = spot.distance > 1.5 ? wrapAngle(spot.yaw - body.targetYaw) : 0;
    },
    [body, walkable],
  );

  useEffect(() => {
    const { set } = useMuseum.getState();
    const exploring = () => useMuseum.getState().phase === 'exploring';

    const stop = () => {
      body.route = null;
      body.steer = 0;
    };

    const focus = (id: string | null) => {
      stop();
      const art = id ? (artworks.find((a) => a.photo.id === id) ?? null) : null;
      if (art) {
        if (!view.art) {
          view.x.reset(camera.position.x);
          view.y.reset(camera.position.y);
          view.z.reset(camera.position.z);
          view.pitch.reset(player.pitch);
        }
        // Turn the short way round.
        view.yaw.value = yawOf(art) + wrapAngle(player.yaw - yawOf(art));
        if (!view.art) view.yaw.velocity = 0;
        Object.assign(view, { art, zoom: 1, panX: 0, panY: 0, settled: false });
        body.velocity.set(0, 0);
        body.glide.set(0, 0);
      } else if (view.art) {
        const { art: previous } = view;
        view.art = null;
        const ground = walkable.nearest(camera.position.x, camera.position.z);
        player.position.set(ground.x, EYE_HEIGHT, ground.z);
        body.offset.copy(camera.position).sub(player.position);
        player.yaw = view.yaw.value;
        player.pitch = view.pitch.value;
        body.targetYaw = player.yaw;
        body.targetPitch = 0;
        body.tilt = 0;
        body.glide.set(previous.axis === 0 ? previous.sign : 0, previous.axis === 2 ? previous.sign : 0).multiplyScalar(1.7);
      }
      set({ focusId: art?.photo.id ?? null, ...(art && { nearId: null }) });
    };

    const neighbour = (step: 1 | -1) => {
      const index = artworks.findIndex((a) => a === view.art);
      if (index >= 0) focus(artworks[(index + step + artworks.length) % artworks.length]!.photo.id);
    };

    controls.focus = focus;
    controls.neighbour = neighbour;
    controls.teleport = (x, z, yaw) => {
      if (view.art) focus(null);
      stop();
      const p = walkable.nearest(x, z);
      player.position.set(p.x, EYE_HEIGHT, p.z);
      player.yaw = body.targetYaw = yaw;
      player.pitch = body.targetPitch = 0;
      body.velocity.set(0, 0);
      body.glide.set(0, 0);
      body.offset.set(0, 0, 0);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!exploring() || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const { focusId, nearId, mapOpen, sound: soundOn } = useMuseum.getState();
      if (e.code === 'KeyM' && !e.repeat) {
        set({ mapOpen: !mapOpen });
        return;
      }
      if (e.code === 'KeyN' && !e.repeat) return set({ sound: !soundOn });
      if (e.code === 'Escape') {
        if (mapOpen) set({ mapOpen: false });
        else if (focusId) focus(null);
        return;
      }
      if (mapOpen) return;
      if (focusId && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault();
        if (!e.repeat) neighbour(e.code === 'ArrowLeft' ? -1 : 1);
        return;
      }
      // Buttons keep their own Enter and Space.
      if ((e.code === 'KeyE' || ((e.code === 'Enter' || e.code === 'Space') && !(e.target instanceof HTMLButtonElement))) && !e.repeat) {
        e.preventDefault();
        if (focusId) focus(null);
        else if (nearId) focus(nearId);
        return;
      }
      if (e.code in MOVES) {
        e.preventDefault();
        if (focusId) focus(null);
        stop();
        body.keys.add(e.code);
      }
      if (e.code.startsWith('Shift')) body.keys.add('Shift');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      body.keys.delete(e.code);
      if (e.code.startsWith('Shift')) body.keys.delete('Shift');
    };
    const release = () => {
      body.keys.clear();
      body.press = null;
      body.edging = false;
    };

    const turn = (dx: number, dy: number, rate: number) => {
      if (view.art) {
        const distance = Math.hypot(camera.position.x - view.art.x, camera.position.z - view.art.z);
        view.panX -= dx * 0.0015 * distance;
        view.panY += dy * 0.0015 * distance;
        return;
      }
      body.targetYaw -= dx * rate;
      body.targetPitch = clamp(body.targetPitch - dy * rate, -MAX_PITCH, MAX_PITCH);
      body.turned += Math.abs(dx * rate);
    };

    const track = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      body.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!exploring() || e.button === 1) return;
      track(e);
      const mouse = e.pointerType === 'mouse';
      body.press = { kind: e.button === 2 ? 'turn' : 'walk', mouse, moved: 0, since: performance.now(), followed: 0 };
      body.cursor = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone; its release is not coming either way.
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!exploring()) return;
      track(e);
      const from = body.cursor;
      body.cursor = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      // Coming back from a button or another window: nothing to compare with yet.
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!dx && !dy) return;
      const { press } = body;
      if (press) press.moved += Math.abs(dx) + Math.abs(dy);
      if (view.art) {
        if (press) turn(dx, dy, DRAG);
      } else if (e.pointerType !== 'mouse') {
        // Under a finger the room is dragged, like a photograph.
        if (press) turn(dx, dy, -DRAG);
      } else {
        body.pointedAt = performance.now();
        body.edging = true;
        // Up and down follow the cursor's height instead, so the horizon always comes back.
        if (press?.kind === 'turn') turn(dx, dy, SWING);
        else {
          const slow = body.aiming ? AIM : LOOK;
          const pace = Math.abs(dx) / Math.max(4, e.timeStamp - from.at);
          turn(dx, 0, slow + (FLICK - slow) * clamp((pace - 0.6) / 1.6, 0, 1));
        }
      }
    };
    const onPointerLeave = () => {
      body.cursor = null;
      body.edging = false;
    };
    const onPointerUp = (e: PointerEvent) => {
      const { press } = body;
      body.press = null;
      if (!press || press.kind === 'turn' || !exploring()) return;
      if (press.followed) {
        stop();
        return;
      }
      // A finger or a panning hand that travelled was dragging; a mouse click may slip a little.
      if (press.moved > 8 && (!press.mouse || view.art)) return;
      if (view.art) return focus(null);
      track(e);
      // Looked up now, not taken from the last frame: a tap arrives without any movement before it.
      const { aimed, spot } = look();
      // Until the mouse moves again, only the goal is marked and the view is left to the walk.
      body.edging = false;
      body.pointedAt = -Infinity;
      if (aimed) focus(aimed.photo.id);
      else if (spot) walkTo(spot);
    };
    const onContextMenu = (e: Event) => e.preventDefault();
    const onWheel = (e: WheelEvent) => {
      if (!view.art) return;
      e.preventDefault();
      view.zoom = clamp(view.zoom * Math.exp(-clamp(e.deltaY, -80, 80) * 0.0035), 1, MAX_ZOOM);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', release);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
  }, [artworks, body, camera, canvas, look, view, walkTo, walkable]);

  useFrame(({ clock }, frame) => {
    const dt = Math.min(frame, 0.05);
    const state = useMuseum.getState();
    camera.rotation.order = 'YXZ';

    if (view.art) {
      guide.cursor.visible = guide.goal.visible = false;
      const { art } = view;
      const outerW = art.w + 2 * art.border;
      const outerH = art.h + 2 * art.border;
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      // Leave room below for the plaque.
      const fit = Math.max(0.75, outerH / (2 * tan * 0.72), outerW / (2 * tan * camera.aspect * 0.85));
      // Never through the wall behind.
      const distance = Math.max(0.24, Math.min(fit, art.clear - 0.3) / view.zoom);
      const halfH = distance * tan;
      const limitX = Math.max(0, outerW / 2 - halfH * camera.aspect * 0.6);
      const limitY = Math.max(0, outerH / 2 - halfH * 0.6);
      view.panX = clamp(view.panX, -limitX, limitX);
      view.panY = clamp(view.panY, -limitY, limitY);

      const yaw = yawOf(art);
      const lower = (halfH * 0.16) / view.zoom ** 2;
      const slow = reducedMotion.matches ? 0.12 : view.settled ? 0.16 : 0.42;
      const nx = art.axis === 0 ? art.sign : 0;
      const nz = art.axis === 2 ? art.sign : 0;
      const tx = art.x + nx * distance + Math.cos(yaw) * view.panX;
      const tz = art.z + nz * distance - Math.sin(yaw) * view.panX;
      const ty = art.y + view.panY - lower;
      camera.position.set(view.x.update(tx, slow, dt), view.y.update(ty, slow, dt), view.z.update(tz, slow, dt));
      player.yaw = view.yaw.update(yaw, slow * 0.85, dt);
      player.pitch = view.pitch.update(0, slow * 0.85, dt);
      if (Math.hypot(tx - camera.position.x, ty - camera.position.y, tz - camera.position.z) < 0.03) view.settled = true;
      camera.rotation.set(player.pitch, player.yaw, 0);
      player.position.set(camera.position.x, EYE_HEIGHT, camera.position.z);
      return;
    }

    // --- Walking ---------------------------------------------------------
    const { keys } = body;
    let forward = 0;
    let right = 0;
    if (state.phase === 'exploring' && !state.mapOpen) {
      const held = new Set([...keys].map((k) => MOVES[k]));
      forward = Number(held.has('forward')) - Number(held.has('back'));
      right = Number(held.has('right')) - Number(held.has('left'));
      const { press } = body;
      const now = performance.now();
      if (press?.kind === 'walk' && press.mouse && now - press.since > HOLD && now - press.followed > 120) {
        const { aimed, spot } = look();
        // A photograph under the button waits for the click to finish.
        if (spot && !(aimed && !press.followed)) {
          press.followed = now;
          walkTo(spot);
        }
      }
      const { x } = body.pointer;
      const edge = body.aiming ? EDGE_AIMING : EDGE;
      if (body.edging && Math.abs(x) > edge) {
        const push = Math.min(1, (Math.abs(x) - edge) / (0.97 - edge));
        body.targetYaw -= Math.sign(x) * push * push * EDGE_SPEED * dt;
      }
      body.tilt = damp(body.tilt, body.pointer.y * TILT, 8, dt);
    } else {
      body.route = null;
    }
    const speed = (keys.has('Shift') ? BRISK : WALK) / Math.max(1, Math.hypot(forward, right));
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    // Quick to start, a touch slower to settle: weight without sluggishness.
    const grip = forward || right ? 9 : 7;
    let vx = (-sin * forward + cos * right) * speed;
    let vz = (-cos * forward - sin * right) * speed;

    const { route } = body;
    if (route) {
      const here = player.position;
      while (route.length && Math.hypot(route[0]!.x - here.x, route[0]!.z - here.z) < (route.length > 1 ? 0.3 : 0.08)) route.shift();
      const next = route[0];
      if (!next || body.stuck > 0.5) body.route = null;
      else {
        const leg = Math.hypot(next.x - here.x, next.z - here.z);
        const left = route.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - route[i - 1]!.x, p.z - route[i - 1]!.z) : sum), leg);
        // Longer ways are walked a little faster, and every one ends in a step rather than a halt.
        const pace = Math.min(keys.has('Shift') ? BRISK : clamp(WALK + (left - 5) * 0.2, WALK, BRISK), 0.25 + left * 2.6);
        vx = ((next.x - here.x) / leg) * pace;
        vz = ((next.z - here.z) / leg) * pace;
      }
    }
    if (body.steer) {
      const share = body.steer * (1 - Math.exp(-2.6 * dt));
      body.targetYaw += share;
      body.steer = Math.abs(body.steer) < 0.003 ? 0 : body.steer - share;
    }
    body.velocity.x = damp(body.velocity.x, vx, grip, dt);
    body.velocity.y = damp(body.velocity.y, vz, grip, dt);
    body.glide.multiplyScalar(Math.exp(-2.6 * dt));

    const before = { x: player.position.x, z: player.position.z };
    const after = walkable.move(before, (body.velocity.x + body.glide.x) * dt, (body.velocity.y + body.glide.y) * dt);
    player.position.x = after.x;
    player.position.z = after.z;
    const moved = Math.hypot(after.x - before.x, after.z - before.z);
    // Walking into a wall should not build up speed behind it.
    if (dt > 0) {
      if (after.x === before.x) body.velocity.x *= 0.5;
      if (after.z === before.z) body.velocity.y *= 0.5;
    }

    player.yaw = damp(player.yaw, body.targetYaw, 26, dt);
    player.pitch = damp(player.pitch, clamp(body.targetPitch + body.tilt, -MAX_PITCH, MAX_PITCH), 26, dt);

    const pace = dt > 0 ? moved / dt : 0;
    body.stuck = body.route && pace < 0.15 ? body.stuck + dt : 0;
    const step = Math.floor(body.stride);
    body.stride += moved / STRIDE;
    if (Math.floor(body.stride) !== step && pace > 0.6 && state.phase === 'exploring') sound.step(clamp(pace / BRISK, 0.45, 1));
    const sway = reducedMotion.matches ? 0 : clamp(pace / WALK, 0, 1.3);
    const bob = -Math.abs(Math.sin(body.stride * Math.PI)) * 0.022 * sway + 0.011 * sway;
    const side = Math.sin(body.stride * Math.PI) * 0.007 * sway;

    body.offset.multiplyScalar(Math.exp(-5 * dt));
    camera.position.set(
      player.position.x + body.offset.x + cos * side,
      EYE_HEIGHT + body.offset.y + bob,
      player.position.z + body.offset.z - sin * side,
    );
    const drift = state.phase === 'exploring' || reducedMotion.matches ? 0 : Math.sin(clock.elapsedTime * 0.22) * 0.035;
    camera.rotation.set(player.pitch, player.yaw + drift, 0);
    if (state.phase !== 'exploring') {
      return;
    }

    // --- What is within reach --------------------------------------------
    const { aimed, spot } = look();
    let near = aimed;
    if (!near) {
      let best = NEAR;
      for (const a of artworks) {
        const part = nearestPart(a, player.position);
        const dx = part.x - player.position.x;
        const dz = part.z - player.position.z;
        const d = Math.hypot(dx, dz);
        const inFront = (a.axis === 0 ? -dx : -dz) * a.sign > 0.2;
        if (d < best && inFront && (dx * -sin + dz * -cos) / d > 0.82) {
          best = d;
          near = a;
        }
      }
    }
    body.aiming = !!spot;
    const goal = body.route?.at(-1);
    guide.goal.visible = !!goal && !body.press?.followed;
    if (goal) Object.assign(guide.goal, { x: goal.x, z: goal.z });
    guide.cursor.visible = !!spot && !!body.cursor && !state.mapOpen && !forward && !right && performance.now() - body.pointedAt < MARK_IDLE;
    if (spot) Object.assign(guide.cursor, { x: spot.x, z: spot.z });
    body.travelled += moved;
    const patch: Partial<typeof state> = {};
    const nearId = near?.photo.id ?? null;
    if (nearId !== state.nearId) patch.nearId = nearId;
    if (!!aimed !== state.hovering) patch.hovering = !!aimed;
    const room = roomAt(building.rooms, player.position.x, player.position.z);
    if (room && room.id !== state.roomId) patch.roomId = room.id;
    if (!state.oriented && body.travelled > 4 && body.turned > 0.5) patch.oriented = true;
    if (Object.keys(patch).length) state.set(patch);
  }, -3);

  return null;
}
