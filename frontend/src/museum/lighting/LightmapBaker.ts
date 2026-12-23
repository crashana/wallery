import * as THREE from 'three';
import { solidPieces, type Surface } from '../building.ts';
import { atlasUv, packAtlas, type Atlas } from './atlas.ts';
import { ALBEDO } from './palette.ts';
import type { Spot } from './spots.ts';

/**
 * Computes the gallery's lighting on the visitor's GPU, once, during loading.
 *
 * Each lightmap texel first gathers direct light from the picture lights (with
 * soft shadows), then fires cosine-weighted rays into the building. A ray that
 * hits a surface reads the light already stored there, so repeating the gather
 * adds one bounce per stage. The result is real global illumination that costs a
 * single texture read per pixel afterwards, however many lamps there are.
 *
 * Work is cut into small passes and paced by GPU fences, so the page stays
 * responsive and slow GPUs simply stop earlier with a slightly rougher result.
 */

const RAYS_PER_PASS = 2;
const DIRECT_PASSES = 10;
/** Gather passes per bounce; the last stage is the one that is kept. */
const STAGES = [14, 16, 24, 110];
const MAX_BATCH = 24;

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uRects;   // four rows per solid piece, see packRects()
uniform sampler2D uZones;   // two rows per room or doorway: min + first rect, max + rect count
uniform int uZoneCount;

flat in vec4 vChart;        // x, y, width, height in texels
flat in vec4 vPlane;        // axis, sign, d, zone
flat in vec4 vExtent;       // u0, v0, u1, v1

const float PI = 3.14159265359;

vec3 toWorld(int axis, float d, vec2 uv) {
  if (axis == 0) return vec3(d, uv.y, uv.x);
  if (axis == 1) return vec3(uv.x, d, uv.y);
  return vec3(uv.x, uv.y, d);
}

vec2 toPlane(int axis, vec3 p) {
  if (axis == 0) return p.zy;
  if (axis == 1) return p.xz;
  return p.xy;
}

vec3 texelPosition() {
  vec2 t = (gl_FragCoord.xy - vChart.xy - 0.5) / (vChart.zw - 1.0);
  vec2 inset = min(vec2(0.006), (vExtent.zw - vExtent.xy) * 0.25);
  vec2 uv = clamp(mix(vExtent.xy, vExtent.zw, t), vExtent.xy + inset, vExtent.zw - inset);
  return toWorld(int(vPlane.x), vPlane.z, uv);
}

vec3 texelNormal() {
  vec3 n = vec3(0.0);
  n[int(vPlane.x)] = vPlane.y;
  return n;
}

uvec3 pcg(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

// A different low-discrepancy sequence for every texel.
vec2 sequence(int index, uint salt) {
  vec2 offset = vec2(pcg(uvec3(uvec2(gl_FragCoord.xy), salt)).xy) / 4294967296.0;
  return fract(offset + float(index) * vec2(0.7548776662466927, 0.5698402909980532));
}

/**
 * Nearest solid piece along the ray, or -1. The texel's own room comes first; its
 * hit is nearly always the nearest, which rules every other room out by its box.
 */
int trace(vec3 ro, vec3 rd, float limit, out vec3 hit, out bool front) {
  float best = limit;
  int found = -1;
  front = true;
  int own = int(vPlane.w);
  // Keeps the reciprocal finite for rays that run parallel to a wall.
  vec3 inverse = 1.0 / mix(rd, vec3(1e-7), lessThan(abs(rd), vec3(1e-7)));
  for (int k = 0; k < uZoneCount; k++) {
    int zone = k == 0 ? own : k <= own ? k - 1 : k;
    vec4 low = texelFetch(uZones, ivec2(zone, 0), 0);
    vec4 high = texelFetch(uZones, ivec2(zone, 1), 0);
    vec3 a0 = (low.xyz - ro) * inverse;
    vec3 a1 = (high.xyz - ro) * inverse;
    vec3 near = min(a0, a1);
    vec3 far = max(a0, a1);
    float enter = max(max(near.x, near.y), near.z);
    float leave = min(min(far.x, far.y), far.z);
    if (leave < max(enter, 0.0) || enter > best) continue;
    int last = int(low.w) + int(high.w);
    for (int i = int(low.w); i < last; i++) {
      vec4 a = texelFetch(uRects, ivec2(i, 0), 0);
      int axis = int(abs(a.x)) - 1;
      float t = (a.y - ro[axis]) * inverse[axis];
      if (!(t > 1e-4 && t < best)) continue;
      vec2 uv = toPlane(axis, ro + rd * t);
      vec4 b = texelFetch(uRects, ivec2(i, 1), 0);
      if (uv.x < a.z || uv.y < a.w || uv.x > b.x || uv.y > b.y) continue;
      best = t;
      found = i;
      front = rd[axis] * a.x < 0.0;
    }
  }
  hit = ro + rd * best;
  return found;
}
`;

const VERTEX = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aChart;
in vec4 aPlane;
in vec4 aExtent;
uniform vec2 uAtlas;
flat out vec4 vChart;
flat out vec4 vPlane;
flat out vec4 vExtent;
void main() {
  vChart = aChart;
  vPlane = aPlane;
  vExtent = aExtent;
  gl_Position = vec4((aChart.xy + position.xy * aChart.zw) / uAtlas * 2.0 - 1.0, 0.0, 1.0);
}`;

const DIRECT = /* glsl */ `${COMMON}
uniform sampler2D uSpots;
uniform sampler2D uPrevious;
uniform int uSpotCount;
uniform int uPass;
out vec4 outColor;

void main() {
  vec3 p = texelPosition();
  vec3 n = texelNormal();
  vec3 light = vec3(0.0);
  for (int i = 0; i < uSpotCount; i++) {
    vec4 a = texelFetch(uSpots, ivec2(i, 0), 0); // position, power
    vec4 b = texelFetch(uSpots, ivec2(i, 1), 0); // direction, cosOuter
    vec3 toLamp = a.xyz - p;
    float facing = dot(n, toLamp);
    if (facing <= 0.0) continue;
    float d = length(toLamp);
    float cone = -dot(toLamp, b.xyz) / d;
    if (cone <= b.w) continue;
    vec4 c = texelFetch(uSpots, ivec2(i, 2), 0); // cosInner, colour
    float cosInner = c.x;
    float edge = clamp((cone - b.w) / (cosInner - b.w), 0.0, 1.0);
    edge = edge * edge * (3.0 - 2.0 * edge);
    // The lamp is a small disc rather than a point, which is what softens shadows.
    vec2 xi = sequence(uPass, uint(i) + 7u);
    vec3 jitter = vec3(xi.x - 0.5, fract(xi.x * 7.0 + xi.y) - 0.5, xi.y - 0.5) * 0.11;
    vec3 origin = p + n * 0.004;
    vec3 ray = a.xyz + jitter - origin;
    vec3 hit;
    bool front;
    if (trace(origin, normalize(ray), length(ray) - 0.08, hit, front) >= 0) continue;
    light += c.yzw * a.w * edge * edge * facing / (d * d * d);
  }
  vec3 previous = texelFetch(uPrevious, ivec2(gl_FragCoord.xy), 0).rgb;
  outColor = vec4(mix(previous, light, 1.0 / float(uPass + 1)), 1.0);
}`;

const GATHER = /* glsl */ `${COMMON}
uniform sampler2D uPrevious;
uniform sampler2D uLight;    // direct + everything gathered in earlier stages
uniform int uPass;
uniform uint uStage;
out vec4 outColor;

void main() {
  vec3 p = texelPosition();
  vec3 n = texelNormal();
  int axis = int(vPlane.x);
  vec3 t = axis == 0 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 b = cross(n, t);
  vec3 sum = vec3(0.0);
  float valid = 0.0;
  for (int s = 0; s < ${RAYS_PER_PASS}; s++) {
    vec2 xi = sequence(uPass * ${RAYS_PER_PASS} + s, uStage + 91u);
    float r = sqrt(xi.x);
    float phi = 2.0 * PI * xi.y;
    vec3 rd = normalize(t * (r * cos(phi)) + b * (r * sin(phi)) + n * sqrt(max(1e-4, 1.0 - xi.x)));
    vec3 hit;
    bool front;
    int i = trace(p + n * 0.002, rd, 200.0, hit, front);
    if (i < 0) { valid += 1.0; continue; }
    // Seeing the back of a surface means this texel is buried, e.g. under a free-standing wall.
    if (!front) continue;
    valid += 1.0;
    vec4 m = texelFetch(uRects, ivec2(i, 3), 0);
    if (m.w > 0.5) { sum += m.rgb; continue; } // a skylight: its own light
    vec4 a = texelFetch(uRects, ivec2(i, 0), 0);
    vec4 k = texelFetch(uRects, ivec2(i, 2), 0);
    vec2 uv = toPlane(int(abs(a.x)) - 1, hit);
    sum += m.rgb * texture(uLight, k.xy + uv * k.zw).rgb;
  }
  vec4 previous = texelFetch(uPrevious, ivec2(gl_FragCoord.xy), 0);
  outColor = mix(previous, vec4(sum, valid) / float(${RAYS_PER_PASS}), 1.0 / float(uPass + 1));
}`;

/** Smooths leftover noise inside each chart and fills buried texels from valid neighbours. */
const FILTER = /* glsl */ `${COMMON}
uniform sampler2D uSource;
uniform sampler2D uDirect;
uniform int uStep;
uniform bool uCombine;
out vec4 outColor;

void main() {
  ivec2 low = ivec2(vChart.xy);
  ivec2 high = low + ivec2(vChart.zw) - 1;
  ivec2 here = ivec2(gl_FragCoord.xy);
  vec4 sum = vec4(0.0);
  vec4 direct = vec4(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    ivec2 q = here + ivec2(x, y) * uStep;
    if (any(lessThan(q, low)) || any(greaterThan(q, high))) continue;
    vec4 c = texelFetch(uSource, q, 0);
    float w = exp(-float(x * x + y * y) * 0.32) * step(0.5, c.a);
    // Normalised by validity: a half-buried texel has gathered only part of its light.
    sum += vec4(c.rgb / max(c.a, 0.5), 1.0) * w;
    if (uCombine) direct += vec4(texelFetch(uDirect, q, 0).rgb, 1.0) * w;
  }
  vec3 color = sum.w > 0.0 ? sum.rgb / sum.w : vec3(0.0);
  bool buried = texelFetch(uSource, here, 0).a < 0.5;
  if (uCombine) color += buried ? (direct.w > 0.0 ? direct.rgb / direct.w : vec3(0.0)) : texelFetch(uDirect, here, 0).rgb;
  outColor = vec4(color, sum.w > 0.0 ? 1.0 : 0.0);
}`;

function target(atlas: Atlas, type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(atlas.width, atlas.height, {
    type, format: THREE.RGBAFormat, magFilter: filter, minFilter: filter, depthBuffer: false, generateMipmaps: false,
  });
}

function dataTexture(rows: number[][][]): THREE.DataTexture {
  const width = Math.max(1, rows.length);
  const height = rows[0]?.length ?? 1;
  const data = new Float32Array(width * height * 4);
  rows.forEach((item, x) => item.forEach((texel, y) => data.set(texel, (y * width + x) * 4)));
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

function packRects(surfaces: Surface[], atlas: Atlas): THREE.DataTexture {
  return dataTexture(
    surfaces.flatMap((s, index) => {
      const [x0, y0] = atlasUv(atlas, index, s, s.u0, s.v0);
      const [x1, y1] = atlasUv(atlas, index, s, s.u1, s.v1);
      const su = (x1 - x0) / (s.u1 - s.u0);
      const sv = (y1 - y0) / (s.v1 - s.v0);
      return solidPieces(s).map((p) => [
        [(s.axis + 1) * s.sign, s.d, p.u0, p.v0],
        [p.u1, p.v1, 0, 0],
        [x0 - s.u0 * su, y0 - s.v0 * sv, su, sv],
        s.glow ? [...s.glow.light, 1] : [...ALBEDO[s.material], 0],
      ]);
    }),
  );
}

/** Bounding box and rect range of every zone. Relies on surfaces being listed zone by zone. */
function packZones(surfaces: Surface[]): THREE.DataTexture {
  const zones: { box: THREE.Box3; first: number; count: number }[] = [];
  let index = 0;
  for (const s of surfaces) {
    const zone = (zones[s.zone - 1] ??= { box: new THREE.Box3(), first: index, count: 0 });
    for (const p of solidPieces(s)) {
      for (const [u, v] of [[p.u0, p.v0], [p.u1, p.v1]] as const) {
        zone.box.expandByPoint(s.axis === 0 ? new THREE.Vector3(s.d, v, u) : s.axis === 1 ? new THREE.Vector3(u, s.d, v) : new THREE.Vector3(u, v, s.d));
      }
      zone.count++;
      index++;
    }
  }
  return dataTexture(
    zones.map(({ box, first, count }) => {
      box.expandByScalar(0.001);
      return [[box.min.x, box.min.y, box.min.z, first], [box.max.x, box.max.y, box.max.z, count]];
    }),
  );
}

export class LightmapBaker {
  readonly atlas: Atlas;
  /** Irradiance divided by π: multiply by a surface's reflectance to get its colour. */
  readonly result: THREE.WebGLRenderTarget;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly mesh: THREE.Mesh;
  private readonly materials: Record<'direct' | 'gather' | 'filter', THREE.RawShaderMaterial>;
  private readonly disposables: { dispose(): void }[] = [];
  private direct: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private gathered: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly jobs: (() => void)[] = [];
  private readonly total: number;
  /** GPU time spent so far. Wall-clock time would punish a throttled background tab. */
  private spent = 0;
  private readonly timeLimit: number;
  private fence: WebGLSync | null = null;
  private submitted = 0;
  private batch = 2;
  /** Frames since the last batch was handed to the GPU. */
  private waited = 0;

  constructor(renderer: THREE.WebGLRenderer, surfaces: Surface[], spots: Spot[], timeLimitMs = 9000) {
    this.renderer = renderer;
    this.timeLimit = timeLimitMs;
    this.atlas = packAtlas(surfaces);
    const { atlas } = this;

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0], 3));
    const instanced = (size: number, values: number[]) => new THREE.InstancedBufferAttribute(new Float32Array(values), size);
    geometry.setAttribute('aChart', instanced(4, atlas.charts.flatMap((c) => [c.x, c.y, c.w, c.h])));
    geometry.setAttribute('aPlane', instanced(4, surfaces.flatMap((s) => [s.axis, s.sign, s.d, s.zone - 1])));
    geometry.setAttribute('aExtent', instanced(4, surfaces.flatMap((s) => [s.u0, s.v0, s.u1, s.v1])));
    geometry.instanceCount = surfaces.length;

    const rects = packRects(surfaces, atlas);
    const zones = packZones(surfaces);
    const lamps = dataTexture(spots.map((s) => [[...s.position, s.power], [...s.direction, s.cosOuter], [s.cosInner, ...s.color]]));
    const shared = {
      uRects: { value: rects },
      uZones: { value: zones },
      uZoneCount: { value: zones.image.width },
      uAtlas: { value: new THREE.Vector2(atlas.width, atlas.height) },
    };
    const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader,
        uniforms: { ...shared, ...uniforms },
        depthTest: false, depthWrite: false, blending: THREE.NoBlending, side: THREE.DoubleSide,
      });

    this.direct = [target(atlas, THREE.FloatType, THREE.NearestFilter), target(atlas, THREE.FloatType, THREE.NearestFilter)];
    this.gathered = [target(atlas, THREE.FloatType, THREE.NearestFilter), target(atlas, THREE.FloatType, THREE.NearestFilter)];
    this.result = target(atlas, THREE.HalfFloatType, THREE.LinearFilter);
    this.materials = {
      direct: material(DIRECT, {
        uSpots: { value: lamps }, uSpotCount: { value: spots.length }, uPrevious: { value: null },
        uPass: { value: 0 },
      }),
      gather: material(GATHER, {
        uPrevious: { value: null }, uLight: { value: this.result.texture },
        uPass: { value: 0 }, uStage: { value: 0 },
      }),
      filter: material(FILTER, {
        uSource: { value: null }, uDirect: { value: null }, uStep: { value: 1 }, uCombine: { value: false },
      }),
    };
    this.mesh = new THREE.Mesh(geometry, this.materials.direct);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.disposables.push(geometry, rects, zones, lamps, ...Object.values(this.materials), ...this.direct, ...this.gathered);

    for (let i = 0; i < DIRECT_PASSES; i++) this.jobs.push(() => this.directPass(i));
    this.jobs.push(() => this.seed());
    STAGES.forEach((passes, stage) => {
      for (let i = 0; i < passes; i++) this.jobs.push(() => this.gatherPass(stage, i));
      this.jobs.push(() => this.combine());
    });
    this.total = this.jobs.length;
  }

  get progress(): number {
    return 1 - this.jobs.length / this.total;
  }

  /** Call once per frame. Returns true when the lightmap is final. */
  step(): boolean {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.fence) {
      this.waited++;
      if (gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
      gl.deleteSync(this.fence);
      this.fence = null;
      this.spent += Math.min(performance.now() - this.submitted, 150);
      // Counted in frames, not milliseconds: even an idle GPU reports back no sooner than the next one.
      if (this.waited <= 2) this.batch = Math.min(MAX_BATCH, Math.ceil(this.batch * 1.5));
      else if (this.waited > 4) this.batch = Math.max(1, this.batch >> 1);
      this.waited = 0;
      if (!this.jobs.length) return true;
    }
    // Out of time: every pass leaves a usable average, so skip ahead to the final filter.
    if (this.spent > this.timeLimit && this.jobs.length > 1) this.jobs.splice(0, this.jobs.length - 1);

    this.submitted = performance.now();
    for (let i = 0; i < this.batch && this.jobs.length; i++) this.jobs.shift()!();
    this.renderer.setRenderTarget(null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return false;
  }

  /** Frees everything except the finished lightmap. */
  dispose(): void {
    for (const item of this.disposables) item.dispose();
  }

  private draw(kind: keyof LightmapBaker['materials'], into: THREE.WebGLRenderTarget, uniforms: Record<string, unknown>): void {
    const material = this.materials[kind];
    for (const [name, value] of Object.entries(uniforms)) material.uniforms[name]!.value = value;
    this.mesh.material = material;
    this.renderer.setRenderTarget(into);
    this.renderer.render(this.scene, this.camera);
  }

  private directPass(pass: number): void {
    this.draw('direct', this.direct[1], { uPrevious: this.direct[0].texture, uPass: pass });
    this.direct.reverse();
  }

  /** Before any bounce, the only light in the building is the picture lights'. */
  private seed(): void {
    this.draw('filter', this.result, { uSource: this.direct[0].texture, uDirect: this.direct[0].texture, uStep: 1, uCombine: false });
  }

  private gatherPass(stage: number, pass: number): void {
    this.draw('gather', this.gathered[1], { uPrevious: this.gathered[0].texture, uPass: pass, uStage: stage });
    this.gathered.reverse();
  }

  private combine(): void {
    this.draw('filter', this.gathered[1], { uSource: this.gathered[0].texture, uStep: 1, uCombine: false });
    this.draw('filter', this.result, {
      uSource: this.gathered[1].texture, uDirect: this.direct[0].texture, uStep: 2, uCombine: true,
    });
  }
}
