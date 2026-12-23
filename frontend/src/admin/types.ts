import type { ExifField, ExifValues, Photo, RoomSetup } from '../museum/types.ts';

export interface AdminPhoto extends Photo {
  visible: boolean;
  originalName: string;
  exifFile: ExifValues;
  exifEdits: ExifValues;
  exifHidden: ExifField[];
  showExif: boolean;
  isSample: boolean;
}

export type PhotoPatch = Partial<Pick<AdminPhoto, 'title' | 'caption' | 'roomId' | 'visible' | 'showExif' | 'exifEdits' | 'exifHidden'>>;

export type AdminRoom = Omit<RoomSetup, 'music'> & { music: { src: string; name: string } | null };

export interface Settings {
  title: string;
  subtitle: string;
  intro: string;
  roomNames: Record<string, string>;
}

export interface Session {
  signedIn: boolean;
  defaultPassword: boolean;
}
