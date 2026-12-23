import type { Plan } from './plan.ts';
import type { Artwork as HungArtwork, Hangable } from './hang.ts';

export type ExifField = 'camera' | 'lens' | 'focalLength' | 'aperture' | 'shutter' | 'iso' | 'date' | 'location';
export type ExifValues = Partial<Record<ExifField, string>>;

export interface Photo extends Hangable {
  title: string;
  caption: string;
  placeholder: string;
  src: { thumb: string; medium: string; large: string };
  exif: ExifValues | null;
}

export interface Exhibition {
  title: string;
  subtitle: string;
  intro: string;
  plan: Plan;
  photos: Photo[];
  /** The room a walk through the draft begins in, instead of at the entrance. */
  from?: string | undefined;
}

export type Artwork = HungArtwork<Photo>;
