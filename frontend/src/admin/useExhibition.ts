import { useDeferredValue, useMemo } from 'react';
import { hangExhibition, type Hang } from '../museum/hang.ts';
import { layOut, type FloorPlan, type Plan } from '../museum/plan.ts';
import { problemsIn, type Problem } from './plan/problems.ts';
import { canonical, type Draft } from './plan/useDraft.ts';
import type { AdminPhoto } from './types.ts';

export interface Exhibition {
  /** The draft, or what a drag would make of it. */
  plan: Plan;
  layout: FloorPlan;
  /** The very same hang the museum computes, so the office cannot disagree with the walls. */
  hang: Hang<AdminPhoto>;
  problems: Problem[];
  /** Some problem keeps the draft from being published. */
  serious: boolean;
  /** Differs from what visitors see. */
  changed: boolean;
}

/** What the draft amounts to. */
export function useExhibition(draft: Draft, photos: AdminPhoto[] | null): Exhibition {
  const plan = draft.live ?? draft.plan;
  const settled = useDeferredValue(plan);
  // While something is dragged the pictures may lag behind; after that they are where they belong at once.
  const steady = draft.live ? settled : plan;
  const layout = useMemo(() => layOut(plan), [plan]);
  const hang = useMemo(() => hangExhibition(layOut(steady), (photos ?? []).filter((p) => p.visible)), [steady, photos]);
  const problems = useMemo(() => problemsIn(settled), [settled]);

  const changed = useMemo(() => {
    // A photograph that was deleted is gone from both, whatever the plans still say.
    const known = photos && new Set(photos.map((p) => p.id));
    const relevant = (p: Plan) => canonical(known ? { ...p, rooms: p.rooms.map((r) => ({ ...r, photos: r.photos.filter((h) => known.has(h.id)) })) } : p);
    return relevant(draft.plan) !== relevant(draft.published) || !!photos?.some((p) => p.held);
  }, [draft.plan, draft.published, photos]);
  return { plan, layout, hang, problems, serious: problems.some((p) => p.serious), changed };
}
