import * as THREE from 'three';

/**
 * The building's surface textures, drawn once on the GPU as seamless tiles. That
 * keeps the download small and lets grain, tone and relief be tuned in one place.
 */
const NOISE = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;

uvec2 pcg2(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  return v ^ (v >> 16u);
}
vec2 hash(ivec2 p, ivec2 period, uint salt) {
  p = ((p % period) + period) % period;
  return vec2(pcg2(uvec2(p) + salt * 7919u)) / 4294967296.0;
}
float noise(vec2 uv, ivec2 period, uint salt) {
  vec2 p = uv * vec2(period);
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash(i, period, salt).x, b = hash(i + ivec2(1, 0), period, salt).x;
  float c = hash(i + ivec2(0, 1), period, salt).x, d = hash(i + ivec2(1, 1), period, salt).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 uv, ivec2 period, int octaves, uint salt) {
  float sum = 0.0, amp = 0.5, total = 0.0;
  for (int i = 0; i < octaves; i++) {
    sum += amp * noise(uv, period, salt + uint(i));
    total += amp;
    amp *= 0.52;
    period *= 2;
  }
  return sum / total;
}
vec2 hash(ivec2 p, int period, uint salt) { return hash(p, ivec2(period), salt); }
float fbm(vec2 uv, int period, int octaves, uint salt) { return fbm(uv, ivec2(period), octaves, salt); }
`;

/** R plaster tone · G plaster relief · B concrete tone · A concrete pores. Mid-grey is neutral. */
const WALL = /* glsl */ `${NOISE}
float plaster(vec2 uv) {
  // Broad trowel strokes under a fine sanded grain.
  float warp = fbm(uv, 5, 3, 3u) * 0.05;
  return fbm(uv + warp, 9, 5, 11u) * 0.8 + fbm(uv, 170, 2, 23u) * 0.05;
}
void main() {
  float e = 1.0 / 1024.0;
  float tone = fbm(vUv + fbm(vUv, 4, 3, 41u) * 0.12, 3, 5, 5u);
  // Light falls from above, so the vertical slope of the surface is what reads as relief.
  float relief = (plaster(vUv - vec2(0.0, e)) - plaster(vUv + vec2(0.0, e))) * 9.0;

  float cloud = fbm(vUv + fbm(vUv, 3, 4, 61u) * 0.2, 4, 6, 71u);
  float run = fbm(vec2(vUv.x, vUv.y * 0.5), 26, 3, 83u);
  float concrete = cloud * 0.72 + run * 0.2 + fbm(vUv, 220, 2, 97u) * 0.18;

  float pores = 1.0;
  for (int layer = 0; layer < 2; layer++) {
    int period = layer == 0 ? 60 : 130;
    vec2 p = vUv * float(period);
    ivec2 cell = ivec2(floor(p));
    vec2 h = hash(cell, period, 131u + uint(layer));
    vec2 k = hash(cell, period, 151u + uint(layer));
    if (k.x > 0.8) pores = min(pores, smoothstep(0.35, 1.0, length(fract(p) - 0.25 - h * 0.5) / (0.04 + 0.13 * k.y)));
  }
  outColor = vec4(tone, 0.5 + relief, concrete, pores);
}`;

/** R wood, growing upwards · G rust · B layers of travertine, lying flat · A its pits. */
const GRAIN = /* glsl */ `${NOISE}
void main() {
  // The contours of a stretched field look like growth rings. Fine fibres run over them.
  float field = fbm(vUv + vec2(fbm(vUv, ivec2(3, 2), 2, 5u) * 0.07, 0.0), ivec2(4, 1), 3, 13u);
  float rings = 0.5 + 0.5 * sin(field * 80.0);
  float fibre = fbm(vUv, ivec2(170, 4), 3, 29u);
  float wood = 0.5 + (rings - 0.5) * 0.34 + (fibre - 0.5) * 0.9 + (field - 0.5) * 0.5;

  float cloud = fbm(vUv + fbm(vUv, 4, 4, 43u) * 0.25, 6, 6, 59u);
  float runs = fbm(vUv, ivec2(38, 3), 3, 67u);
  float rust = 0.5 + (cloud - 0.5) * 1.1 + (runs - 0.5) * 0.35 + (fbm(vUv, 190, 2, 73u) - 0.5) * 0.5;

  float layers = fbm(vUv + vec2(0.0, fbm(vUv, ivec2(3, 2), 3, 79u) * 0.09), ivec2(2, 15), 5, 83u);
  float pits = 1.0;
  for (int i = 0; i < 2; i++) {
    ivec2 period = i == 0 ? ivec2(26, 74) : ivec2(60, 150);
    vec2 p = vUv * vec2(period);
    ivec2 cell = ivec2(floor(p));
    vec2 h = hash(cell, period, 101u + uint(i));
    vec2 k = hash(cell, period, 113u + uint(i));
    // They gather in the softer layers.
    if (k.x > 0.55 + 0.5 * layers) pits = min(pits, smoothstep(0.5, 1.0, length((fract(p) - 0.3 - h * 0.4) * vec2(1.0, 1.5)) / (0.1 + 0.24 * k.y)));
  }
  outColor = vec4(wood, rust, layers, pits);
}`;

/** RGB: square root of the reflectance multiplier (÷2) · A: polish. */
const FLOOR = /* glsl */ `${NOISE}
void main() {
  // Ground aggregate: street asphalt, honed and sealed.
  vec3 color = vec3(0.8 + 0.12 * fbm(vUv, 90, 3, 7u));
  float polish = 0.82 + 0.1 * fbm(vUv, 14, 4, 17u);
  for (int layer = 0; layer < 3; layer++) {
    int period = layer == 0 ? 210 : layer == 1 ? 120 : 64;
    vec2 p = vUv * float(period);
    ivec2 base = ivec2(floor(p));
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 c = base + ivec2(x, y);
      vec2 h = hash(c, period, 31u + uint(layer));
      vec2 k = hash(c, period, 53u + uint(layer));
      vec2 m = hash(c, period, 79u + uint(layer));
      if (m.x > (layer == 2 ? 0.34 : 0.72)) continue;
      vec2 d = p - vec2(c) - h;
      float angle = m.y * 6.283;
      d = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * d;
      // Broken, not round: the distance bends with direction.
      float bend = 1.0 + 0.22 * sin(atan(d.y, d.x) * 3.0 + k.x * 9.0) + 0.12 * sin(atan(d.y, d.x) * 5.0 + k.y * 7.0);
      float edge = length(d * vec2(1.0, 1.0 + k.x * 0.7)) * bend - (0.16 + 0.2 * k.y);
      float stone = 1.0 - smoothstep(-0.03, 0.05, edge);
      float tone = 0.55 + 0.85 * k.x * k.x + (k.y > 0.95 ? 0.5 : 0.0);
      vec3 tint = mix(vec3(1.0), m.y > 0.7 ? vec3(1.08, 0.99, 0.88) : vec3(0.97, 1.0, 1.03), 0.8);
      color = mix(color, tone * tint, stone * 0.85);
      polish = mix(polish, 1.0, stone * 0.6);
    }
  }
  outColor = vec4(sqrt(color / 2.0), polish);
}`;

const VERTEX = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export interface SurfaceTextures {
  wall: THREE.Texture;
  grain: THREE.Texture;
  floor: THREE.Texture;
}

export function drawSurfaceTextures(renderer: THREE.WebGLRenderer): SurfaceTextures {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const camera = new THREE.Camera();
  const draw = (fragmentShader: string): THREE.Texture => {
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    const target = new THREE.WebGLRenderTarget(1024, 1024, {
      depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    material.dispose();
    return target.texture;
  };
  const textures = { wall: draw(WALL), grain: draw(GRAIN), floor: draw(FLOOR) };
  geometry.dispose();
  return textures;
}
