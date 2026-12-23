import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import type { AdminPhoto, PhotoPatch } from './types.ts';
import { useUploads, type Upload } from './uploads.ts';

export interface Photos {
  /** Null until they have been fetched. */
  list: AdminPhoto[] | null;
  saving: boolean;
  reload: () => Promise<void>;
  patch: (ids: string[], patch: PhotoPatch) => Promise<void>;
  remove: (ids: string[]) => Promise<void>;
  /** The order in which the museum places the ones that belong to no room. */
  order: (next: AdminPhoto[]) => Promise<void>;
  samples: (method: 'POST' | 'DELETE') => Promise<void>;
  uploads: Upload[];
  add: (files: Iterable<File>, roomId?: string | null) => void;
  clearUploads: () => void;
}

/** The photographs, shared by every section. Titles, details and visibility change for visitors at once; rooms and places belong to the plan. */
export function usePhotos(onArrived: (ids: string[], roomId: string) => void, onError: (e: unknown) => void): Photos {
  const [list, setList] = useState<AdminPhoto[] | null>(null);
  const [saving, setSaving] = useState(0);

  const reload = useCallback(() => api<AdminPhoto[]>('/admin/photos').then(setList, onError), [onError]);
  useEffect(() => void reload(), [reload]);

  const onCreated = useCallback((created: AdminPhoto[], roomId: string | null) => {
    setList((all) => [...(all ?? []), ...created]);
    if (roomId) onArrived(created.map((p) => p.id), roomId);
  }, [onArrived]);
  const { uploads, add, clear } = useUploads(onCreated, onError);

  const working = useCallback(async (job: () => Promise<unknown>) => {
    setSaving((n) => n + 1);
    try {
      await job();
    } catch (e) {
      onError(e);
      await reload();
    } finally {
      setSaving((n) => n - 1);
    }
  }, [onError, reload]);

  const patch = useCallback((ids: string[], change: PhotoPatch) => {
    const set = new Set(ids);
    setList((all) => all?.map((p) => (set.has(p.id) ? { ...p, ...change } : p)) ?? null);
    return working(() => api('/admin/photos', { method: 'PATCH', body: { ids, patch: change } }));
  }, [working]);

  const remove = useCallback((ids: string[]) => {
    const set = new Set(ids);
    setList((all) => all?.filter((p) => !set.has(p.id)) ?? null);
    return working(() => api('/admin/photos/delete', { method: 'POST', body: { ids } }));
  }, [working]);

  const order = useCallback((next: AdminPhoto[]) => {
    setList(next);
    return working(() => api('/admin/photos/order', { method: 'PUT', body: { ids: next.map((p) => p.id) } }));
  }, [working]);

  const samples = useCallback(async (method: 'POST' | 'DELETE') => {
    await working(() => api('/admin/samples', { method }));
    await reload();
  }, [working, reload]);

  return { list, saving: saving > 0, reload, patch, remove, order, samples, uploads, add, clearUploads: clear };
}
