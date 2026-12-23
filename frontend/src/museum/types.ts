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

/** How a room is lit and what plays in it; set in the admin panel. */
export interface RoomSetup {
  /** null: as the room was designed. */
  lighting: string | null;
  brightness: number;
  volume: number;
  music: { src: string } | null;
}

export interface Exhibition {
  title: string;
  subtitle: string;
  intro: string;
  roomNames: Record<string, string>;
  /** Only rooms that were changed are listed. */
  rooms: Record<string, RoomSetup>;
  photos: Photo[];
}

export type Artwork = HungArtwork<Photo>;
