import { useEffect, useRef } from 'react';
import { PRESETS } from '../../museum/lighting/presets.ts';
import type { RoomPlan } from '../../museum/plan.ts';
import { loudness } from '../../museum/player/sound.ts';
import { Range } from './fields.tsx';
import type { Upload } from './useDraft.ts';

type Patch = Partial<Pick<RoomPlan, 'lighting' | 'brightness' | 'music'>>;

interface Props {
  room: RoomPlan;
  onLive: (patch: Patch) => void;
  onSave: (patch: Patch) => void;
}

const percent = (v: number) => `${Math.round(v * 100)}%`;

export function Light({ room, dark, onLive, onSave }: Props & { /** Only spotlights, and nothing for them to light. */ dark: boolean }) {
  return (
    <>
      <h3>Light</h3>
      <div className="lights" role="radiogroup" aria-label="Light">
        {PRESETS.map((p) => (
          <label key={p.id} title={p.note}>
            <input type="radio" name="light" checked={room.lighting === p.id} onChange={() => onSave({ lighting: p.id })} />
            <span className={`swatch ${p.id}`} aria-hidden="true" />
            <span>{p.name}</span>
          </label>
        ))}
      </div>
      {dark && <p className="note">Spotlights shine on photographs. Until some hang here, the room keeps daylight.</p>}
      <Range label="Brightness" value={room.brightness} min={0.4} max={1.6} step={0.05} show={percent(room.brightness)}
        onLive={(brightness) => onLive({ brightness })} onSave={(brightness) => onSave({ brightness })} />
    </>
  );
}

export function Music({ room, upload, onFile, onLive, onSave }: Props & { upload: Upload | undefined; onFile: (file: File) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const { music } = room;
  const sending = upload && 'sent' in upload;

  // Heard here as loud as the room will be.
  useEffect(() => {
    if (player.current && music) player.current.volume = loudness(music.volume);
  }, [music]);

  return (
    <>
      <h3>Music</h3>
      <input ref={picker} type="file" hidden accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,.mp3,.m4a,.ogg"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = '';
        }} />
      {music && (
        <>
          <p className="track" title={music.name}>{music.name}</p>
          <audio ref={player} key={music.src} src={music.src} controls loop preload="none" aria-label={`Listen to ${music.name}`} />
          <Range label="Volume" value={music.volume} min={0.05} max={1} step={0.05} show={percent(music.volume)}
            onLive={(volume) => onLive({ music: { ...music, volume } })} onSave={(volume) => onSave({ music: { ...music, volume } })} />
        </>
      )}
      <div className="pair">
        <button className="button quiet" disabled={sending} onClick={() => picker.current?.click()}>
          {sending ? `Uploading ${percent(upload.sent)}` : music ? 'Replace' : 'Add music'}
        </button>
        {music && !sending && <button className="button quiet" onClick={() => onSave({ music: null })}>Remove</button>}
      </div>
      {upload && 'error' in upload && <p className="error" role="alert">{upload.error}</p>}
      {!music && !upload && <p className="note">MP3, M4A or OGG. It repeats for as long as someone is in the room.</p>}
    </>
  );
}
