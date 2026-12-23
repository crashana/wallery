import type { FastifyInstance } from 'fastify';
import { pool } from '../db.ts';
import { getPublishedPlan, type Plan } from '../plan.ts';
import { listPhotos, toPublic } from '../photos.ts';
import { getSettings } from '../settings.ts';

/** Everything a visitor's browser needs to build the museum. */
export async function exhibition(plan: Plan) {
  const [settings, photos] = await Promise.all([getSettings(), listPhotos(true)]);
  // File names are the admin's own business.
  const rooms = plan.rooms.map((r) => ({ ...r, music: r.music && { src: r.music.src, volume: r.music.volume } }));
  return { ...settings, plan: { ...plan, rooms }, photos: photos.map(toPublic) };
}

export async function publicRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true };
  });

  app.get('/exhibition', async (_request, reply) => {
    reply.header('Cache-Control', 'no-cache');
    return exhibition(await getPublishedPlan());
  });
}
