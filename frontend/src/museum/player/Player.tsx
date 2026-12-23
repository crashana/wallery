import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Building } from '../building.ts';
import { EYE_HEIGHT, roomAt } from '../plan.ts';
import { yawOf } from '../scene/Artworks.tsx';
import { useMuseum } from '../store.ts';
import type { Artwork } from '../types.ts';
import { Walkable } from '../walkable.ts';
import { clamp, damp, Spring, wrapAngle } from './motion.ts';
import { Picker } from './picking.ts';
import { sound } from './sound.ts';
import { controls, player } from './state.ts';

const WALK = 2.5;
const BRISK = 4.6;
const STRIDE = 0.78;
const LOOK = 0.0019;
const DRAG = 0.0034;
const MAX_PITCH = 1.25;
const MAX_ZOOM = 5;
/** How far away a photograph can be opened by clicking it. */
const REACH = 16;
/** Standing this close in front of one offers it without aiming. */
const NEAR = 2.7;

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
    drag: null as { moved: number } | null,
  }).current;

  const view = useRef({
    art: null as Artwork | null,
    x: new Spring(), y: new Spring(), z: new Spring(), yaw: new Spring(), pitch: new Spring(),
    zoom: 1,
    panX: 0,
    panY: 0,
    settled: false,
  }).current;

  /** The photograph under the reticle or, with a free pointer, under the cursor. */
  const aimedAt = useMemo(() => {
    const ray = new THREE.Vector3();
    return (locked: boolean): Artwork | null => {
      camera.updateMatrixWorld();
      ray.set(locked ? 0 : body.pointer.x, locked ? 0 : body.pointer.y, 0.5);
      return picker.pick(camera.position, ray.unproject(camera).sub(camera.position).normalize(), REACH);
    };
  }, [body, camera, picker]);

  useEffect(() => {
    const { set } = useMuseum.getState();
    const exploring = () => useMuseum.getState().phase === 'exploring';

    const focus = (id: string | null) => {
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
        body.glide.set(previous.axis === 0 ? previous.sign : 0, previous.axis === 2 ? previous.sign : 0).multiplyScalar(1.7);
      }
      set({ focusId: art?.photo.id ?? null, ...(art && { nearId: null }) });
    };

    const neighbour = (step: 1 | -1) => {
      const index = artworks.findIndex((a) => a === view.art);
      if (index >= 0) focus(artworks[(index + step + artworks.length) % artworks.length]!.photo.id);
    };

    const lock = () => {
      // Rejected when the browser forbids it (embedded views, right after Esc); dragging still works.
      try {
        void Promise.resolve(canvas.requestPointerLock() as unknown).catch(() => {});
      } catch {
        // Older browsers throw instead.
      }
    };

    controls.focus = focus;
    controls.neighbour = neighbour;
    controls.lock = lock;
    controls.teleport = (x, z, yaw) => {
      if (view.art) focus(null);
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
        if (!mapOpen) document.exitPointerLock?.();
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
      body.drag = null;
    };

    const turn = (dx: number, dy: number, rate: number) => {
      if (view.art) {
        const distance = Math.hypot(camera.position.x - view.art.x, camera.position.z - view.art.z);
        view.panX += dx * 0.0011 * distance * (rate < 0 ? -1.4 : 1);
        view.panY -= dy * 0.0011 * distance * (rate < 0 ? -1.4 : 1);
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
      if (!exploring() || e.button !== 0) return;
      track(e);
      body.drag = { moved: 0 };
      if (document.pointerLockElement !== canvas) canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!exploring()) return;
      track(e);
      // Some browsers report one huge jump when the pointer lock starts.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      if (body.drag) body.drag.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      if (document.pointerLockElement === canvas) turn(e.movementX, e.movementY, LOOK);
      // Without the lock, the room is dragged, like a photograph under the hand.
      else if (body.drag) turn(e.movementX, e.movementY, -DRAG);
    };
    const onPointerUp = () => {
      const drag = body.drag;
      body.drag = null;
      if (!drag || !exploring() || drag.moved > 6) return;
      const { focusId, nearId } = useMuseum.getState();
      if (focusId) return focus(null);
      const locked = document.pointerLockElement === canvas;
      // Looked up now, not taken from the last frame: a click can arrive without any movement before it.
      const target = locked ? nearId : aimedAt(false)?.photo.id;
      if (target) focus(target);
      else if (!locked) lock();
    };
    const onWheel = (e: WheelEvent) => {
      if (!view.art) return;
      e.preventDefault();
      view.zoom = clamp(view.zoom * Math.exp(-clamp(e.deltaY, -80, 80) * 0.0035), 1, MAX_ZOOM);
    };
    const onLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      set({ locked });
      // Esc releases the pointer before any key event arrives; treat it as stepping back too.
      if (!locked && view.art && !useMuseum.getState().mapOpen) focus(null);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('pointerlockchange', onLockChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', release);
      canvas.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerlockchange', onLockChange);
    };
  }, [aimedAt, artworks, body, camera, canvas, view, walkable]);

  useFrame(({ clock }, frame) => {
    const dt = Math.min(frame, 0.05);
    const state = useMuseum.getState();
    camera.rotation.order = 'YXZ';

    if (view.art) {
      const { art } = view;
      const outerW = art.w + 2 * art.border;
      const outerH = art.h + 2 * art.border;
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      // Leave room below for the plaque.
      const fit = Math.max(0.75, outerH / (2 * tan * 0.72), outerW / (2 * tan * camera.aspect * 0.85));
      const distance = Math.max(0.24, fit / view.zoom);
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
    }
    const speed = (keys.has('Shift') ? BRISK : WALK) / Math.max(1, Math.hypot(forward, right));
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    // Quick to start, a touch slower to settle: weight without sluggishness.
    const grip = forward || right ? 9 : 7;
    body.velocity.x = damp(body.velocity.x, (-sin * forward + cos * right) * speed, grip, dt);
    body.velocity.y = damp(body.velocity.y, (-cos * forward - sin * right) * speed, grip, dt);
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
    player.pitch = damp(player.pitch, body.targetPitch, 26, dt);

    const pace = dt > 0 ? moved / dt : 0;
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
    const idle = state.phase === 'exploring' || reducedMotion.matches ? 0 : Math.sin(clock.elapsedTime * 0.22) * 0.035;
    camera.rotation.set(player.pitch, player.yaw + idle, 0);
    if (state.phase !== 'exploring') return;

    // --- What is within reach --------------------------------------------
    const aimed = aimedAt(state.locked);
    let near = aimed;
    if (!near) {
      let best = NEAR;
      for (const a of artworks) {
        const dx = a.x - player.position.x;
        const dz = a.z - player.position.z;
        const d = Math.hypot(dx, dz);
        const inFront = (a.axis === 0 ? -dx : -dz) * a.sign > 0.2;
        if (d < best && inFront && (dx * -sin + dz * -cos) / d > 0.82) {
          best = d;
          near = a;
        }
      }
    }
    body.travelled += moved;
    const patch: Partial<typeof state> = {};
    const nearId = near?.photo.id ?? null;
    if (nearId !== state.nearId) patch.nearId = nearId;
    if (!!aimed !== state.hovering) patch.hovering = !!aimed;
    const room = roomAt(player.position.x, player.position.z);
    if (room && room.id !== state.roomId) patch.roomId = room.id;
    if (!state.oriented && body.travelled > 4 && body.turned > 0.5) patch.oriented = true;
    if (Object.keys(patch).length) state.set(patch);
  }, -3);

  return null;
}
