import type { FastifyInstance } from 'fastify';
import { pool } from '../db.ts';
import { listPhotos, toPublic } from '../photos.ts';
import { listRooms } from '../rooms.ts';
import { getSettings } from '../settings.ts';

export async function publicRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true };
  });

  app.get('/exhibition', async (_request, reply) => {
    const [settings, rooms, photos] = await Promise.all([getSettings(), listRooms(), listPhotos(true)]);
    reply.header('Cache-Control', 'no-cache');
    // File names are the admin's own business.
    const publicRooms = Object.fromEntries(
      Object.entries(rooms).map(([id, r]) => [id, { ...r, music: r.music && { src: r.music.src } }]),
    );
    return { ...settings, rooms: publicRooms, photos: photos.map(toPublic) };
  });
}
