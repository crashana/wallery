import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from './config.ts';
import { pool } from './db.ts';
import { createPhoto, deletePhotos } from './photos.ts';
import { hangInRooms } from './plan.ts';

/**
 * Drawn stand-ins for real photographs, so the building can be seen hung before
 * anything is uploaded. They are flagged `is_sample` and removable in one click.
 * Each goes through the same pipeline as an upload, EXIF included.
 */

type Random = () => number;

function seeded(seed: number): Random {
  let a = seed * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: Random, a: number, b: number) => a + (b - a) * r();
const grey = (v: number) => {
  const c = Math.round(Math.max(0, Math.min(255, v)));
  return `rgb(${c},${c},${c})`;
};

/** A walking figure standing on (x, y), `h` tall. Everything is one flat colour, like a silhouette. */
function figure(r: Random, x: number, y: number, h: number, fill = '#070707', extras: { umbrella?: boolean; hat?: boolean; bag?: boolean } = {}): string {
  const dir = r() < 0.5 ? -1 : 1;
  const stride = between(r, 0.1, 0.2);
  const lean = between(r, 0.01, 0.04);
  const w = between(r, 0.1, 0.13);
  const parts = [
    // Legs, then coat, arm, head.
    `<path d="M0.01 -0.46 L${stride} -0.22 L${stride + 0.03} -0.02 L${stride + 0.09} 0" fill="none" stroke="${fill}" stroke-width=".065" stroke-linejoin="round" stroke-linecap="round"/>`,
    `<path d="M-0.01 -0.46 L${-stride * 0.35} -0.23 L${-stride - 0.06} -0.05 L${-stride - 0.02} -0.01" fill="none" stroke="${fill}" stroke-width=".06" stroke-linejoin="round" stroke-linecap="round"/>`,
    `<path d="M${lean - w * 0.75} -0.82 Q${lean} -0.875 ${lean + w * 0.75} -0.82 L${w * 0.95} -0.6 L${w * 1.15} -0.34 L${-w * 1.2} -0.32 L${-w * 0.85} -0.6 Z" fill="${fill}"/>`,
    `<path d="M${lean + w * 0.5} -0.79 L${w * 1.3} -0.6 L${w * 1.75} -0.47" fill="none" stroke="${fill}" stroke-width=".05" stroke-linecap="round"/>`,
    `<rect x="${lean + 0.0}" y="-0.9" width=".045" height=".08" fill="${fill}"/>`,
    `<ellipse cx="${lean + 0.025}" cy="-0.935" rx=".05" ry=".063" fill="${fill}"/>`,
  ];
  if (extras.hat) parts.push(`<path d="M${lean - 0.075} -0.955 h.2 l-.045 -.012 l-.012 -.055 h-.09 l-.012 .055 z" fill="${fill}"/>`);
  if (extras.bag) parts.push(`<rect x="${w * 1.75 - 0.05}" y="-0.46" width=".13" height=".11" rx=".012" fill="${fill}"/>`);
  if (extras.umbrella) {
    parts.push(
      `<path d="M${w * 0.9} -0.62 L${w * 0.7} -1.17" stroke="${fill}" stroke-width=".014"/>`,
      `<path d="M${w * 0.7 - 0.31} -0.98 Q${w * 0.7 - 0.22} -1.2 ${w * 0.7} -1.21 Q${w * 0.7 + 0.22} -1.2 ${w * 0.7 + 0.31} -0.98 Q${w * 0.7 + 0.2} -1.03 ${w * 0.7 + 0.1} -0.985 Q${w * 0.7} -1.03 ${w * 0.7 - 0.1} -0.985 Q${w * 0.7 - 0.2} -1.03 ${w * 0.7 - 0.31} -0.98 Z" fill="${fill}"/>`,
    );
  }
  return `<g transform="translate(${x} ${y}) scale(${dir * h} ${h})">${parts.join('')}</g>`;
}

/** The same figure laid along the ground, softened. */
function cast(svg: string, x: number, y: number, skew: number, length: number, opacity: number, blur = 5): string {
  return `<g transform="translate(${x} ${y}) skewX(${skew}) scale(1 ${length}) translate(${-x} ${-y})" opacity="${opacity}" filter="url(#b${blur})">${svg}</g>`;
}

type Scene = (r: Random, w: number, h: number) => string;

/** Low sun, a bare wall, one walker and their shadow. */
const wall: Scene = (r, w, h) => {
  const ground = h * between(r, 0.76, 0.84);
  const edge = w * between(r, 0.2, 0.75);
  const slope = w * between(r, -0.35, 0.35);
  const size = h * between(r, 0.26, 0.36);
  const x = w * between(r, 0.3, 0.7);
  const seed = Math.floor(r() * 1e6);
  const person = (s: number) => figure(seeded(s), x, ground + h * 0.05, size, '#060606', { hat: s % 2 === 0, bag: s % 3 === 0 });
  const windows = Array.from({ length: 3 }, (_, i) => {
    const wx = w * (0.1 + i * 0.32);
    return `<rect x="${wx}" y="${h * 0.12}" width="${w * 0.13}" height="${h * 0.26}" fill="${grey(38)}"/><rect x="${wx + w * 0.063}" y="${h * 0.12}" width="${w * 0.006}" height="${h * 0.26}" fill="${grey(150)}"/><rect x="${wx - w * 0.01}" y="${h * 0.38}" width="${w * 0.15}" height="${h * 0.014}" fill="${grey(225)}"/>`;
  }).join('');
  return `
    <rect width="${w}" height="${h}" fill="${grey(between(r, 176, 214))}"/>${r() < 0.6 ? windows : ''}
    <path d="M${edge} 0 L${edge + slope} ${ground} L${w} ${ground} L${w} 0 Z" fill="${grey(30)}" opacity=".88"/>
    <rect y="${ground}" width="${w}" height="${h - ground}" fill="${grey(120)}"/>
    <rect y="${ground}" width="${w}" height="${h * 0.008}" fill="${grey(50)}"/>
    <path d="M${edge + slope} ${ground} L${w} ${ground} L${w} ${h} L${edge + slope * 1.2} ${h} Z" fill="${grey(16)}" opacity=".85"/>
    ${cast(person(seed), x, ground + h * 0.05, between(r, 30, 58), -between(r, 0.5, 0.9), 0.6)}
    ${person(seed)}`;
};

/** A canyon of buildings with a slab of light across the road. */
const canyon: Scene = (r, w, h) => {
  const vx = w * between(r, 0.4, 0.6);
  const vy = h * between(r, 0.52, 0.6);
  const out: string[] = [
    `<rect width="${w}" height="${h}" fill="url(#sky)"/>`,
    `<circle cx="${vx}" cy="${vy - h * 0.12}" r="${h * 0.3}" fill="#fff" opacity=".85" filter="url(#b60)"/>`,
    `<path d="M0 ${h} L${vx - w * 0.03} ${vy} L${vx + w * 0.03} ${vy} L${w} ${h} Z" fill="${grey(66)}"/>`,
  ];
  for (const side of [-1, 1]) {
    // Far to near, so nearer and darker blocks overlap the distant ones.
    for (let i = 5; i >= 0; i--) {
      const near = 0.94 ** (i * 2) - i * 0.115;
      const far = near - 0.13;
      const reach = side < 0 ? vx : w - vx;
      const top = between(r, 0.72, 1.25);
      const x1 = vx + side * reach * Math.max(near, 0.05);
      const x2 = vx + side * reach * Math.max(far, 0.03);
      const k1 = Math.abs(x1 - vx) / reach;
      const k2 = Math.abs(x2 - vx) / reach;
      const y = (k: number, level: number) => vy - level * k * h * 0.9;
      const base = (k: number) => vy + k * (h - vy);
      const tone = 8 + i * 17 + (side > 0 ? 8 : 0);
      const outer = i === 0 ? (side < 0 ? 0 : w) : x1;
      out.push(`<path d="M${outer} ${base(k1)} L${outer} ${y(k1, top)} L${x2} ${y(k2, top)} L${x2} ${base(k2)} Z" fill="${grey(tone)}"/>`);
      for (let f = 1; f < 9; f++) {
        const level = (f / 9) * top;
        if (r() < 0.25) continue;
        out.push(`<path d="M${x1} ${y(k1, level)} L${x2} ${y(k2, level)} L${x2} ${y(k2, level + 0.035)} L${x1} ${y(k1, level + 0.035)} Z" fill="${grey(tone + between(r, 6, 34))}" opacity=".7"/>`);
      }
    }
  }
  const band = vy + (h - vy) * between(r, 0.25, 0.4);
  out.push(`<path d="M0 ${band + h * 0.05} L${w} ${band - h * 0.02} L${w} ${band + h * 0.09} L0 ${band + h * 0.2} Z" fill="#f4f4f4" opacity=".8" filter="url(#b5)"/>`);
  for (let i = 0; i < 3 + Math.floor(r() * 3); i++) {
    const x = w * between(r, 0.2, 0.8);
    const y = band + h * between(r, 0.02, 0.12);
    const seed = Math.floor(r() * 1e6);
    const size = h * between(r, 0.15, 0.24);
    out.push(cast(figure(seeded(seed), x, y, size), x, y, (vx - x) * 0.05, -0.95, 0.55), figure(seeded(seed), x, y, size, '#050505', { hat: r() < 0.4, bag: r() < 0.4 }));
  }
  return out.join('');
};

/** A zebra crossing from a high window. */
const crossing: Scene = (r, w, h) => {
  const angle = between(r, -24, 24);
  const stripe = Math.min(w, h) * between(r, 0.085, 0.12);
  const out = [`<rect width="${w}" height="${h}" fill="${grey(44)}"/>`, `<g transform="rotate(${angle} ${w / 2} ${h / 2})">`];
  for (let i = -8; i < 9; i++) {
    out.push(`<rect x="${w / 2 + i * stripe * 2}" y="${h * 0.2}" width="${stripe}" height="${h * 0.6}" fill="${grey(between(r, 205, 232))}"/>`);
  }
  out.push('</g>');
  for (let i = 0; i < 6 + Math.floor(r() * 5); i++) {
    const x = w * between(r, 0.08, 0.92);
    const y = h * between(r, 0.3, 0.85);
    const size = Math.min(w, h) * between(r, 0.15, 0.19);
    const seed = Math.floor(r() * 1e6);
    out.push(
      cast(figure(seeded(seed), x, y, size, '#000'), x, y, 52, -1.25, 0.72),
      figure(seeded(seed), x, y, size, grey(between(r, 6, 40)), { bag: r() < 0.5, umbrella: r() < 0.12 }),
    );
  }
  return out.join('');
};

/** A flight of steps cut into bands by raking light. */
const steps: Scene = (r, w, h) => {
  const out = [`<rect width="${w}" height="${h}" fill="${grey(14)}"/>`];
  const count = 17;
  const tilt = w * between(r, 0.2, 0.5);
  for (let i = 0; i < count; i++) {
    const y = h * (i / count);
    const d = h / count;
    out.push(
      `<rect y="${y}" width="${w}" height="${d * 0.42}" fill="${grey(58 + i * 2)}"/>`,
      `<rect y="${y + d * 0.42}" width="${w}" height="${d * 0.58}" fill="${grey(22 + i)}"/>`,
    );
    const lx = w * 0.62 - (tilt * i) / count;
    out.push(
      `<path d="M${lx} ${y} h${w * 0.3} l${-w * 0.02} ${d * 0.42} h${-w * 0.3} Z" fill="#f3f3f3"/>`,
      `<path d="M${lx - w * 0.02} ${y + d * 0.42} h${w * 0.3} v${d * 0.58} h${-w * 0.3} Z" fill="${grey(150)}"/>`,
    );
  }
  const y = h * (Math.round(between(r, 9, 13)) / count) + (h / count) * 0.3;
  const x = w * between(r, 0.5, 0.62);
  const seed = Math.floor(r() * 1e6);
  const size = h * between(r, 0.24, 0.32);
  out.push(cast(figure(seeded(seed), x, y, size, '#000'), x, y, -40, -0.7, 0.8), figure(seeded(seed), x, y, size, '#040404', { hat: true, bag: r() < 0.5 }));
  return out.join('');
};

/** Rain at night: shop light, wet asphalt, umbrellas. The one scene in colour. */
const rain: Scene = (r, w, h) => {
  const horizon = h * between(r, 0.54, 0.62);
  const palette = [['#e8a23c', '#c9472e'], ['#5fb2c4', '#e0b25a'], ['#d8533f', '#4f86b8'], ['#74b08a', '#e7c069']][Math.floor(r() * 4)]!;
  const lights: string[] = [];
  for (let i = 0; i < 7; i++) {
    const x = w * between(r, -0.05, 0.95);
    const lw = w * between(r, 0.06, 0.2);
    const top = horizon - h * between(r, 0.12, 0.34);
    lights.push(`<rect x="${x}" y="${top}" width="${lw}" height="${horizon - top - h * 0.03}" fill="${palette[i % 2]}" opacity="${between(r, 0.45, 0.95)}"/>`);
  }
  for (let i = 0; i < 26; i++) {
    lights.push(`<circle cx="${w * r()}" cy="${horizon - h * between(r, 0.1, 0.5)}" r="${h * between(r, 0.006, 0.02)}" fill="${i % 3 ? '#ffe2ad' : palette[1]}" opacity="${between(r, 0.4, 0.9)}"/>`);
  }
  const people: string[] = [];
  for (let i = 0; i < 3 + Math.floor(r() * 3); i++) {
    const depth = between(r, 0.02, 0.3);
    const x = w * between(r, 0.12, 0.88);
    const y = horizon + h * depth;
    const seed = Math.floor(r() * 1e6);
    const size = h * (0.17 + depth * 0.75);
    const extras = { umbrella: r() < 0.7, bag: r() < 0.3 };
    people.push(cast(figure(seeded(seed), x, y, size, '#05070a', extras), x, y, 0, -0.9, 0.75, 14), figure(seeded(seed), x, y, size, '#05070a', extras));
  }
  const streaks = Array.from({ length: 170 }, () => {
    const x = w * r();
    const y = h * r();
    const l = h * between(r, 0.02, 0.06);
    return `<path d="M${x} ${y} l${-l * 0.13} ${l}" stroke="#dfe8ee" stroke-width="${between(r, 0.8, 2.4)}" opacity="${between(r, 0.06, 0.28)}"/>`;
  }).join('');
  return `
    <rect width="${w}" height="${h}" fill="#0c1016"/>
    <g filter="url(#b14)">${lights.join('')}</g>
    <rect y="${horizon}" width="${w}" height="${h - horizon}" fill="#0a0d12"/>
    <g transform="translate(0 ${horizon * 2}) scale(1 -1)" opacity=".6" filter="url(#wet)">${lights.join('')}</g>
    ${people.join('')}${streaks}`;
};

/** An apartment block after dark, a few lives lit up. */
const windows: Scene = (r, w, h) => {
  const cols = Math.max(4, Math.round(w / 270));
  const rows = Math.max(4, Math.round(h / 270));
  const cw = w / cols;
  const ch = h / rows;
  const out = [`<rect width="${w}" height="${h}" fill="${grey(20)}"/>`];
  const chosen = Math.floor(r() * cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    const x = (i % cols) * cw + cw * 0.2;
    const y = Math.floor(i / cols) * ch + ch * 0.17;
    const ww = cw * 0.6;
    const wh = ch * 0.62;
    const lit = i === chosen || r() < 0.2;
    out.push(`<rect x="${x - 8}" y="${y + wh}" width="${ww + 16}" height="${ch * 0.045}" fill="${grey(56)}"/>`);
    out.push(`<rect x="${x}" y="${y}" width="${ww}" height="${wh}" fill="${lit ? grey(between(r, 205, 244)) : grey(between(r, 5, 34))}"/>`);
    if (i === chosen || (lit && r() < 0.4)) {
      out.push(`<svg x="${x}" y="${y}" width="${ww}" height="${wh}" viewBox="0 0 ${ww} ${wh}">${figure(r, ww * between(r, 0.35, 0.65), wh * 1.55, wh * 1.35)}</svg>`);
    } else if (lit) {
      const cx = ww * between(r, 0.15, 0.4);
      out.push(`<rect x="${x}" y="${y}" width="${cx}" height="${wh}" fill="${grey(150)}"/><rect x="${x + ww - cx}" y="${y}" width="${cx}" height="${wh}" fill="${grey(140)}"/>`);
    }
    out.push(`<rect x="${x + ww / 2 - 4}" y="${y}" width="8" height="${wh}" fill="${grey(12)}"/>`);
  }
  out.push(`<rect width="${w}" height="${h}" fill="url(#fall)"/>`);
  return out.join('');
};

/** Columns, a strip of daylight, commuters. */
const arcade: Scene = (r, w, h) => {
  const ground = h * between(r, 0.72, 0.78);
  const count = 5 + Math.floor(r() * 3);
  const gap = w / count;
  const out = [
    `<rect width="${w}" height="${h}" fill="${grey(238)}"/>`,
    `<rect y="${ground * 0.62}" width="${w}" height="${ground * 0.38}" fill="${grey(205)}" filter="url(#b14)"/>`,
    `<rect y="${ground}" width="${w}" height="${h - ground}" fill="${grey(212)}"/>`,
  ];
  for (let i = 0; i <= count; i++) {
    const x = i * gap - gap * 0.17;
    out.push(`<path d="M${x} ${ground} h${gap * 0.34} l${-gap * 1.1} ${h - ground} h${-gap * 0.42} Z" fill="${grey(48)}" opacity=".9" filter="url(#b5)"/>`);
  }
  for (let i = 0; i < 2 + Math.floor(r() * 3); i++) {
    const x = w * between(r, 0.1, 0.9);
    const y = ground + h * between(r, 0.01, 0.06);
    const seed = Math.floor(r() * 1e6);
    const size = h * between(r, 0.3, 0.38);
    out.push(cast(figure(seeded(seed), x, y, size, '#000'), x, y, 48, -0.8, 0.7), figure(seeded(seed), x, y, size, '#080808', { hat: r() < 0.4, bag: r() < 0.6 }));
  }
  for (let i = 0; i <= count; i++) {
    const x = i * gap - gap * 0.17;
    out.push(`<rect x="${x}" width="${gap * 0.34}" height="${ground + h * 0.012}" fill="${grey(17)}"/>`);
  }
  const arch = gap * 0.33;
  for (let i = 0; i < count; i++) {
    const x1 = i * gap + gap * 0.17;
    const x2 = (i + 1) * gap - gap * 0.17;
    const spring = h * 0.2;
    out.push(`<path d="M${x1 - 2} 0 V${spring} A${arch} ${arch} 0 0 1 ${x2 + 2} ${spring} V0 Z" fill="${grey(17)}"/>`);
  }
  return out.join('');
};

interface Sample {
  scene: Scene;
  size: [number, number];
  title: string;
  caption?: string;
  room?: string;
}

export const SAMPLES: Sample[] = [
  { scene: canyon, size: [2400, 1600], title: 'Eight in the morning' },
  { scene: wall, size: [1600, 2400], title: 'The long way round' },
  { scene: arcade, size: [2400, 1350], title: 'Arcade, late' },
  { scene: wall, size: [2400, 1600], title: 'Noon wall' },
  { scene: canyon, size: [1600, 2400], title: 'Against the light' },
  { scene: arcade, size: [2400, 1600], title: 'Late for something' },
  { scene: crossing, size: [2400, 1350], title: 'Rush' },
  { scene: steps, size: [1600, 2400], title: 'One flight up' },
  { scene: arcade, size: [2400, 1600], title: 'Between columns', room: 'strangers' },
  { scene: arcade, size: [1920, 2400], title: 'The 17:40', room: 'strangers' },
  { scene: wall, size: [2400, 1600], title: 'Corner', room: 'strangers' },
  { scene: wall, size: [2000, 2000], title: 'Unmoved', room: 'strangers' },
  { scene: crossing, size: [2400, 1600], title: 'Green for eleven seconds', room: 'crossings', caption: 'From the fourth-floor stairwell.' },
  { scene: crossing, size: [2000, 2000], title: 'Nobody looks up', room: 'crossings' },
  { scene: crossing, size: [2400, 1350], title: 'Everyone at once', room: 'crossings' },
  { scene: steps, size: [2000, 2000], title: 'Halfway', room: 'light-and-shadow' },
  { scene: canyon, size: [1600, 2400], title: 'Slab of light', room: 'light-and-shadow' },
  { scene: wall, size: [2000, 2000], title: 'Shadow first', room: 'light-and-shadow' },
  { scene: steps, size: [1600, 2400], title: 'Going down', room: 'light-and-shadow' },
  { scene: rain, size: [2400, 1600], title: 'Closing time', room: 'after-dark' },
  { scene: windows, size: [1600, 2400], title: 'Third floor', room: 'after-dark', caption: 'The light stayed on until two.' },
  { scene: rain, size: [2400, 1350], title: 'Last bus', room: 'after-dark' },
  { scene: rain, size: [1920, 2400], title: 'Waiting it out', room: 'after-dark' },
  { scene: windows, size: [2400, 1600], title: 'Opposite', room: 'after-dark' },
  { scene: canyon, size: [2400, 1600], title: 'Second Street', room: 'square' },
  { scene: canyon, size: [2400, 1350], title: 'Low sun', room: 'square' },
  { scene: steps, size: [2400, 1600], title: 'Four steps left', room: 'square' },
];

const CAMERAS = [
  { make: 'LEICA CAMERA AG', model: 'LEICA M11', lens: 'Summicron-M 1:2/35 ASPH.', focal: 35 },
  { make: 'FUJIFILM', model: 'X100VI', lens: '23mm F2', focal: 23 },
  { make: 'RICOH IMAGING COMPANY, LTD.', model: 'RICOH GR III', lens: 'GR LENS 18.3mm F2.8', focal: 18.3 },
];
const APERTURES = [2, 2.8, 4, 5.6, 8];
const SPEEDS = [60, 125, 250, 500, 1000];
const ISOS = [200, 400, 800, 1600];

export async function renderSample(sample: Sample, index: number): Promise<Buffer> {
  const [w, h] = sample.size;
  const r = seeded(index + 11);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      ${[5, 14, 60].map((b) => `<filter id="b${b}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${b}"/></filter>`).join('')}
      <filter id="wet" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="9 46"/></filter>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9b9b9"/><stop offset=".6" stop-color="#fafafa"/></linearGradient>
      <linearGradient id="fall" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-opacity="0"/><stop offset="1" stop-opacity=".45"/></linearGradient>
      <radialGradient id="vignette" r=".78"><stop offset=".55" stop-opacity="0"/><stop offset="1" stop-opacity=".42"/></radialGradient>
    </defs>
    ${sample.scene(r, w, h)}
    <rect width="${w}" height="${h}" fill="url(#vignette)"/>
  </svg>`;

  const grain = await sharp({
    create: { width: w, height: h, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 26 } },
  })
    .greyscale()
    .blur(0.7)
    .png()
    .toBuffer();

  const flat = await sharp(Buffer.from(svg)).flatten({ background: '#000' }).blur(1.1).toBuffer();
  const camera = CAMERAS[Math.floor(r() * CAMERAS.length)]!;
  const pick = <T,>(list: T[]): T => list[Math.floor(r() * list.length)]!;
  const day = String(1 + Math.floor(r() * 27)).padStart(2, '0');
  const month = String(1 + Math.floor(r() * 12)).padStart(2, '0');

  return sharp(flat)
    .composite([{ input: grain, blend: 'soft-light' }])
    .withExif({
      IFD0: { Make: camera.make, Model: camera.model },
      IFD2: {
        LensModel: camera.lens,
        FocalLength: `${camera.focal * 10}/10`,
        FNumber: `${pick(APERTURES) * 10}/10`,
        ExposureTime: `1/${pick(SPEEDS)}`,
        ISOSpeedRatings: String(pick(ISOS)),
        DateTimeOriginal: `2025:${month}:${day} 09:30:00`,
      },
    })
    .jpeg({ quality: 92 })
    .toBuffer();
}

let running: Promise<number> | null = null;

/** Adds the set once. A second request while one is running joins it. */
export function addSamples(): Promise<number> {
  running ??= (async () => {
    const { rows } = await pool.query('SELECT 1 FROM photos WHERE is_sample LIMIT 1');
    if (rows.length) return 0;
    // Draw a few ahead while earlier ones are being stored; the order on the wall stays fixed.
    const drawn = new Map<number, Promise<Buffer>>();
    const rooms = new Map<string, string[]>();
    for (const [index, sample] of SAMPLES.entries()) {
      for (let next = index; next < Math.min(index + 3, SAMPLES.length); next++) {
        if (!drawn.has(next)) drawn.set(next, renderSample(SAMPLES[next]!, next));
      }
      const file = path.join(config.tmpDir, crypto.randomUUID());
      await fs.writeFile(file, await drawn.get(index)!);
      drawn.set(index, Promise.resolve(Buffer.alloc(0)));
      const photo = await createPhoto({ file, originalName: 'sample.jpg', isSample: true });
      if (sample.room) rooms.set(sample.room, [...(rooms.get(sample.room) ?? []), photo.id]);
      await pool.query('UPDATE photos SET title = $2, caption = $3 WHERE id = $1', [
        photo.id,
        sample.title,
        sample.caption ?? '',
      ]);
    }
    await hangInRooms(rooms);
    return SAMPLES.length;
  })().finally(() => {
    running = null;
  });
  return running;
}

export async function removeSamples(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM photos WHERE is_sample');
  return rows.length ? deletePhotos(rows.map((r) => r.id)) : 0;
}
