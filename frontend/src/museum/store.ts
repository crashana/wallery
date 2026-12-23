import { create } from 'zustand';

export type Phase = 'loading' | 'title' | 'exploring';
export type Quality = 'high' | 'medium' | 'low';

interface MuseumState {
  phase: Phase;
  /** 0–1 while the building is being lit. */
  progress: number;
  /** The photograph being inspected. */
  focusId: string | null;
  /** The photograph within reach: under the pointer, or right in front of the visitor. */
  nearId: string | null;
  /** Whether a click at the pointer would open something; drives the cursor. */
  hovering: boolean;
  roomId: string;
  locked: boolean;
  /** Becomes true once the visitor has walked and looked around; retires the hints. */
  oriented: boolean;
  mapOpen: boolean;
  sound: boolean;
  veiled: boolean;
  quality: Quality;
  set: (patch: Partial<MuseumState>) => void;
}

const SOUND_KEY = 'museum-sound';

export const useMuseum = create<MuseumState>()((set) => ({
  phase: 'loading',
  progress: 0,
  focusId: null,
  nearId: null,
  hovering: false,
  roomId: 'foyer',
  locked: false,
  oriented: false,
  mapOpen: false,
  sound: localStorage.getItem(SOUND_KEY) !== 'off',
  veiled: false,
  quality: 'high',
  set: (patch) => {
    if (patch.sound !== undefined) localStorage.setItem(SOUND_KEY, patch.sound ? 'on' : 'off');
    set(patch);
  },
}));
