import { useEffect, useState } from 'react';
import type { Room } from '../museum/plan.ts';
import type { ExifField } from '../museum/types.ts';
import { Section } from './Section.tsx';
import type { AdminPhoto, PhotoPatch } from './types.ts';

const FIELDS: { id: ExifField; label: string; example: string }[] = [
  { id: 'camera', label: 'Camera', example: 'Leica M11' },
  { id: 'lens', label: 'Lens', example: '35 mm f/2' },
  { id: 'focalLength', label: 'Focal length', example: '35 mm' },
  { id: 'aperture', label: 'Aperture', example: 'f/5.6' },
  { id: 'shutter', label: 'Shutter', example: '1/250 s' },
  { id: 'iso', label: 'ISO', example: '400' },
  { id: 'date', label: 'Date', example: '2025-03-09' },
  { id: 'location', label: 'Location', example: 'Tbilisi' },
];

/** Keeps typing local and saves when the field is left. */
export function Field({ value, onSave, id, placeholder, rows, maxLength }: {
  value: string; onSave: (v: string) => void; id: string; placeholder?: string; rows?: number; maxLength: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const shared = {
    id, placeholder, maxLength, value: draft,
    onBlur: () => {
      const next = draft.trim();
      if (next !== value) onSave(next);
      setDraft(next || value === '' ? next : value);
    },
  };
  return rows ? (
    <textarea rows={rows} {...shared} onChange={(e) => setDraft(e.target.value)} onBlur={() => draft.trim() !== value && onSave(draft.trim())} />
  ) : (
    <input {...shared} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  );
}

function ExifRow({ photo, field, save }: { photo: AdminPhoto; field: (typeof FIELDS)[number]; save: (p: PhotoPatch) => void }) {
  const { id, label, example } = field;
  const fromFile = photo.exifFile[id] ?? '';
  const edited = photo.exifEdits[id];
  const hidden = photo.exifHidden.includes(id);
  const value = edited || fromFile;

  const hide = (on: boolean) =>
    save({ exifHidden: on ? [...photo.exifHidden, id] : photo.exifHidden.filter((f) => f !== id) });
  const store = (next: string) => {
    const { [id]: _, ...others } = photo.exifEdits;
    // Emptying a field that came with the file hides it: the file's value is never lost.
    if (!next && fromFile) save({ exifEdits: others, exifHidden: [...new Set([...photo.exifHidden, id])] });
    else save({ exifEdits: next && next !== fromFile ? { ...others, [id]: next } : others });
  };

  return (
    <div className={`exif-row ${hidden || !photo.showExif ? 'off' : ''}`}>
      <label htmlFor={`exif-${id}`}>{label}</label>
      <Field id={`exif-${id}`} value={value} placeholder={`e.g. ${example}`} maxLength={200} onSave={store} />
      <input type="checkbox" checked={!hidden} disabled={!photo.showExif || !value} onChange={(e) => hide(!e.target.checked)}
        aria-label={`Show ${label.toLowerCase()} on the plaque`} title="Show on the plaque" />
      {edited && fromFile && edited !== fromFile && (
        <button className="link" onClick={() => store(fromFile)}>Use the file’s value: {fromFile}</button>
      )}
    </div>
  );
}

interface Props {
  photo: AdminPhoto;
  /** The rooms it can be given. */
  rooms: Room[];
  room: string | null;
  hangsIn: string | null;
  saving: boolean;
  save: (patch: PhotoPatch) => void;
  onRoom: (room: string | null) => void;
  move: (step: -1 | 1) => void;
  onDelete: () => void;
  onClose: () => void;
}

export function Editor({ photo, rooms, room, hangsIn, saving, save, onRoom, move, onDelete, onClose }: Props) {
  return (
    <aside className="editor" aria-label="Photograph details">
      <div className="editor-head">
        <span role="status">{saving ? 'Saving…' : 'Changes save as you go'}</span>
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <img src={photo.src.medium} width={photo.width} height={photo.height} alt="" style={{ backgroundImage: `url(${photo.placeholder})` }} />

      <Section id="editor-title" title="Title and caption" open now={photo.title || 'Untitled'}>
        <label htmlFor="title">Title</label>
        <Field id="title" value={photo.title} placeholder="Untitled" maxLength={200} onSave={(title) => save({ title })} />
        <label htmlFor="caption">Caption <span>optional</span></label>
        <Field id="caption" rows={3} value={photo.caption} maxLength={2000} onSave={(caption) => save({ caption })} />
      </Section>

      <Section id="editor-room" title="Room" open now={rooms.find((r) => r.id === room)?.name ?? 'Automatic'}>
        <label htmlFor="room">Hangs in</label>
        <select id="room" value={room ?? ''} onChange={(e) => onRoom(e.target.value || null)}>
          <option value="">Automatic{hangsIn && !room ? ` (now in ${hangsIn})` : ''}</option>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <div className="pair">
          <button className="button quiet" onClick={() => move(-1)}>Move earlier</button>
          <button className="button quiet" onClick={() => move(1)}>Move later</button>
        </div>
      </Section>

      <Section id="editor-camera" title="Camera details" now={!photo.showExif ? 'Not on the plaque' : photo.exifEdits.camera || photo.exifFile.camera || 'On the plaque'}>
        <label className="check"><input type="checkbox" checked={photo.showExif} onChange={(e) => save({ showExif: e.target.checked })} /> Show on the plaque</label>
        {FIELDS.map((field) => <ExifRow key={field.id} photo={photo} field={field} save={save} />)}
        <p className="note">Read from the file on upload. Type over any value, or untick it to leave it off.</p>
      </Section>

      <label className="check"><input type="checkbox" checked={photo.visible} onChange={(e) => save({ visible: e.target.checked })} /> On display</label>
      <p className="note file">{photo.originalName}, {photo.width} × {photo.height}</p>
      <button className="button danger" onClick={onDelete}>Delete photograph</button>
    </aside>
  );
}
