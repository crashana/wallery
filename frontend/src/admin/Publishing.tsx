import { useEffect, useRef, useState } from 'react';
import type { Plan } from '../museum/plan.ts';
import { canonical, type Draft } from './plan/useDraft.ts';
import { plural } from './plural.ts';
import type { AdminPhoto } from './types.ts';
import type { Exhibition } from './useExhibition.ts';
import type { Photos } from './usePhotos.ts';

function Confirm({ before, after, photos, busy, onCancel, onConfirm }: {
  before: Plan; after: Plan; photos: AdminPhoto[]; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const old = new Map(before.rooms.map((r) => [r.id, r]));
  const has = new Set(after.rooms.map((r) => r.id));
  const known = new Set(photos.map((p) => p.id));
  const listed = (r: Plan['rooms'][number]) => r.photos.filter((p) => known.has(p.id));
  const added = after.rooms.filter((r) => !old.has(r.id));
  const gone = before.rooms.filter((r) => !has.has(r.id));
  const rehung = after.rooms.filter((r) => old.has(r.id) && canonical(listed(r)) !== canonical(listed(old.get(r.id)!)));
  // Only the ones that have not been given another room.
  const housed = new Set(after.rooms.flatMap((r) => r.photos.map((p) => p.id)));
  const homeless = (r: Plan['rooms'][number]) => listed(r).filter((p) => !housed.has(p.id)).length;
  const plain = gone.filter((r) => !homeless(r) && !r.music);
  const fresh = photos.filter((p) => p.held && p.visible).length;
  return (
    <dialog ref={dialog} onCancel={onCancel} aria-labelledby="publish-title">
      <h2 id="publish-title">Publish your changes?</h2>
      <p>Visitors walk through them the next time they open the museum.</p>
      {fresh > 0 && <p>{plural(fresh, 'new photograph')} for them to see.</p>}
      {added.length > 0 && <p>New: {added.map((r) => r.name).join(', ')}. A room opens once photographs hang in it.</p>}
      {rehung.length > 0 && <p>Photographs rearranged in: {rehung.map((r) => r.name).join(', ')}.</p>}
      {plain.length > 0 && <p>Removed: {plain.map((r) => r.name).join(', ')}.</p>}
      {gone.filter((r) => !plain.includes(r)).map((r) => {
        const n = homeless(r);
        return (
          <p key={r.id}>
            Removed: {r.name}.
            {n > 0 && ` Its ${n === 1 ? 'photograph moves' : `${n} photographs move`} to Automatic.`}
            {r.music && ` Its music, ${r.music.name}, goes with it.`}
          </p>
        );
      })}
      <div className="pair">
        <button className="button quiet" autoFocus onClick={onCancel}>Not yet</button>
        <button className="button" disabled={busy} onClick={onConfirm}>{busy ? 'Publishing…' : 'Publish'}</button>
      </div>
    </dialog>
  );
}

interface Props {
  draft: Draft;
  photos: Photos;
  exhibition: Exhibition;
  onError: (e: unknown) => void;
  /** Where a walk through the draft begins; at the entrance if not given. */
  room?: string | undefined;
  /** Nothing to say while visitors see everything as it is. */
  brief?: boolean;
}

/** Whether the draft is saved and what visitors see of it, with the buttons that go with that. */
export function Publishing({ draft, photos, exhibition, onError, room, brief = false }: Props) {
  const [state, setState] = useState<'idle' | 'asking' | 'busy'>('idle');
  const { changed, serious } = exhibition;

  const walk = async () => {
    // Opened at once: browsers block windows that appear after a wait.
    const tab = window.open('', '_blank');
    try {
      await draft.save();
      if (tab) tab.location.href = `/?draft${room ? `&room=${encodeURIComponent(room)}` : ''}`;
    } catch (e) {
      tab?.close();
      onError(e);
    }
  };
  const publish = async () => {
    setState('busy');
    try {
      await draft.publish();
      await photos.reload();
    } catch (e) {
      onError(e);
    } finally {
      setState('idle');
    }
  };

  if (brief && !changed && !draft.unsaved) return null;
  return (
    <>
      <p className="note status" role="status">
        {draft.unsaved ? (draft.failed ? 'Not saved' : 'Saving…') : !changed ? 'Published' : brief ? 'Visitors do not see the new arrangement yet' : 'Draft saved'}
      </p>
      {draft.unsaved && draft.failed && <button className="button quiet" onClick={() => draft.save().catch(onError)}>Try again</button>}
      {changed && !brief && <button className="button quiet" disabled={canonical(draft.plan) === canonical(draft.published)} onClick={() => draft.commit(draft.published)}>Discard changes</button>}
      <button className="button quiet" onClick={walk}>Walk through it</button>
      <button className="button" disabled={!changed || serious} title={serious ? 'Solve the problems marked in red on the floor plan first' : undefined} onClick={() => setState('asking')}>Publish</button>
      {state !== 'idle' && <Confirm before={draft.published} after={draft.plan} photos={photos.list ?? []} busy={state === 'busy'} onCancel={() => setState('idle')} onConfirm={publish} />}
    </>
  );
}
