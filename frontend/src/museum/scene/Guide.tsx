import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { clamp, damp } from '../player/motion.ts';
import { guide, player, type Mark } from '../player/state.ts';

const VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
uniform float uGoal;
varying vec2 vAt;

float ring(float r, float radius, float width) {
  float soft = fwidth(r);
  return 1.0 - smoothstep(width - soft, width + soft, abs(r - radius));
}

void main() {
  float r = length(vAt);
  float soft = fwidth(r);
  float dot_ = 1.0 - smoothstep(0.05 - soft, 0.05 + soft, r);
  // Under the cursor: a ring and its centre. Where the visitor is going: rings closing in on the spot.
  float cursor = max(ring(r, 0.2, 0.018), dot_);
  float phase = fract(uTime * 0.9);
  float closing = ring(r, mix(0.46, 0.2, phase), 0.02) * smoothstep(0.0, 0.35, phase);
  float mark = mix(cursor, max(max(ring(r, 0.2, 0.028), dot_), closing * 0.75), uGoal);
  // A dark edge keeps it readable on pale stone.
  float edge = max(ring(r, 0.2, 0.05), 1.0 - smoothstep(0.08, 0.1, r)) * 0.3;
  float alpha = max(mark, edge);
  gl_FragColor = vec4(uColor * (mark / max(alpha, 1e-3)), uOpacity * alpha);
  #include <colorspace_fragment>
}`;

const still = window.matchMedia('(prefers-reduced-motion: reduce)');

function FloorMark({ mark, goal }: { mark: Mark; goal: boolean }) {
  const mesh = useRef<THREE.Mesh>(null);
  // Faces up only, so the floor's reflection never shows it.
  const geometry = useMemo(() => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), []);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        uniforms: {
          uColor: { value: new THREE.Color('#f2b705') }, uOpacity: { value: 0 }, uTime: { value: 0 }, uGoal: { value: goal ? 1 : 0 },
        },
      }),
    [goal],
  );

  useFrame(({ clock }, frame) => {
    const m = mesh.current;
    if (!m) return;
    const opacity = material.uniforms.uOpacity!;
    // Off the floor there is nowhere to go: the mark under the cursor is gone at once.
    opacity.value = !goal && !mark.visible ? 0 : damp(opacity.value, mark.visible ? 1 : 0, mark.visible ? 20 : 9, Math.min(frame, 0.05));
    m.visible = opacity.value > 0.01;
    material.uniforms.uTime!.value = still.matches ? 0.99 : clock.elapsedTime;
    if (!m.visible) return;
    // Exactly at the spot: no easing, or it would trail behind the cursor.
    m.position.set(mark.x, 0.008, mark.z);
    const dx = mark.x - player.position.x;
    const dz = mark.z - player.position.z;
    const distance = Math.hypot(dx, dz);
    // Seen at a slant from afar, a floor marking has to be stretched to read, as on a road.
    const size = clamp(distance / 6.4, 0.5, 2.1);
    if (distance > 0.3) m.rotation.y = Math.atan2(-dx, -dz);
    m.scale.set(size, 1, size * clamp(distance / 3.5, 1, 2.4));
  }, -1.5);

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={2} />;
}

/** The spot under the cursor, and the spot the visitor is walking to. */
export function Guide() {
  return (
    <>
      <FloorMark mark={guide.cursor} goal={false} />
      <FloorMark mark={guide.goal} goal />
    </>
  );
}
