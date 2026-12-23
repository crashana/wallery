import type { Plan } from '../museum/plan.ts';
import type { ExifField, ExifValues, Photo } from '../museum/types.ts';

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

export interface Settings {
  title: string;
  subtitle: string;
  intro: string;
}

/** What visitors see, and what is being worked on. */
export interface Plans {
  draft: Plan;
  published: Plan;
}

export interface Session {
  signedIn: boolean;
  defaultPassword: boolean;
}
