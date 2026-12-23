import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, ApiError, sendFile } from '../../lib/api.ts';
import type { Plan } from '../../museum/plan.ts';
import type { Plans } from '../types.ts';
import { changeRoom } from './edit.ts';
import { createSaver } from './saver.ts';

interface History {
  past: Plan[];
  plan: Plan;
  future: Plan[];
}

type Step = { do: Plan | ((plan: Plan) => Plan) } | 'undo' | 'redo';

/** For comparing: the database keeps keys in an order of its own. */
export const canonical = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

function history(h: History, step: Step): History {
  if (step === 'undo') return h.past.length ? { past: h.past.slice(0, -1), plan: h.past.at(-1)!, future: [h.plan, ...h.future] } : h;
  if (step === 'redo') return h.future.length ? { past: [...h.past, h.plan], plan: h.future[0]!, future: h.future.slice(1) } : h;
  const next = typeof step.do === 'function' ? step.do(h.plan) : step.do;
  return canonical(next) === canonical(h.plan) ? h : { past: [...h.past.slice(-99), h.plan], plan: next, future: [] };
}

/** A music file on its way to a room, or why it did not get there. */
export type Upload = { sent: number } | { error: string };

export interface Draft {
  plan: Plan;
  published: Plan;
  canUndo: boolean;
  canRedo: boolean;
  /** What a drag would make of the plan, until it is let go. */
  live: Plan | null;
  setLive: (plan: Plan | null) => void;
  /** One step to undo. */
  commit: (next: Plan) => void;
  /** The same for something that was uploaded: it waits for a drag to end, which would otherwise undo it. */
  add: (change: (plan: Plan) => Plan) => void;
  undo: () => void;
  redo: () => void;
  unsaved: boolean;
  /** The last attempt to save did not reach the server. */
  failed: boolean;
  save: () => Promise<void>;
  publish: () => Promise<void>;
  /** After the server has changed the plans itself. */
  reload: () => Promise<void>;
  uploads: Readonly<Record<string, Upload>>;
  addMusic: (roomId: string, file: File) => Promise<void>;
}

/** The plan being worked on. It outlives the editor, so going to another section interrupts neither saving nor uploads. */
export function useDraft(initial: Plans, onError: (e: unknown) => void): Draft {
  const [{ past, plan, future }, step] = useReducer(history, { past: [], plan: initial.draft, future: [] });
  const [published, setPublished] = useState(initial.published);
  const [saved, setSaved] = useState(initial.draft);
  const [failed, setFailed] = useState(false);
  const [uploads, setUploads] = useState<Record<string, Upload>>({});
  const [live, setLive] = useState<Plan | null>(null);
  const [waiting, setWaiting] = useState<((plan: Plan) => Plan)[]>([]);

  const latest = useRef(plan);
  latest.current = plan;
  const [send] = useState(() => createSaver(plan, (body) => api('/admin/plan', { method: 'PUT', body }), setSaved));
  const save = useCallback(async () => {
    try {
      await send(latest.current);
      setFailed(false);
    } catch (e) {
      setFailed(true);
      throw e;
    }
  }, [send]);
  useEffect(() => {
    const timer = window.setTimeout(() => save().catch(onError), 600);
    return () => window.clearTimeout(timer);
  }, [plan, save, onError]);
  // Once saving works again, the message that it did not is out of date.
  useEffect(() => (failed ? () => onError(null) : undefined), [failed, onError]);

  const unsaved = saved !== plan;
  const busy = unsaved || waiting.length > 0 || Object.values(uploads).some((u) => 'sent' in u);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const publish = useCallback(async () => {
    await save();
    setPublished((await api<Plans>('/admin/plan/publish', { method: 'POST' })).published);
  }, [save]);

  const reload = useCallback(async () => {
    const plans = await api<Plans>('/admin/plan');
    step({ do: plans.draft });
    setPublished(plans.published);
  }, []);

  const add = useCallback((change: (plan: Plan) => Plan) => setWaiting((all) => [...all, change]), []);
  useEffect(() => {
    if (live || !waiting.length) return;
    step({ do: (now) => waiting.reduce((p, change) => change(p), now) });
    setWaiting([]);
  }, [live, waiting]);

  const addMusic = useCallback(async (roomId: string, file: File) => {
    const report = (upload: Upload | null) =>
      setUploads(({ [roomId]: _, ...rest }) => (upload ? { ...rest, [roomId]: upload } : rest));
    report({ sent: 0 });
    try {
      const track = await sendFile<{ src: string; name: string }>('/admin/music', 'music', file, (n) => report({ sent: n }));
      add((p) => {
        const room = p.rooms.find((r) => r.id === roomId);
        return room ? changeRoom(p, roomId, { music: { ...track, volume: room.music?.volume ?? 0.6 } }) : p;
      });
      report(null);
    } catch (e) {
      report({ error: (e as Error).message });
      if (e instanceof ApiError && e.status === 401) onError(e);
    }
  }, [add, onError]);

  return {
    plan, published, live, setLive, unsaved, failed, save, publish, reload, uploads, add, addMusic,
    canUndo: past.length > 0, canRedo: future.length > 0,
    commit: useCallback((next: Plan) => step({ do: next }), []),
    undo: useCallback(() => step('undo'), []),
    redo: useCallback(() => step('redo'), []),
  };
}
