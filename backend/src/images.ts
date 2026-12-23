import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from './config.ts';

/**
 * Longest edge of each rendition. The 3D scene streams them in order:
 * placeholder (inline) → medium (walking past) → large (inspecting).
 */
export const RENDITIONS = [
  { name: 'thumb', edge: 480, quality: 76 },
  { name: 'medium', edge: 1280, quality: 82 },
  { name: 'large', edge: 3200, quality: 86 },
] as const;

const EXTENSIONS: Record<string, string> = {
  jpeg: 'jpg', png: 'png', webp: 'webp', tiff: 'tif', heif: 'avif', gif: 'gif',
};

sharp.cache(false);

export class UnsupportedImageError extends Error {}

/** One image at a time: a batch of 60-megapixel files must not exhaust memory. */
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(job, job);
  queue = result.catch(() => {});
  return result;
}

const photoDir = (id: string) => path.join(config.publicDir, id);
const originalPath = (id: string, ext: string) => path.join(config.originalsDir, `${id}.${ext}`);

export interface ProcessedImage {
  width: number;
  height: number;
  placeholder: string;
  ext: string;
}

/** Creates every rendition for `id` from the file at `source`, then keeps `source` as the original. */
export function ingestImage(id: string, source: string): Promise<ProcessedImage> {
  return enqueue(async () => {
    let format: string | undefined;
    let compression: string | undefined;
    try {
      ({ format, compression } = await sharp(source).metadata());
    } catch {
      throw new UnsupportedImageError('This file is not an image format the server can read. Use JPEG, PNG, WebP, TIFF or AVIF.');
    }
    if (compression === 'hevc') throw new UnsupportedImageError('HEIC is not supported. Export the photo as JPEG first.');
    const ext = EXTENSIONS[format ?? ''];
    if (!ext) throw new UnsupportedImageError(`${format ?? 'This format'} is not supported. Use JPEG, PNG, WebP, TIFF or AVIF.`);

    const dir = photoDir(id);
    await fs.mkdir(dir, { recursive: true });
    try {
      // Decode, rotate and downscale the original once; the smaller sizes derive from that.
      const top = RENDITIONS.at(-1)!;
      const { data, info } = await sharp(source, { failOn: 'error' })
        .autoOrient()
        .resize({ width: top.edge, height: top.edge, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });
      const base = () => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });

      // sharp strips metadata by default, so nothing private travels with these.
      for (const { name, edge, quality } of RENDITIONS) {
        await base()
          .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
          .webp({ quality, effort: 4 })
          .toFile(path.join(dir, `${name}.webp`));
      }
      const tiny = await base().resize({ width: 24, height: 24, fit: 'inside' }).webp({ quality: 50 }).toBuffer();

      await fs.rename(source, originalPath(id, ext));
      return {
        width: info.width,
        height: info.height,
        placeholder: `data:image/webp;base64,${tiny.toString('base64')}`,
        ext,
      };
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true });
      if (error instanceof Error && /unsupported|corrupt|premature|invalid|pixel limit/i.test(error.message)) {
        throw new UnsupportedImageError('The image is damaged or too large to process.');
      }
      throw error;
    }
  });
}

export async function deleteImage(id: string, ext: string): Promise<void> {
  await Promise.all([
    fs.rm(photoDir(id), { recursive: true, force: true }),
    fs.rm(originalPath(id, ext), { force: true }),
  ]);
}

export async function prepareStorage(): Promise<void> {
  await fs.rm(config.tmpDir, { recursive: true, force: true });
  await Promise.all([config.publicDir, config.originalsDir, config.tmpDir].map((d) => fs.mkdir(d, { recursive: true })));
}
