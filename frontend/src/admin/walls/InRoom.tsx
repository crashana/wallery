import { useRef } from 'react';
import type { Hang } from '../../museum/hang.ts';
import type { RoomPlan } from '../../museum/plan.ts';
import type { AdminPhoto } from '../types.ts';
import { ACCEPT } from '../uploads.ts';

export const titleOf = (p: AdminPhoto): string => p.title || p.originalName || 'Untitled';

/** Everything that belongs to a room or hangs in it, as small pictures. */
export function InRoom({ room, hang, photos, onPick }: { room: RoomPlan; hang: Hang<AdminPhoto>; photos: AdminPhoto[]; onPick: (id: string) => void }) {
  const hanging = hang.artworks.filter((a) => a.roomId === room.id).map((a) => a.photo);
  const here = new Set(hanging.map((p) => p.id));
  const byId = new Map(photos.map((p) => [p.id, p]));
  const off = room.photos.flatMap((p) => (here.has(p.id) ? [] : (byId.get(p.id) ?? [])));
  if (!hanging.length && !off.length) return <p className="note">Nothing hangs here yet.</p>;
  return (
    <ul className="in-room">
      {[...hanging, ...off].map((p) => (
        <li key={p.id} className={here.has(p.id) ? '' : 'off'}>
          <button onClick={() => onPick(p.id)} title={titleOf(p)} aria-label={`${titleOf(p)}${here.has(p.id) ? '' : ', not on the walls'}`}>
            <img src={p.src.thumb} alt="" loading="lazy" style={{ backgroundImage: `url(${p.placeholder})` }} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AddPhotographs({ onFiles, quiet = false }: { onFiles: (files: File[]) => void; quiet?: boolean }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={picker} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <button className={`button ${quiet ? 'quiet' : ''}`} onClick={() => picker.current?.click()}>Add photographs</button>
    </>
  );
}
