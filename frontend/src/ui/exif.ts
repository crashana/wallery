import type { ExifValues } from '../museum/types.ts';

const formatDate = (iso: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  // Built as UTC and printed as UTC, so the day never shifts with the visitor's time zone.
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** EXIF as a photographer would write it under a print, not as a table of tags. */
export function exifLines(exif: ExifValues | null): { place: string; gear: string; exposure: string[] } {
  if (!exif) return { place: '', gear: '', exposure: [] };
  const iso = exif.iso && (/^\d/.test(exif.iso) ? `ISO ${exif.iso}` : exif.iso);
  return {
    place: [exif.location, exif.date && formatDate(exif.date)].filter(Boolean).join(', '),
    gear: [exif.camera, exif.lens].filter(Boolean).join(', '),
    exposure: [exif.focalLength, exif.aperture, exif.shutter, iso].filter((v): v is string => !!v),
  };
}
