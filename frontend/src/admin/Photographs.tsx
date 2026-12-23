import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { api } from '../lib/api.ts';
import { comfortableCapacity, hangExhibition, isKnownRoom } from '../museum/hang.ts';
import { ROOMS } from '../museum/plan.ts';
import { Editor } from './Editor.tsx';
import type { AdminPhoto, PhotoPatch } from './types.ts';
import { useUploads, type Upload } from './uploads.ts';

const DRAG_TYPE = 'application/x-museum-photos';
const ACCEPT = 'image/jpeg,image/png,image/webp,image/tiff,image/avif';

interface Section {
  id: string | null;
  name: string;
  note: string;
  photos: AdminPhoto[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Uploads({ uploads, onClear }: { uploads: Upload[]; onClear: () => void }) {
  if (!uploads.length) return null;
  const left = uploads.filter((u) => u.state === 'waiting' || u.state === 'sending').length;
  const failed = uploads.filter((u) => u.state === 'failed').length;
  return (
    <section className="uploads" aria-label="Uploads">
      <header>
        <strong role="status">
          {left ? `Uploading, ${left} to go` : failed ? `${plural(failed, 'file')} could not be added` : `${plural(uploads.length, 'photograph')} added`}
        </strong>
        {!left && <button className="link" onClick={onClear}>Close</button>}
      </header>
      <ul>
        {uploads.map((u) => (
          <li key={u.key} className={u.state}>
            <span className="name">{u.name}</span>
            <span className="state">
              {u.state === 'waiting' ? 'Waiting' : u.state === 'done' ? 'Added' : u.state === 'failed' ? u.error : u.sent < 1 ? `${Math.round(u.sent * 100)}%` : 'Preparing'}
            </span>
            {u.state === 'sending' && <span className="bar"><span style={{ transform: `scaleX(${u.sent})` }} /></span>}
          </li>
        ))}
      </ul>
    </section>
  );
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

export function Photographs({ roomNames, onError }: { roomNames: Record<string, string>; onError: (e: unknown) => void }) {
  const [photos, setPhotos] = useState<AdminPhoto[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(0);
  const [samplesBusy, setSamplesBusy] = useState(false);
  const [target, setTarget] = useState<{ section: string | null; before: string | null } | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const reload = useCallback(() => api<AdminPhoto[]>('/admin/photos').then(setPhotos, onError), [onError]);
  useEffect(() => void reload(), [reload]);

  const onCreated = useCallback((created: AdminPhoto[]) => setPhotos((list) => [...(list ?? []), ...created]), []);
  const { uploads, add, clear } = useUploads(onCreated, onError);

  const nameOf = useCallback((id: string) => roomNames[id] || ROOMS.find((r) => r.id === id)?.name || id, [roomNames]);

  /** The very same hang the museum computes, so this page cannot disagree with the walls. */
  const { placed, unplaced } = useMemo(() => {
    const hang = hangExhibition((photos ?? []).filter((p) => p.visible));
    return { placed: new Map(hang.artworks.map((a) => [a.photo.id, a.roomId])), unplaced: new Set(hang.unplaced.map((p) => p.id)) };
  }, [photos]);

  const sections = useMemo((): Section[] => {
    const list = photos ?? [];
    const automatic = list.filter((p) => !isKnownRoom(p.roomId));
    return [
      { id: null, name: 'Automatic', note: 'The museum finds these a wall. Drag one into a room to decide yourself.', photos: automatic },
      ...ROOMS.filter((r) => r.hangs).map((r) => {
        const own = list.filter((p) => p.roomId === r.id);
        const hanging = [...placed.values()].filter((id) => id === r.id).length;
        const room = `about ${comfortableCapacity(r)} hang comfortably`;
        return { id: r.id, name: nameOf(r.id), note: hanging ? `${hanging} on the walls, ${room}` : `Closed to visitors while empty, ${room}`, photos: own };
      }),
    ];
  }, [photos, placed, nameOf]);

  const working = async (job: () => Promise<unknown>) => {
    setSaving((n) => n + 1);
    try {
      await job();
    } catch (e) {
      onError(e);
      await reload();
    } finally {
      setSaving((n) => n - 1);
    }
  };

  const patchMany = (ids: string[], patch: PhotoPatch) => {
    const set = new Set(ids);
    setPhotos((list) => list?.map((p) => (set.has(p.id) ? { ...p, ...patch } : p)) ?? null);
    return working(() => api('/admin/photos', { method: 'PATCH', body: { ids, patch } }));
  };

  const arrange = (next: AdminPhoto[]) => {
    setPhotos(next);
    return working(() => api('/admin/arrangement', { method: 'PUT', body: { items: next.map((p) => ({ id: p.id, roomId: p.roomId })) } }));
  };

  const moveTo = (ids: string[], roomId: string | null, before: string | null) => {
    if (!photos || (before && ids.includes(before))) return;
    const moving = photos.filter((p) => ids.includes(p.id)).map((p) => ({ ...p, roomId }));
    const rest = photos.filter((p) => !ids.includes(p.id));
    const at = before ? rest.findIndex((p) => p.id === before) : rest.length;
    void arrange([...rest.slice(0, at), ...moving, ...rest.slice(at)]);
  };

  const step = (photo: AdminPhoto, by: -1 | 1) => {
    const section = sections.find((s) => s.photos.some((p) => p.id === photo.id))!;
    const i = section.photos.findIndex((p) => p.id === photo.id);
    if (i + by < 0 || i + by >= section.photos.length) return;
    moveTo([photo.id], photo.roomId, section.photos[by < 0 ? i - 1 : i + 2]?.id ?? null);
  };

  const remove = async (ids: string[]) => {
    setDeleting(null);
    if (openId && ids.includes(openId)) setOpenId(null);
    setSelected(new Set());
    setPhotos((list) => list?.filter((p) => !ids.includes(p.id)) ?? null);
    await working(() => api('/admin/photos/delete', { method: 'POST', body: { ids } }));
  };

  const samples = async (method: 'POST' | 'DELETE') => {
    setSamplesBusy(true);
    await working(() => api('/admin/samples', { method }));
    setOpenId(null);
    setSelected(new Set());
    await reload();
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
                    {ROOMS.filter((r) => r.hangs).map((r) => <option key={r.id} value={r.id}>{nameOf(r.id)}</option>)}
                  </select>
                  <button className="button danger" onClick={() => setDeleting(chosen)}>Delete</button>
                  <button className="link" onClick={() => setSelected(new Set())}>Clear selection</button>
                </>
              ) : (
                <>
                  <button className="button" onClick={() => picker.current?.click()}>Add photographs</button>
                  <span className="note">{plural(photos.filter((p) => p.visible).length, 'photograph')} on display, {photos.filter((p) => !p.visible).length} hidden</span>
                </>
              )}
            </div>
            {unplaced.size > 0 && <p className="banner inline">There is no wall left for {plural(unplaced.size, 'photograph')}. Hide some to make room.</p>}
            {sampleCount > 0 && (
              <p className="banner inline">
                {plural(sampleCount, 'picture')} here {sampleCount === 1 ? 'is a sample' : 'are samples'}. <button disabled={samplesBusy} onClick={() => samples('DELETE')}>{samplesBusy ? 'Removing…' : 'Remove the samples'}</button>
              </p>
            )}
            {sections.map((s) => (
              <section key={s.id ?? 'auto'} className={`room ${target && target.section === s.id ? 'target' : ''}`} onDragOver={(e) => over(e, s.id, null)} onDrop={(e) => onDrop(e, s.id, null)}>
                <h2>{s.name}</h2>
                <p className="note">{s.note}</p>
                <ul className="wall">
                  {s.photos.map((p) => {
                    const room = placed.get(p.id);
                    const status = !p.visible ? 'Hidden' : unplaced.has(p.id) ? 'No wall left' : room && room !== p.roomId ? nameOf(room) : '';
                    return (
                      <li key={p.id} className={`${p.visible ? '' : 'hidden'} ${openId === p.id ? 'open' : ''} ${target?.before === p.id ? 'before' : ''}`} draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DRAG_TYPE, (selected.has(p.id) ? chosen : [p.id]).join(','));
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => over(e, s.id, p.id)} onDrop={(e) => onDrop(e, s.id, p.id)}>
                        {/* Not a <button>: Firefox will not start a drag from inside one. */}
                        <div className="card" role="button" tabIndex={0} onClick={() => setOpenId(p.id)} aria-label={`Edit ${p.title || p.originalName}`}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(p.id); } }}>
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
        <Editor key={open.id} photo={open} roomNames={roomNames} hangsIn={placed.has(open.id) ? nameOf(placed.get(open.id)!) : null} saving={saving > 0}
          save={(patch) => void patchMany([open.id], patch)} move={(by) => step(open, by)} onDelete={() => setDeleting([open.id])} onClose={() => setOpenId(null)} />
      )}
      <Uploads uploads={uploads} onClear={clear} />
      {deleting && <ConfirmDelete photos={photos.filter((p) => deleting.includes(p.id))} onCancel={() => setDeleting(null)} onConfirm={() => void remove(deleting)} />}
    </div>
  );
}
