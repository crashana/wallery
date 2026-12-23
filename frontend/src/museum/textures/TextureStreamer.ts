import * as THREE from 'three';
import { nearestPart, WIDEST } from '../hang.ts';
import type { Artwork } from '../types.ts';

type Level = 'medium' | 'large';

interface Slot {
  art: Artwork;
  material: THREE.ShaderMaterial;
  loaded: Partial<Record<Level, THREE.Texture>>;
  shown: 'placeholder' | Level;
  /** Cross-fade progress towards the texture in `uNext`. */
  fading: boolean;
  usedAt: number;
}

interface Request {
  slot: Slot;
  level: Level;
}

const CONCURRENT = 4;
/** A 3200 px photograph takes about 45 MB of video memory with mipmaps. */
const MAX_LARGE = 4;
const LARGE_WITHIN = 2.4;

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  // Decoding here happens off the main thread, so walking never stutters.
  return createImageBitmap(await response.blob(), {
    imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
  });
}

function toTexture(bitmap: ImageBitmap, anisotropy: number): THREE.Texture {
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  // The GPU has its own copy after the first upload.
  texture.onUpdate = () => bitmap.close();
  return texture;
}

function distanceTo(art: Artwork, viewer: THREE.Vector3): number {
  const { x, z } = nearestPart(art, viewer);
  return Math.hypot(x - viewer.x, z - viewer.z);
}

/**
 * Streams photographs by proximity: a blurred placeholder is there from the
 * first frame, a wall-size version follows for everything (nearest first), and
 * full resolution is loaded only for what is being looked at closely.
 */
export class TextureStreamer {
  private readonly slots = new Map<string, Slot>();
  private readonly pending = new Set<string>();
  private readonly failed = new Map<string, number>();
  private readonly arrived: (Request & { texture: THREE.Texture })[] = [];
  private readonly renderer: THREE.WebGLRenderer;
  private readonly anisotropy: number;
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  add(art: Artwork, material: THREE.ShaderMaterial): void {
    this.slots.set(art.photo.id, { art, material, loaded: {}, shown: 'placeholder', fading: false, usedAt: 0 });
  }

  /** Shows every inline placeholder before the doors open. */
  async loadPlaceholders(): Promise<void> {
    await Promise.all(
      [...this.slots.values()].map(async (slot) => {
        try {
          const texture = toTexture(await loadBitmap(slot.art.photo.placeholder), 1);
          texture.minFilter = THREE.LinearFilter;
          texture.generateMipmaps = false;
          slot.material.uniforms.uCurrent!.value = texture;
          slot.material.uniforms.uNext!.value = texture;
        } catch {
          // The neutral grey the material starts with stays until the photo itself arrives.
        }
      }),
    );
  }

  /** How many wall-size photographs are in place, for the loading screen. */
  get ready(): number {
    let n = 0;
    for (const s of this.slots.values()) if (s.loaded.medium) n++;
    return n;
  }

  update(delta: number, viewer: THREE.Vector3, focusId: string | null): void {
    const now = performance.now();
    this.present(now);

    for (const slot of this.slots.values()) {
      if (!slot.fading) continue;
      const mix = slot.material.uniforms.uMix!;
      mix.value = Math.min(1, mix.value + delta * 2.4);
      if (mix.value === 1) {
        slot.fading = false;
        slot.material.uniforms.uCurrent!.value = slot.material.uniforms.uNext!.value;
        mix.value = 0;
      }
    }

    if (this.pending.size >= CONCURRENT) return;
    let best: Request | null = null;
    let bestScore = Infinity;
    const seen = [...this.slots.values()].map((slot) => ({ slot, distance: distanceTo(slot.art, viewer), focused: slot.art.photo.id === focusId }));
    // No more than can be kept, or they would push each other out again and again.
    const close = new Set(
      // Wider pictures show their pixels from further away.
      seen.filter(({ slot, distance, focused }) => focused || distance < LARGE_WITHIN * Math.max(1, slot.art.w / WIDEST))
        .sort((a, b) => Number(b.focused) - Number(a.focused) || a.distance - b.distance).slice(0, MAX_LARGE).map(({ slot }) => slot),
    );
    for (const { slot, distance, focused } of seen) {
      const { art } = slot;
      const wantsLarge = close.has(slot);
      if (wantsLarge) slot.usedAt = now;
      const level: Level | null = !slot.loaded.medium ? 'medium' : wantsLarge && !slot.loaded.large ? 'large' : null;
      if (!level || this.pending.has(`${art.photo.id}/${level}`)) continue;
      if ((this.failed.get(`${art.photo.id}/${level}`) ?? 0) > now) continue;
      const score = distance - (focused ? 1000 : 0) + (level === 'large' ? 6 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { slot, level };
      }
    }
    if (best) void this.request(best);
  }

  private async request({ slot, level }: Request): Promise<void> {
    const key = `${slot.art.photo.id}/${level}`;
    this.pending.add(key);
    try {
      const texture = toTexture(await loadBitmap(slot.art.photo.src[level]), this.anisotropy);
      if (this.disposed) texture.dispose();
      else this.arrived.push({ slot, level, texture });
    } catch {
      this.failed.set(key, performance.now() + 15_000);
      this.pending.delete(key);
    }
  }

  /** Uploads at most one texture per frame; that is the only part that can cost a frame. */
  private present(now: number): void {
    const next = this.arrived.find(({ slot }) => !slot.fading);
    if (!next) return;
    this.arrived.splice(this.arrived.indexOf(next), 1);
    const { slot, level, texture } = next;
    this.pending.delete(`${slot.art.photo.id}/${level}`);
    this.renderer.initTexture(texture);
    slot.loaded[level] = texture;
    if (level === 'medium' && slot.shown === 'large') return;
    this.fadeTo(slot, level);
    if (level === 'large') {
      slot.usedAt = now;
      this.evict();
    }
  }

  private fadeTo(slot: Slot, level: Level): void {
    slot.material.uniforms.uNext!.value = slot.loaded[level];
    slot.material.uniforms.uMix!.value = 0;
    slot.fading = true;
    slot.shown = level;
  }

  /** Lets go of the full-size photographs that were looked at longest ago. */
  private evict(): void {
    const large = [...this.slots.values()].filter((s) => s.loaded.large && !s.fading).sort((a, b) => b.usedAt - a.usedAt);
    for (const slot of large.slice(MAX_LARGE)) {
      const { uniforms } = slot.material;
      uniforms.uCurrent!.value = slot.loaded.medium;
      uniforms.uNext!.value = slot.loaded.medium;
      uniforms.uMix!.value = 0;
      slot.shown = 'medium';
      slot.loaded.large!.dispose();
      delete slot.loaded.large;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots.values()) {
      slot.loaded.medium?.dispose();
      slot.loaded.large?.dispose();
    }
    this.slots.clear();
  }
}
