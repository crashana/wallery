import crypto from 'node:crypto';
import path from 'node:path';
import { pool } from './db.ts';
import { publicExif, readMetadata, type ExifValues } from './exif.ts';
import { deleteImage, ingestImage } from './images.ts';

export interface PhotoRow {
  id: string;
  title: string;
  caption: string;
  held: boolean;
  position: number;
  visible: boolean;
  width: number;
  height: number;
  placeholder: string;
  original_name: string;
  original_ext: string;
  exif_file: ExifValues;
  exif_edits: ExifValues;
  exif_hidden: string[];
  show_exif: boolean;
  is_sample: boolean;
}

const media = (id: string) => ({
  thumb: `/media/${id}/thumb.webp`,
  medium: `/media/${id}/medium.webp`,
  large: `/media/${id}/large.webp`,
});

export const toPublic = (p: PhotoRow) => ({
  id: p.id,
  title: p.title,
  caption: p.caption,
  width: p.width,
  height: p.height,
  placeholder: p.placeholder,
  src: media(p.id),
  exif: publicExif(p),
});

export const toAdmin = (p: PhotoRow) => ({
  ...toPublic(p),
  visible: p.visible,
  held: p.held,
  originalName: p.original_name,
  exifFile: p.exif_file,
  exifEdits: p.exif_edits,
  exifHidden: p.exif_hidden,
  showExif: p.show_exif,
  isSample: p.is_sample,
});

const WHICH = { all: '', visible: 'WHERE visible', published: 'WHERE visible AND NOT held' };

export async function listPhotos(which: keyof typeof WHICH = 'all'): Promise<PhotoRow[]> {
  const { rows } = await pool.query<PhotoRow>(`SELECT * FROM photos ${WHICH[which]} ORDER BY position, created_at, id`);
  return rows;
}

/** Camera filenames ("DSC_0412", "IMG-2041", "P1020304") are not titles; "rain on 5th.jpg" is. */
export function titleFromFilename(filename: string): string {
  const stem = path.parse(filename).name.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const letters = stem.replace(/[^\p{L}]/gu, '').length;
  const digits = stem.replace(/\D/g, '').length;
  if (letters < 3 || digits >= letters) return '';
  if (/^(img|dsc[fn]?|dscf|pxl|dji|mvimg|screenshot|photo|image|untitled|scan)[\s\-(]*\d*/i.test(stem) && digits > 0) return '';
  const spaced = stem.includes(' ') ? stem : stem.replace(/-+/g, ' ');
  // Georgian has no sentence case: toUpperCase() would yield an all-caps Mtavruli letter.
  if (/^\p{Script=Georgian}/u.test(spaced)) return spaced;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export interface NewPhoto {
  file: string;
  originalName: string;
  /** Kept from visitors until the draft is published. */
  held?: boolean;
  isSample?: boolean;
}

/** Turns an uploaded file into a hung photograph: metadata, renditions, database row. */
export async function createPhoto({ file, originalName, held = false, isSample = false }: NewPhoto): Promise<PhotoRow> {
  const id = crypto.randomUUID();
  const meta = await readMetadata(file);
  const image = await ingestImage(id, file);
  try {
    const { rows } = await pool.query<PhotoRow>(
      `INSERT INTO photos (id, title, caption, held, position, width, height, placeholder, original_name, original_ext, exif_file, is_sample)
       VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), 0) + 1 FROM photos), $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        id,
        (meta.title || titleFromFilename(originalName)).slice(0, 200),
        meta.caption.slice(0, 2000),
        held,
        image.width,
        image.height,
        image.placeholder,
        originalName.slice(0, 255),
        image.ext,
        meta.exif,
        isSample,
      ],
    );
    return rows[0]!;
  } catch (error) {
    await deleteImage(id, image.ext);
    throw error;
  }
}

const COLUMNS = {
  title: 'title',
  caption: 'caption',
  visible: 'visible',
  held: 'held',
  showExif: 'show_exif',
  exifEdits: 'exif_edits',
  exifHidden: 'exif_hidden',
} as const;

export type PhotoPatch = Partial<{
  title: string;
  caption: string;
  visible: boolean;
  held: boolean;
  showExif: boolean;
  exifEdits: ExifValues;
  exifHidden: string[];
}>;

/** Applies the same patch to one or many photos and returns the rows that changed. */
export async function updatePhotos(ids: string[], patch: PhotoPatch): Promise<PhotoRow[]> {
  const keys = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter((k) => patch[k] !== undefined);
  if (!keys.length) return [];
  const values = keys.map((k) => patch[k]);
  const assignments = keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`).join(', ');
  const { rows } = await pool.query<PhotoRow>(
    `UPDATE photos SET ${assignments}, updated_at = now() WHERE id = ANY($1::uuid[]) RETURNING *`,
    [ids, ...values],
  );
  return rows;
}

export async function deletePhotos(ids: string[]): Promise<number> {
  const { rows } = await pool.query<{ id: string; original_ext: string }>(
    'DELETE FROM photos WHERE id = ANY($1::uuid[]) RETURNING id, original_ext',
    [ids],
  );
  await Promise.all(rows.map((r) => deleteImage(r.id, r.original_ext)));
  return rows.length;
}

/** Stores the order in which photographs are placed automatically. */
export async function orderPhotos(ids: string[]): Promise<void> {
  await pool.query(
    `UPDATE photos p SET position = t.ord, updated_at = now()
     FROM unnest($1::uuid[]) WITH ORDINALITY AS t(id, ord)
     WHERE p.id = t.id`,
    [ids],
  );
}
