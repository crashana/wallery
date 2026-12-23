import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.ts';
import type { Plan } from './plan.ts';

/** Music files. Which room plays which is part of the floor plan. */

export const MUSIC_SRC = '^/media/[0-9a-f-]{36}/track\\.(mp3|ogg|m4a)$';

export class UnsupportedAudioError extends Error {}

const musicDir = (id: string) => path.join(config.publicDir, id);

/** Goes by the first bytes, never by the file name. */
export function audioFormat(head: Buffer): 'mp3' | 'ogg' | 'm4a' | null {
  if (head.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (head.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (head.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  // An MPEG frame header; layer bits of zero would make it raw AAC instead.
  if (head.length > 1 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0 && (head[1]! & 0x06) !== 0) return 'mp3';
  return null;
}

/** Keeps the file at `source`, which is moved. */
export async function saveMusic(source: string, name: string): Promise<{ src: string; name: string }> {
  const file = await fs.open(source);
  let ext: ReturnType<typeof audioFormat>;
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16), 0, 16, 0);
    ext = audioFormat(buffer.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
  if (!ext) throw new UnsupportedAudioError('This is not a music file the museum can play. Use MP3, M4A or OGG.');

  // A fresh id per upload, because media is cached by browsers forever.
  const id = crypto.randomUUID();
  await fs.mkdir(musicDir(id), { recursive: true });
  try {
    await fs.rename(source, path.join(musicDir(id), `track.${ext}`));
  } catch (error) {
    await fs.rm(musicDir(id), { recursive: true, force: true });
    throw error;
  }
  return { src: `/media/${id}/track.${ext}`, name: name.slice(0, 200) };
}

const tracksIn = (plans: Plan[]) => new Set(plans.flatMap((p) => p.rooms.flatMap((r) => r.music?.src ?? [])));

/** Call when a plan is replaced: whatever it played is then safe from the sweep for another day. */
export async function touchMusic(plan: Plan, now = new Date()): Promise<void> {
  for (const src of tracksIn([plan])) {
    await fs.utimes(path.join(config.publicDir, src.slice('/media/'.length)), now, now).catch(() => {});
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Deletes music that no plan plays. Files get a day's grace, so that the editor can undo its way back to them. */
export async function sweepMusic(plans: Plan[]): Promise<void> {
  const playing = tracksIn(plans);
  for (const id of await fs.readdir(config.publicDir)) {
    // Photographs live here too, as folders of WebP files.
    const [track, ...rest] = await fs.readdir(musicDir(id)).catch(() => []);
    const src = `/media/${id}/${track}`;
    if (rest.length || !new RegExp(MUSIC_SRC).test(src) || playing.has(src)) continue;
    const { mtimeMs } = await fs.stat(path.join(musicDir(id), track!));
    if (mtimeMs < Date.now() - DAY) await fs.rm(musicDir(id), { recursive: true, force: true });
  }
}
