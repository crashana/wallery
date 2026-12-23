import { useEffect, useMemo, useRef, useState } from 'react';
import { api, sendFile } from '../lib/api.ts';
import { hangExhibition } from '../museum/hang.ts';
import { PRESETS } from '../museum/lighting/presets.ts';
import { ROOMS, type Room } from '../museum/plan.ts';
import { loudness } from '../museum/player/sound.ts';
import type { AdminPhoto, AdminRoom } from './types.ts';

const UNTOUCHED: AdminRoom = { lighting: null, brightness: 1, volume: 0.6, music: null };

/** Follows the hand at once, and saves when it rests. */
function Slider({ id, label, value, min, max, onSave, onSlide }: {
  id: string; label: string; value: number; min: number; max: number; onSave: (v: number) => void; onSlide?: (v: number) => void;
}) {
  const [draft, setDraft] = useState(value);
  const timer = useRef(0);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={0.05} value={draft}
        onChange={(e) => {
          const next = e.target.valueAsNumber;
          setDraft(next);
          onSlide?.(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => onSave(next), 350);
        }} />
      <output htmlFor={id}>{Math.round(draft * 100)}%</output>
    </div>
  );
}

function Music({ room, setup, save, onChange, onError }: {
  room: Room; setup: AdminRoom; save: (p: Partial<AdminRoom>) => void; onChange: (s: AdminRoom) => void; onError: (e: unknown) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [error, setError] = useState('');
  const { music, volume } = setup;

  // The preview is as loud as the room will be.
  useEffect(() => {
    if (player.current) player.current.volume = loudness(volume);
  }, [music, volume]);

  const upload = async (file: File) => {
    setError('');
    setSent(0);
    try {
      onChange(await sendFile<AdminRoom>(`/admin/rooms/${room.id}/music`, 'music', file, setSent));
    } catch (e) {
      if ((e as { status?: number }).status === 401) onError(e);
      else setError((e as Error).message);
    } finally {
      setSent(null);
    }
  };
  const remove = () => api<AdminRoom>(`/admin/rooms/${room.id}/music`, { method: 'DELETE' }).then(onChange, onError);

  return (
    <div className="room-music">
      <h3>Music</h3>
      <input ref={picker} type="file" hidden accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,.mp3,.m4a,.ogg"
        onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }} />
      {music && (
        <>
          <p className="track">{music.name}</p>
          <audio ref={player} key={music.src} src={music.src} controls loop preload="none" aria-label={`Listen to ${music.name}`} />
          <Slider id={`volume-${room.id}`} label="Volume" min={0.05} max={1} value={volume} onSave={(v) => save({ volume: v })}
            onSlide={(v) => { if (player.current) player.current.volume = loudness(v); }} />
        </>
      )}
      <div className="pair">
        <button className="button quiet" disabled={sent !== null} onClick={() => picker.current?.click()}>
          {sent === null ? (music ? 'Replace' : 'Add music') : `Uploading ${Math.round(sent * 100)}%`}
        </button>
        {music && sent === null && <button className="button quiet" onClick={remove}>Remove</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!music && !error && <p className="note">MP3, M4A or OGG. It repeats for as long as someone is in the room.</p>}
    </div>
  );
}

export function Rooms({ roomNames, onError }: { roomNames: Record<string, string>; onError: (e: unknown) => void }) {
  const [setups, setSetups] = useState<Record<string, AdminRoom> | null>(null);
  const [photos, setPhotos] = useState<AdminPhoto[]>([]);

  useEffect(() => {
    Promise.all([api<Record<string, AdminRoom>>('/admin/rooms'), api<AdminPhoto[]>('/admin/photos')])
      .then(([rooms, list]) => { setPhotos(list); setSetups(rooms); }, onError);
  }, [onError]);

  const hanging = useMemo(() => {
    const count = new Map<string, number>();
    for (const a of hangExhibition(photos.filter((p) => p.visible)).artworks) count.set(a.roomId, (count.get(a.roomId) ?? 0) + 1);
    return count;
  }, [photos]);

  if (!setups) return <p className="loading">Loading rooms…</p>;

  const change = (id: string, next: AdminRoom) => setSetups((all) => ({ ...all, [id]: next }));
  const save = (id: string, patch: Partial<AdminRoom>) => {
    change(id, { ...(setups[id] ?? UNTOUCHED), ...patch });
    api<AdminRoom>(`/admin/rooms/${id}`, { method: 'PATCH', body: patch }).catch(onError);
  };

  return (
    <main className="rooms">
      <p className="note">Changes save as you go. Visitors get them the next time they open the museum.</p>
      {ROOMS.map((room) => {
        const setup = setups[room.id] ?? UNTOUCHED;
        const name = roomNames[room.id] || room.name;
        const chosen = setup.lighting ?? room.lighting;
        const count = hanging.get(room.id) ?? 0;
        return (
          <section key={room.id} aria-label={name}>
            <header>
              <h2>{name}</h2>
              <p className="note">{!room.hangs ? 'The way in' : count ? `${count} ${count === 1 ? 'photograph' : 'photographs'}` : room.id === 'avenue' ? 'No photographs, but always open' : 'Closed to visitors while empty'}</p>
            </header>
            <div className="room-light">
              <fieldset>
                <legend>Light</legend>
                <div className="lights">
                  {PRESETS.map((p) => (
                    <label key={p.id} className="light" title={p.note}>
                      <input type="radio" name={`light-${room.id}`} checked={chosen === p.id} onChange={() => save(room.id, { lighting: p.id })} />
                      <span className={`swatch ${p.id}`} aria-hidden="true" />
                      <span>{p.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <Slider id={`brightness-${room.id}`} label="Brightness" min={0.4} max={1.6} value={setup.brightness} onSave={(brightness) => save(room.id, { brightness })} />
            </div>
            <Music room={room} setup={setup} save={(p) => save(room.id, p)} onChange={(next) => change(room.id, next)} onError={onError} />
          </section>
        );
      })}
    </main>
  );
}
