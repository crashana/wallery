import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../auth.ts';
import { config } from '../config.ts';
import { EXIF_FIELDS } from '../exif.ts';
import { UnsupportedImageError } from '../images.ts';
import {
  createPhoto,
  deletePhotos,
  listPhotos,
  orderPhotos,
  toAdmin,
  updatePhotos,
  type PhotoPatch,
} from '../photos.ts';
import { saveMusic, sweepMusic, touchMusic, UnsupportedAudioError } from '../music.ts';
import { faultIn, getPlans, InvalidPlanError, ORIGINAL_PLAN, planSchema, publishDraft, saveDraft, type Plan } from '../plan.ts';
import { addSamples, removeSamples } from '../samples.ts';
import { getSettings, saveSettings, type Settings } from '../settings.ts';
import { exhibition } from './public.ts';

const uuid = { type: 'string', format: 'uuid' } as const;
const ids = { type: 'array', items: uuid, minItems: 1, maxItems: 2000 } as const;

const patch = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string', maxLength: 200 },
    caption: { type: 'string', maxLength: 2000 },
    visible: { type: 'boolean' },
    held: { type: 'boolean' },
    showExif: { type: 'boolean' },
    exifEdits: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(EXIF_FIELDS.map((f) => [f, { type: 'string', maxLength: 200 }])),
    },
    exifHidden: { type: 'array', items: { type: 'string', enum: [...EXIF_FIELDS] }, uniqueItems: true },
  },
} as const;

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', requireAdmin);

  app.get('/photos', async () => (await listPhotos()).map(toAdmin));

  /**
   * Accepts any number of files. One bad file is reported without failing the
   * rest. `held` keeps them from visitors until the draft is published: they are
   * meant for one of its rooms.
   */
  app.post<{ Querystring: { held?: boolean } }>(
    '/photos',
    { schema: { querystring: { type: 'object', properties: { held: { type: 'boolean' } } } } },
    async (request, reply) => {
      const created = [];
      const failed: { name: string; error: string }[] = [];

      for await (const part of request.files()) {
        const name = path.basename(part.filename || 'photo');
        const temp = path.join(config.tmpDir, crypto.randomUUID());
        try {
          await pipeline(part.file, createWriteStream(temp));
          if (part.file.truncated) {
            failed.push({ name, error: `Larger than the ${config.maxUploadBytes / 1048576} MB limit.` });
            continue;
          }
          created.push(toAdmin(await createPhoto({ file: temp, originalName: name, held: request.query.held ?? false })));
        } catch (error) {
          if (!(error instanceof UnsupportedImageError)) request.log.error(error);
          failed.push({
            name,
            error: error instanceof UnsupportedImageError ? error.message : 'The server could not process this file.',
          });
        } finally {
          await fs.rm(temp, { force: true });
        }
      }
      if (!created.length && !failed.length) return reply.code(400).send({ error: 'No files were sent.' });
      return reply.code(created.length ? 201 : 422).send({ created, failed });
    },
  );

  app.patch<{ Params: { id: string }; Body: PhotoPatch }>(
    '/photos/:id',
    { schema: { params: { type: 'object', properties: { id: uuid } }, body: patch } },
    async (request, reply) => {
      const [photo] = await updatePhotos([request.params.id], request.body);
      if (!photo) return reply.code(404).send({ error: 'That photo no longer exists, or nothing was changed.' });
      return toAdmin(photo);
    },
  );

  app.patch<{ Body: { ids: string[]; patch: PhotoPatch } }>(
    '/photos',
    { schema: { body: { type: 'object', required: ['ids', 'patch'], properties: { ids, patch } } } },
    async (request) => (await updatePhotos(request.body.ids, request.body.patch)).map(toAdmin),
  );

  app.post<{ Body: { ids: string[] } }>(
    '/photos/delete',
    { schema: { body: { type: 'object', required: ['ids'], properties: { ids } } } },
    async (request) => ({ deleted: await deletePhotos(request.body.ids) }),
  );

  app.put<{ Body: { ids: string[] } }>(
    '/photos/order',
    { schema: { body: { type: 'object', required: ['ids'], properties: { ids: { ...ids, maxItems: 5000 } } } } },
    async (request) => {
      await orderPhotos(request.body.ids);
      return { ok: true };
    },
  );

  app.get('/settings', getSettings);

  app.put<{ Body: Settings }>(
    '/settings',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title', 'subtitle', 'intro'],
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 80 },
            subtitle: { type: 'string', maxLength: 120 },
            intro: { type: 'string', maxLength: 900 },
          },
        },
      },
    },
    (request) => saveSettings(request.body),
  );

  app.get('/plan', getPlans);
  app.get('/plan/original', async () => JSON.parse(ORIGINAL_PLAN) as Plan);

  // A draft may be unfinished, so only its shape is checked.
  app.put<{ Body: Plan }>('/plan', { schema: { body: planSchema }, bodyLimit: 4194304 }, async (request) => {
    await touchMusic(await saveDraft(request.body));
    return { fault: faultIn(request.body) };
  });

  app.post('/plan/publish', async (request, reply) => {
    try {
      await touchMusic(await publishDraft());
      const plans = await getPlans();
      await sweepMusic([plans.draft, plans.published]).catch((error) => request.log.error(error));
      return plans;
    } catch (error) {
      if (error instanceof InvalidPlanError) return reply.code(422).send({ error: error.message });
      throw error;
    }
  });

  /** The museum as it would be if the draft were published. */
  app.get('/preview', async () => exhibition((await getPlans()).draft, 'visible'));

  /** Only stores the file. It plays once a room in the plan asks for it. */
  app.post('/music', async (request, reply) => {
    const part = await request.file();
    if (!part) return reply.code(400).send({ error: 'No file was sent.' });
    const temp = path.join(config.tmpDir, crypto.randomUUID());
    try {
      await pipeline(part.file, createWriteStream(temp));
      if (part.file.truncated) return reply.code(413).send({ error: `Larger than the ${config.maxUploadBytes / 1048576} MB limit.` });
      return reply.code(201).send(await saveMusic(temp, path.basename(part.filename || 'music')));
    } catch (error) {
      if (error instanceof UnsupportedAudioError) return reply.code(422).send({ error: error.message });
      throw error;
    } finally {
      await fs.rm(temp, { force: true });
    }
  });

  app.post('/samples', async () => ({ created: await addSamples() }));
  app.delete('/samples', async () => ({ deleted: await removeSamples() }));
}
