import { useCallback, useRef, useState } from 'react';
import { sendFile, type ApiError } from '../lib/api.ts';
import type { AdminPhoto } from './types.ts';

export const ACCEPT = 'image/jpeg,image/png,image/webp,image/tiff,image/avif';

export interface Upload {
  key: number;
  name: string;
  /** 0–1 while sending; 1 means the server is making the web versions. */
  sent: number;
  state: 'waiting' | 'sending' | 'done' | 'failed';
  error?: string;
}

interface Result {
  created: AdminPhoto[];
  failed: { name: string; error: string }[];
}

const send = (file: File, roomId: string | null, onProgress: (sent: number) => void) =>
  sendFile<Result>(`/admin/photos${roomId ? '?held=true' : ''}`, 'photos', file, onProgress);

const PARALLEL = 2;

/** Sends files individually, two at a time, so one failure or huge file never holds up the rest. */
export function useUploads(onCreated: (photos: AdminPhoto[], roomId: string | null) => void, onError: (e: unknown) => void) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const queue = useRef<{ key: number; file: File; roomId: string | null }[]>([]);
  const active = useRef(0);
  const nextKey = useRef(1);

  const patch = (key: number, change: Partial<Upload>) =>
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...change } : u)));

  const pump = useCallback(() => {
    while (active.current < PARALLEL && queue.current.length) {
      const { key, file, roomId } = queue.current.shift()!;
      active.current++;
      patch(key, { state: 'sending' });
      send(file, roomId, (sent) => patch(key, { sent }))
        .then(({ created, failed }) => {
          if (created.length) onCreated(created, roomId);
          patch(key, failed[0] ? { state: 'failed', error: failed[0].error } : { state: 'done', sent: 1 });
        })
        .catch((error: ApiError) => {
          patch(key, { state: 'failed', error: error.message });
          if (error.status === 401) onError(error);
        })
        .finally(() => {
          active.current--;
          pump();
        });
    }
  }, [onCreated, onError]);

  const add = useCallback((files: Iterable<File>, roomId: string | null = null) => {
    const fresh = [...files].map((file) => ({ key: nextKey.current++, file, roomId }));
    if (!fresh.length) return;
    queue.current.push(...fresh);
    setUploads((list) => [
      ...list.filter((u) => u.state !== 'done'),
      ...fresh.map(({ key, file }): Upload => ({ key, name: file.name, sent: 0, state: 'waiting' })),
    ]);
    pump();
  }, [pump]);

  const clear = useCallback(() => setUploads((list) => list.filter((u) => u.state === 'waiting' || u.state === 'sending')), []);
  return { uploads, add, clear };
}
