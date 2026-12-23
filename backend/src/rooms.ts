import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.ts';
import { pool } from './db.ts';

/** How one room is lit and what plays in it. Rooms themselves are defined by the frontend's floor plan. */
export interface RoomSetup {
  /** NULL: as the room was designed. */
  lighting: string | null;
  brightness: number;
  volume: number;
  music: { src: string; name: string } | null;
}

export type RoomPatch = Partial<Pick<RoomSetup, 'lighting' | 'brightness' | 'volume'>>;

export const LIGHTING = ['daylight', 'soft', 'golden', 'dusk', 'spotlights'] as const;

interface Row {
  id: string;
  lighting: string | null;
  brightness: number;
  volume: number;
  music_id: string | null;
  music_ext: string | null;
  music_name: string;
}

export class UnsupportedAudioError extends Error {}

const musicDir = (id: string) => path.join(config.publicDir, id);

const toSetup = (r: Row): RoomSetup => ({
  lighting: r.lighting,
  brightness: r.brightness,
  volume: r.volume,
  music: r.music_id ? { src: `/media/${r.music_id}/track.${r.music_ext}`, name: r.music_name } : null,
});

export async function listRooms(): Promise<Record<string, RoomSetup>> {
  const { rows } = await pool.query<Row>('SELECT * FROM rooms ORDER BY id');
  return Object.fromEntries(rows.map((r) => [r.id, toSetup(r)]));
}

export async function updateRoom(id: string, patch: RoomPatch): Promise<RoomSetup> {
  const { rows } = await pool.query<Row>(
    `INSERT INTO rooms (id, lighting, brightness, volume) VALUES ($1, $2, COALESCE($3::float8, 1), COALESCE($4::float8, 0.6))
     ON CONFLICT (id) DO UPDATE SET
       lighting   = CASE WHEN $5::boolean THEN $2 ELSE rooms.lighting END,
       brightness = COALESCE($3::float8, rooms.brightness),
       volume     = COALESCE($4::float8, rooms.volume)
     RETURNING *`,
    [id, patch.lighting ?? null, patch.brightness ?? null, patch.volume ?? null, patch.lighting !== undefined],
  );
  return toSetup(rows[0]!);
}

/** Goes by the first bytes, never by the file name. */
export function audioFormat(head: Buffer): 'mp3' | 'ogg' | 'm4a' | null {
  if (head.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (head.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (head.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  // An MPEG frame header; layer bits of zero would make it raw AAC instead.
  if (head.length > 1 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0 && (head[1]! & 0x06) !== 0) return 'mp3';
  return null;
}

/** Replaces the room's music with the file at `source`, which is moved. */
export async function setMusic(roomId: string, source: string, name: string): Promise<RoomSetup> {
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
    return await swapMusic(roomId, id, ext, name.slice(0, 200));
  } catch (error) {
    await fs.rm(musicDir(id), { recursive: true, force: true });
    throw error;
  }
}

export const removeMusic = (roomId: string): Promise<RoomSetup> => swapMusic(roomId, null, null, '');

async function swapMusic(roomId: string, id: string | null, ext: string | null, name: string): Promise<RoomSetup> {
  const client = await pool.connect();
  let old: string | null | undefined;
  let row: Row;
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO rooms (id) VALUES ($1) ON CONFLICT DO NOTHING', [roomId]);
    old = (await client.query<Row>('SELECT * FROM rooms WHERE id = $1 FOR UPDATE', [roomId])).rows[0]!.music_id;
    row = (await client.query<Row>('UPDATE rooms SET music_id = $2, music_ext = $3, music_name = $4 WHERE id = $1 RETURNING *', [roomId, id, ext, name])).rows[0]!;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (old) await fs.rm(musicDir(old), { recursive: true, force: true });
  return toSetup(row);
}
