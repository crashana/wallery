import { useMemo, useRef, useState, useEffect, type DragEvent } from 'react';
import { comfortableCapacity, isKnownRoom } from '../museum/hang.ts';
import { hangingRooms } from '../museum/plan.ts';
import { Editor } from './Editor.tsx';
import type { Draft } from './plan/useDraft.ts';
import { plural } from './plural.ts';
import { Publishing } from './Publishing.tsx';
import type { AdminPhoto } from './types.ts';
import type { Exhibition } from './useExhibition.ts';
import { ACCEPT } from './uploads.ts';
import type { Photos } from './usePhotos.ts';
import { isByHand, reorder, roomOf, sendTo } from './walls/hanging.ts';

const DRAG_TYPE = 'application/x-museum-photos';

interface Section {
  id: string | null;
  name: string;
  note: string;
  photos: AdminPhoto[];
}

function ConfirmDelete({ photos, onCancel, onConfirm }: { photos: AdminPhoto[]; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const what = photos.length === 1 ? `“${photos[0]!.title || photos[0]!.originalName}”` : plural(photos.length, 'photograph');
  return (
    <dialog ref={dialog} onCancel={onCancel} aria-labelledby="confirm-title">
      <h2 id="confirm-title">Delete {what}?</h2>
      <p>
        {photos.length === 1
          ? 'The original file and everything written about it are erased. To take it off the wall and keep it, hide it instead.'
          : 'The original files and everything written about them are erased. To take them off the walls and keep them, hide them instead.'}
      </p>
      <div className="pair">
        <button className="button quiet" autoFocus onClick={onCancel}>Keep</button>
        <button className="button danger" onClick={onConfirm}>Delete</button>
      </div>
    </dialog>
  );
}

interface Props {
  draft: Draft;
  photos: Photos;
  exhibition: Exhibition;
  onError: (e: unknown) => void;
  openId: string | null;
  onOpen: (id: string | null) => void;
  /** Opens the walls of a room. */
  onArrange: (roomId: string) => void;
}

export function Photographs({ draft, photos: shelf, exhibition, onError, openId, onOpen, onArrange }: Props) {
  const { list: photos, patch: patchMany, add } = shelf;
  const { layout, hang } = exhibition;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [samplesBusy, setSamplesBusy] = useState(false);
  const [target, setTarget] = useState<{ section: string | null; before: string | null } | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const rooms = useMemo(() => hangingRooms(layout), [layout]);
  const nameOf = (id: string) => layout.room(id)?.name ?? '';
  /** The room a photograph was given, if photographs can hang there. */
  const homeOf = (id: string): string | null => {
    const room = roomOf(draft.plan, id)?.id ?? null;
    return isKnownRoom(layout, room) ? room : null;
  };
  const placed = useMemo(() => new Map(hang.artworks.map((a) => [a.photo.id, a.roomId])), [hang]);
  const unplaced = useMemo(() => new Set(hang.unplaced.map((p) => p.id)), [hang]);

  const sections = useMemo((): Section[] => {
    const left = new Map((photos ?? []).map((p) => [p.id, p]));
    const own = rooms.map((r) => r.photos.flatMap(({ id }) => {
      const photo = left.get(id);
      left.delete(id);
      return photo ?? [];
    }));
    return [
      { id: null, name: 'Automatic', note: 'The museum finds these a wall. Drag one into a room to decide yourself.', photos: [...left.values()] },
      ...rooms.map((r, i) => {
        const hanging = [...placed.values()].filter((id) => id === r.id).length;
        const room = `about ${comfortableCapacity(layout, r)} hang comfortably`;
        return { id: r.id, name: r.name, note: `${hanging ? `${hanging} on the walls` : 'Closed to visitors while empty'}, ${room}${isByHand(r) ? '. Arranged by hand' : ''}.`, photos: own[i]! };
      }),
    ];
  }, [layout, rooms, photos, placed]);

  const moveTo = (ids: string[], roomId: string | null, before: string | null) => {
    if (!photos || (before && ids.includes(before))) return;
    /** The same list with these in front of `before`. */
    const placedIn = <T,>(all: T[], idOf: (t: T) => string): T[] => {
      const rest = all.filter((t) => !ids.includes(idOf(t)));
      const at = before ? rest.findIndex((t) => idOf(t) === before) : rest.length;
      return [...rest.slice(0, at), ...all.filter((t) => ids.includes(idOf(t))), ...rest.slice(at)];
    };
    const room = draft.plan.rooms.find((r) => r.id === roomId);
    if (!room) {
      draft.commit(sendTo(draft.plan, ids, null));
      void shelf.order(placedIn(photos, (p) => p.id));
    } else if (ids.every((id) => room.photos.some((p) => p.id === id))) {
      draft.commit(reorder(draft.plan, room.id, placedIn(room.photos.map((p) => p.id), (id) => id), new Map(photos.map((p) => [p.id, p]))));
    } else draft.commit(sendTo(draft.plan, ids, room.id, before));
  };

  const step = (photo: AdminPhoto, by: -1 | 1) => {
    const section = sections.find((s) => s.photos.some((p) => p.id === photo.id))!;
    const i = section.photos.findIndex((p) => p.id === photo.id);
    if (i + by < 0 || i + by >= section.photos.length) return;
    moveTo([photo.id], section.id, section.photos[by < 0 ? i - 1 : i + 2]?.id ?? null);
  };

  const remove = (ids: string[]) => {
    setDeleting(null);
    if (openId && ids.includes(openId)) onOpen(null);
    setSelected(new Set());
    void shelf.remove(ids);
  };

  const samples = async (method: 'POST' | 'DELETE') => {
    setSamplesBusy(true);
    try {
      // The server hangs some of them in rooms, in the plan as it knows it.
      await draft.save();
      await shelf.samples(method);
      await draft.reload();
    } catch (e) {
      onError(e);
    }
    onOpen(null);
    setSelected(new Set());
    setSamplesBusy(false);
  };

  // --- Drag and drop: photographs between rooms, files from the desktop ---
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const onDrop = (e: DragEvent, roomId: string | null, before: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setTarget(null);
    setDropping(false);
    if (hasFiles(e)) add(e.dataTransfer.files, roomId);
    else {
      const ids = e.dataTransfer.getData(DRAG_TYPE);
      if (ids) moveTo(ids.split(','), roomId, before);
    }
  };
  const over = (e: DragEvent, section: string | null, before: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (hasFiles(e)) setDropping(true);
    if (target?.section !== section || target.before !== before) setTarget({ section, before });
  };

  if (!photos) return <p className="loading">Loading photographs…</p>;

  const open = photos.find((p) => p.id === openId);
  const chosen = [...selected].filter((id) => photos.some((p) => p.id === id));
  const sampleCount = photos.filter((p) => p.isSample).length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className={`workspace ${open ? 'with-editor' : ''} ${dropping ? 'dropping' : ''}`}
      onDragOver={(e) => over(e, null, null)} onDrop={(e) => onDrop(e, null, null)}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setTarget(null); setDropping(false); } }}>
      <main>
        <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />

        {!photos.length ? (
          <div className="empty">
            <h2>The walls are bare</h2>
            <p>Add your photographs, or drop them anywhere on this page. Camera details are read from each file.</p>
            <div className="pair">
              <button className="button" onClick={() => picker.current?.click()}>Add photographs</button>
              <button className="button quiet" disabled={samplesBusy} onClick={() => samples('POST')}>{samplesBusy ? 'Drawing samples…' : 'Try it with sample pictures'}</button>
            </div>
          </div>
        ) : (
          <>
            <div className="toolbar">
              {chosen.length ? (
                <>
                  <strong>{plural(chosen.length, 'photograph')} selected</strong>
                  <button className="button quiet" onClick={() => patchMany(chosen, { visible: true })}>Show</button>
                  <button className="button quiet" onClick={() => patchMany(chosen, { visible: false })}>Hide</button>
                  <select aria-label="Move selected photographs to a room" value="" onChange={(e) => moveTo(chosen, e.target.value === 'auto' ? null : e.target.value, null)}>
                    <option value="" disabled>Move to…</option>
                    <option value="auto">Automatic</option>
                    {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button className="button danger" onClick={() => setDeleting(chosen)}>Delete</button>
                  <button className="link" onClick={() => setSelected(new Set())}>Clear selection</button>
                </>
              ) : (
                <>
                  <button className="button" onClick={() => picker.current?.click()}>Add photographs</button>
                  <span className="note">{plural(photos.filter((p) => p.visible).length, 'photograph')} on display, {photos.filter((p) => !p.visible).length} hidden</span>
                  <div className="toolbar-end"><Publishing brief draft={draft} photos={shelf} exhibition={exhibition} onError={onError} /></div>
                </>
              )}
            </div>
            {unplaced.size > 0 && <p className="banner inline">There is no wall left for {plural(unplaced.size, 'photograph')}. Hide some, or make space in the rooms.</p>}
            {sampleCount > 0 && (
              <p className="banner inline">
                {plural(sampleCount, 'picture')} here {sampleCount === 1 ? 'is a sample' : 'are samples'}. <button disabled={samplesBusy} onClick={() => samples('DELETE')}>{samplesBusy ? 'Removing…' : 'Remove the samples'}</button>
              </p>
            )}
            {sections.map((s) => (
              <section key={s.id ?? 'auto'} className={`room ${target && target.section === s.id ? 'target' : ''}`} onDragOver={(e) => over(e, s.id, null)} onDrop={(e) => onDrop(e, s.id, null)}>
                <h2>{s.name}</h2>
                <p className="note">{s.note} {s.id && <button className="link" onClick={() => onArrange(s.id!)}>Arrange on the walls</button>}</p>
                <ul className="wall">
                  {s.photos.map((p) => {
                    const room = placed.get(p.id);
                    const status = !p.visible ? 'Hidden' : unplaced.has(p.id) ? 'No wall left' : room && room !== s.id ? nameOf(room) : p.held ? 'Shown once you publish' : '';
                    return (
                      <li key={p.id} className={`${p.visible ? '' : 'hidden'} ${openId === p.id ? 'open' : ''} ${target?.before === p.id ? 'before' : ''}`} draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DRAG_TYPE, (selected.has(p.id) ? chosen : [p.id]).join(','));
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => over(e, s.id, p.id)} onDrop={(e) => onDrop(e, s.id, p.id)}>
                        {/* Not a <button>: Firefox will not start a drag from inside one. */}
                        <div className="card" role="button" tabIndex={0} onClick={() => onOpen(p.id)} aria-label={`Edit ${p.title || p.originalName}`}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(p.id); } }}>
                          <img src={p.src.thumb} alt="" loading="lazy" draggable={false} style={{ aspectRatio: `${p.width} / ${p.height}`, backgroundImage: `url(${p.placeholder})` }} />
                          <span className="card-title" style={{ width: `${(9 * p.width) / p.height}rem` }}>{p.title || <em>Untitled</em>}</span>
                          {status && <span className="card-status">{status}</span>}
                        </div>
                        <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.title || p.originalName}`} />
                      </li>
                    );
                  })}
                  {!s.photos.length && <li className="vacant">Drop photographs here</li>}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>

      {open && (
        <Editor key={open.id} photo={open} rooms={rooms} room={homeOf(open.id)} hangsIn={placed.has(open.id) ? nameOf(placed.get(open.id)!) : null} saving={shelf.saving}
          save={(patch) => void patchMany([open.id], patch)} onRoom={(room) => moveTo([open.id], room, null)} move={(by) => step(open, by)} onDelete={() => setDeleting([open.id])} onClose={() => onOpen(null)} />
      )}
      {deleting && <ConfirmDelete photos={photos.filter((p) => deleting.includes(p.id))} onCancel={() => setDeleting(null)} onConfirm={() => remove(deleting)} />}
    </div>
  );
}
