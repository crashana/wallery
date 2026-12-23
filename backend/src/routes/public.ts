import type { FastifyInstance } from 'fastify';
import { pool } from '../db.ts';
import { getPublishedPlan, type Plan } from '../plan.ts';
import { listPhotos, toPublic } from '../photos.ts';
import { getSettings } from '../settings.ts';

/** Everything a visitor's browser needs to build the museum. */
export async function exhibition(plan: Plan, which: 'visible' | 'published' = 'published') {
  const [settings, photos] = await Promise.all([getSettings(), listPhotos(which)]);
  const shown = new Set(photos.map((p) => p.id));
  // File names are the admin's own business, and so are photographs that are hidden.
  const rooms = plan.rooms.map((r) => ({
    ...r,
    music: r.music && { src: r.music.src, volume: r.music.volume },
    photos: r.photos.filter((p) => shown.has(p.id)),
  }));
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
