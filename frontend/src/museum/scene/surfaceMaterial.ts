import * as THREE from 'three';
import { ALBEDO, MATERIAL_INDEX } from '../lighting/palette.ts';
import type { SurfaceTextures } from '../textures/procedural.ts';

const VERTEX = /* glsl */ `
attribute vec2 planeUv;
attribute vec2 lightUv;
attribute float materialId;
attribute vec3 glow;
varying vec3 vGlow;
varying vec2 vPlane;
varying vec2 vLight;
varying vec3 vNormalW;
varying vec3 vWorld;
varying float vMaterial;
#ifdef FLOOR
uniform mat4 uMirror;
varying vec4 vMirror;
varying float vDepth;
#endif
void main() {
  vPlane = planeUv;
  vLight = lightUv;
  vNormalW = normal;
  vWorld = position;
  vMaterial = materialId;
  vGlow = glow;
  vec4 view = viewMatrix * vec4(position, 1.0);
  #ifdef FLOOR
  vMirror = uMirror * vec4(position, 1.0);
  vDepth = -view.z;
  #endif
  gl_Position = projectionMatrix * view;
}`;

const SHARED = /* glsl */ `
#include <common>
uniform sampler2D uLightmap;
varying vec2 vPlane;
varying vec2 vLight;
varying vec3 vNormalW;
varying vec3 vWorld;
varying float vMaterial;

// Breaks up banding: these walls are nothing but slow gradients.
float dither() {
  return (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
// A line at multiples of the period, antialiased by its own footprint.
float joint(float x, float period, float width) {
  float d = abs(fract(x / period - 0.5) - 0.5) * period;
  float w = fwidth(x);
  return (1.0 - smoothstep(width * 0.5, width * 0.5 + w * 1.5, d)) * min(1.0, width / max(w, 1e-5));
}
`;

const BUILDING = /* glsl */ `${SHARED}
uniform sampler2D uTexture;
uniform sampler2D uGrain;
uniform vec3 uAlbedo[MATERIALS];
varying vec3 vGlow;

float own(vec2 cell) {
  return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
}
// Every brick, board and slab is cut from another part of the texture. The gradients are
// those of the whole wall, or a seam would show wherever the next piece begins.
vec4 cut(sampler2D map, vec2 at, vec2 from, vec2 size) {
  return textureGrad(map, at / size + from, dFdx(at) / size, dFdy(at) / size);
}

void main() {
  int id = int(vMaterial + 0.5);
  vec3 light = texture2D(uLightmap, vLight).rgb;
  vec3 color = uAlbedo[id];
  bool vertical = abs(vNormalW.y) < 0.5;
  vec4 t = texture2D(uTexture, vPlane / 2.6);
  vec4 broad = texture2D(uTexture, vPlane / 11.0 + 0.37);

  if (id <= M_RED) {
    color *= 1.0 + (t.r - 0.5) * 0.035 + (broad.r - 0.5) * 0.06;
    if (vertical) color *= 1.0 + (t.g - 0.5) * 0.16;
  } else if (id == M_CONCRETE) {
    // Smooth cast concrete: panels, joints and tie holes.
    vec2 panel = vec2(2.5, 1.25);
    float tone = own(floor(vPlane / panel));
    vec4 c = cut(uTexture, vPlane, vec2(tone * 0.71), vec2(3.4));
    color *= 0.92 + tone * 0.12;
    color *= 1.0 + (c.b - 0.5) * 0.55 + (broad.b - 0.5) * 0.35;
    color *= mix(1.0, c.a, 0.35);
    if (vertical) {
      float line = max(joint(vPlane.x, panel.x, 0.007), joint(vPlane.y, panel.y, 0.007));
      color *= 1.0 - 0.55 * line;
      vec2 hole = abs(fract(vPlane / panel) - 0.5) * panel - (panel * 0.5 - vec2(0.42, 0.3));
      float r = length(hole);
      float w = fwidth(vPlane.x) + 0.002;
      color *= 1.0 - 0.62 * (1.0 - smoothstep(0.017, 0.017 + w, r));
    }
  } else if (id == M_BOARD) {
    // Concrete cast against rough boards, which leave their grain and a fin at every edge.
    vec2 board = vec2(3.2, 0.15);
    float row = floor(vPlane.y / board.y);
    float x = vPlane.x + own(vec2(row, 3.0)) * board.x;
    vec2 cell = vec2(floor(x / board.x), row);
    float tone = own(cell);
    vec4 g = cut(uGrain, vPlane.yx, vec2(tone, own(cell + 9.0)), vec2(0.9, 3.0));
    color *= 1.0 + (tone - 0.5) * 0.15 * (1.0 - smoothstep(0.4, 1.0, fwidth(vPlane.y) / board.y));
    color *= 1.0 + (g.r - 0.5) * 0.34 + (t.b - 0.5) * 0.35 + (broad.b - 0.5) * 0.4;
    color *= mix(1.0, t.a, 0.3);
    if (vertical) color *= 1.0 - 0.4 * max(joint(vPlane.y, board.y, 0.006), joint(x, board.x, 0.004));
  } else if (id == M_BRICK || id == M_WHITEBRICK) {
    vec2 brick = vec2(0.225, 0.075);
    float row = floor(vPlane.y / brick.y);
    float x = vPlane.x + mod(row, 2.0) * 0.5 * brick.x;
    vec2 cell = vec2(floor(x / brick.x), row);
    float tone = own(cell);
    // From afar the courses melt into one colour instead of flickering.
    float near = 1.0 - smoothstep(0.3, 1.0, fwidth(vPlane.y) / brick.y);
    vec4 c = cut(uTexture, vPlane, vec2(tone, own(cell + 31.7)), vec2(0.8));
    float mortar = vertical ? max(joint(x, brick.x, 0.011), joint(vPlane.y, brick.y, 0.011)) : 0.0;
    if (id == M_BRICK) {
      color *= mix(vec3(1.0), mix(vec3(0.6, 0.6, 0.72), vec3(1.38, 1.36, 1.26), tone), near);
      color *= 1.0 + (c.b - 0.5) * 0.9 + (broad.b - 0.5) * 0.35;
      color *= mix(1.0, c.a, 0.45);
      color = mix(color, vec3(0.29, 0.265, 0.235) * (0.7 + 0.6 * t.b), mortar);
    } else {
      color *= 1.0 + (tone - 0.5) * 0.09 * near + (c.b - 0.5) * 0.2 + (broad.b - 0.5) * 0.12;
      color *= 1.0 - 0.3 * mortar;
    }
    // The light comes from above: it catches the upper edge of each course and leaves the lower one in shade.
    float up = fract(vPlane.y / brick.y);
    if (vertical) color *= 1.0 + near * (0.12 * smoothstep(0.76, 0.92, up) - 0.2 * (1.0 - smoothstep(0.05, 0.22, up)));
  } else if (id == M_TRAVERTINE) {
    // Slabs across the bed of the stone: its layers lie flat, with small open pits.
    vec2 slab = vec2(1.2, 0.6);
    vec2 cell = floor(vPlane / slab);
    float tone = own(cell);
    vec4 g = cut(uGrain, vPlane, vec2(tone, own(cell + 5.3)), vec2(1.7));
    color *= 0.93 + tone * 0.14;
    color *= mix(vec3(0.91, 0.885, 0.84), vec3(1.07, 1.08, 1.11), smoothstep(0.25, 0.75, g.b));
    color *= mix(0.62, 1.0, g.a);
    if (vertical) color *= 1.0 - 0.6 * max(joint(vPlane.x, slab.x, 0.004), joint(vPlane.y, slab.y, 0.004));
  } else if (id == M_OAK || id == M_WALNUT) {
    // Narrow oak boards with a quiet grain, or wide leaves of walnut.
    bool oak = id == M_OAK;
    float board = oak ? 0.16 : 0.62;
    float row = floor(vPlane.x / board);
    float tone = own(vec2(row, 2.0));
    vec4 g = cut(uGrain, vPlane, vec2(tone, own(vec2(row, 7.0))), vec2(1.1, 3.4));
    color *= 1.0 + (tone - 0.5) * 0.18 * (1.0 - smoothstep(0.4, 1.0, fwidth(vPlane.x) / board));
    color *= oak ? mix(vec3(0.86, 0.82, 0.77), vec3(1.12, 1.15, 1.19), g.r) : mix(vec3(0.66, 0.62, 0.58), vec3(1.3, 1.34, 1.38), g.r);
    if (vertical) color *= 1.0 - 0.75 * joint(vPlane.x, board, 0.005);
  } else if (id == M_STEEL) {
    // Weathering steel, rusted to a skin that is brown where it is thick and orange where it is fresh.
    vec2 plate = vec2(1.5, 3.0);
    vec2 cell = floor(vPlane / plate);
    float tone = own(cell);
    vec4 g = cut(uGrain, vPlane, vec2(tone, own(cell + 5.3)), vec2(2.2));
    float rust = g.g * 0.75 + texture2D(uGrain, vPlane.yx / 7.0).g * 0.25;
    color *= 0.9 + tone * 0.2;
    color *= mix(vec3(0.7, 0.68, 0.76), vec3(1.34, 1.36, 1.24), smoothstep(0.2, 0.8, rust));
    if (vertical) color *= 1.0 - 0.8 * max(joint(vPlane.x, plate.x, 0.008), joint(vPlane.y, plate.y, 0.008));
  } else if (id == M_EMITTER) {
    // Stretched diffuser fabric: brightest in the middle, joints between its panels.
    color = vGlow * (1.0 - 0.1 * joint(vPlane.y, 1.4, 0.012));
    light = vec3(1.0);
  } else if (id == M_BENCH) {
    color *= 1.0 + (t.r - 0.5) * 0.4;
  }

  // Shadow gap: the walls stop just short of the floor.
  if (vertical && id <= M_STEEL) color *= mix(0.16, 1.0, smoothstep(0.022, 0.022 + fwidth(vWorld.y) + 0.002, vWorld.y));

  gl_FragColor = vec4(color * light, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += dither();
}`;

const FLOOR = /* glsl */ `${SHARED}
#include <packing>
uniform sampler2D uTexture;
uniform vec3 uAlbedo;
uniform sampler2D uReflection;
uniform sampler2D uReflectionDepth;
uniform vec2 uReflectionSize;
uniform vec2 uClip;
uniform float uReflect;
varying vec4 vMirror;
varying float vDepth;

float mirrorDepth(vec2 uv) {
  return -perspectiveDepthToViewZ(texture2D(uReflectionDepth, uv).x, uClip.x, uClip.y);
}

void main() {
  vec3 light = texture2D(uLightmap, vLight).rgb;
  vec2 p = vWorld.xz;
  vec4 t = texture2D(uTexture, p / 1.7);
  vec4 broad = texture2D(uTexture, p.yx / 23.0);
  vec3 stone = t.rgb * t.rgb * 2.0;
  vec3 color = uAlbedo * stone * (0.86 + 0.32 * (broad.a - 0.72) * 2.0);
  float seam = max(joint(p.x, 4.0, 0.005), joint(p.y - 2.0, 4.0, 0.005));
  color *= 1.0 - 0.6 * seam;
  color *= light;

  if (uReflect > 0.0) {
    vec3 view = normalize(cameraPosition - vWorld);
    float fresnel = 0.035 + 0.965 * pow(1.0 - clamp(view.y, 0.0, 1.0), 5.0);
    vec2 uv = vMirror.xy / vMirror.w;

    // A honed floor mirrors sharply where things touch it and blurs with distance above it.
    // Two taps, because right at the skirting one can slip past the wall and find nothing.
    float depth = min(mirrorDepth(uv), mirrorDepth(uv - vec2(0.0, 2.0 / uReflectionSize.y)));
    float beyond = max(0.0, depth - vDepth);
    uv += (t.aa - 0.88) * 0.012 * vec2(0.6, 1.0) * min(1.0, beyond);
    float spread = clamp(beyond / (beyond + vDepth), 0.0, 1.0);
    float radius = 0.4 + spread * uReflectionSize.y * 0.05;
    float lod = max(0.0, log2(max(radius, 1.0)) - 0.35);
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 2.39996;
      float r = sqrt((float(i) + 0.5) / 8.0) * radius;
      // Grazing reflections smear vertically, the way wet streets do.
      vec2 offset = vec2(cos(a) * 0.7, sin(a) * 1.9) * r / uReflectionSize;
      sum += min(textureLod(uReflection, uv + offset, lod).rgb, vec3(4.0));
    }
    float polish = mix(0.55, 1.0, t.a) * (1.0 - 0.7 * seam);
    color = mix(color, sum / 8.0, clamp(fresnel * polish * uReflect, 0.0, 0.62));
  }

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += dither();
}`;

const vector = (rgb: readonly number[]) => new THREE.Vector3(rgb[0], rgb[1], rgb[2]);

export function buildingMaterial(lightmap: THREE.Texture, textures: SurfaceTextures): THREE.ShaderMaterial {
  const albedo = Object.values(ALBEDO).map(vector);
  return new THREE.ShaderMaterial({
    defines: { MATERIALS: albedo.length, ...Object.fromEntries(Object.entries(MATERIAL_INDEX).map(([name, i]) => [`M_${name.toUpperCase()}`, i])) },
    vertexShader: VERTEX,
    fragmentShader: BUILDING,
    uniforms: {
      uLightmap: { value: lightmap },
      uTexture: { value: textures.wall },
      uGrain: { value: textures.grain },
      uAlbedo: { value: albedo },
    },
  });
}

export function floorMaterial(lightmap: THREE.Texture, textures: SurfaceTextures): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { FLOOR: '' },
    vertexShader: VERTEX,
    fragmentShader: FLOOR,
    uniforms: {
      uLightmap: { value: lightmap },
      uTexture: { value: textures.floor },
      uAlbedo: { value: vector(ALBEDO.floor) },
      uReflection: { value: null },
      uReflectionDepth: { value: null },
      uReflectionSize: { value: new THREE.Vector2(1, 1) },
      uMirror: { value: new THREE.Matrix4() },
      uClip: { value: new THREE.Vector2(0.1, 100) },
      uReflect: { value: 1 },
    },
  });
}
