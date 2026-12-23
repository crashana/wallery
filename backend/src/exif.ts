import exifr from 'exifr';

/** Fields a plaque can show, in display order. `location` is only ever typed in. */
export const EXIF_FIELDS = [
  'camera',
  'lens',
  'focalLength',
  'aperture',
  'shutter',
  'iso',
  'date',
  'location',
] as const;

export type ExifField = (typeof EXIF_FIELDS)[number];
export type ExifValues = Partial<Record<ExifField, string>>;

export interface FileMetadata {
  exif: ExifValues;
  title: string;
  caption: string;
}

const clean = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\0/g, '').replace(/\s+/g, ' ').trim() : '';

const trimNumber = (value: number, digits = 1): string => String(Number(value.toFixed(digits)));

const positive = (value: unknown): number | undefined => {
  const n = Array.isArray(value) ? value[0] : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined;
};

/** "NIKON CORPORATION" + "NIKON Z 6" → "Nikon Z 6"; "SONY" + "ILCE-7M4" → "Sony ILCE-7M4". */
export function formatCamera(make: unknown, model: unknown): string {
  const modelName = clean(model);
  let brand = clean(make)
    .replace(/\b(corporation|corp\.?|co\.?,?\s*ltd\.?|ltd\.?|imaging|company|camera ag|optical|inc\.?)\b/gi, '')
    .replace(/[,.\s]+$/g, '')
    .trim();
  if (/^[A-Z ]{4,}$/.test(brand)) brand = brand.charAt(0) + brand.slice(1).toLowerCase();
  if (!modelName) return brand;
  if (!brand) return modelName;
  const first = brand.split(' ')[0]!;
  if (modelName.toLowerCase().startsWith(first.toLowerCase())) return first + modelName.slice(first.length);
  return `${brand} ${modelName}`;
}

export function formatShutter(seconds: unknown): string {
  const s = positive(seconds);
  if (s === undefined) return '';
  // Cameras report 0.3, 0.5 … as such, but anything faster as a fraction.
  if (s >= 0.3) return `${trimNumber(s)} s`;
  return `1/${Math.round(1 / s)} s`;
}

/** EXIF dates are wall-clock time with no zone, so they stay strings throughout. */
export function formatDate(value: unknown): string {
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2})/.exec(clean(value));
  if (!match || match[1] === '0000') return '';
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function toExifValues(tags: Record<string, unknown>): ExifValues {
  const focal = positive(tags.FocalLength);
  const equivalent = positive(tags.FocalLengthIn35mmFormat);
  const aperture = positive(tags.FNumber);
  const iso = positive(tags.ISO ?? tags.PhotographicSensitivity);

  let focalLength = '';
  if (focal !== undefined) {
    focalLength = `${trimNumber(focal)} mm`;
    if (equivalent !== undefined && Math.abs(equivalent - focal) > 1) {
      focalLength += ` (${trimNumber(equivalent, 0)} mm equiv.)`;
    }
  }

  const all: ExifValues = {
    camera: formatCamera(tags.Make, tags.Model),
    lens: clean(tags.LensModel) || clean(tags.Lens),
    focalLength,
    aperture: aperture === undefined ? '' : `f/${trimNumber(aperture)}`,
    shutter: formatShutter(tags.ExposureTime),
    iso: iso === undefined ? '' : String(Math.round(iso)),
    date: formatDate(tags.DateTimeOriginal ?? tags.CreateDate),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as ExifValues;
}

/**
 * Reads what a plaque needs and nothing more. GPS is deliberately never parsed:
 * a street photographer's position should not leak onto a public page.
 */
export async function readMetadata(file: string): Promise<FileMetadata> {
  let tags: Record<string, unknown> = {};
  try {
    tags =
      (await exifr.parse(file, {
        tiff: true,
        exif: true,
        gps: false,
        iptc: true,
        xmp: true,
        reviveValues: false,
        translateValues: true,
        mergeOutput: true,
      })) ?? {};
  } catch {
    // Missing or malformed metadata is normal for street scans and exports.
  }
  const text = (value: unknown): string =>
    clean(value && typeof value === 'object' && 'value' in value ? (value as { value: unknown }).value : value);
  return {
    exif: toExifValues(tags),
    title: text(tags.ObjectName) || text(tags.title),
    caption: text(tags.Caption) || text(tags.description),
  };
}

/** What the public sees: the file's values, overlaid with edits, minus hidden fields. */
export function publicExif(photo: {
  exif_file: ExifValues;
  exif_edits: ExifValues;
  exif_hidden: string[];
  show_exif: boolean;
}): ExifValues | null {
  if (!photo.show_exif) return null;
  const out: ExifValues = {};
  for (const field of EXIF_FIELDS) {
    if (photo.exif_hidden.includes(field)) continue;
    const value = photo.exif_edits[field] || photo.exif_file[field];
    if (value) out[field] = value;
  }
  return Object.keys(out).length ? out : null;
}
