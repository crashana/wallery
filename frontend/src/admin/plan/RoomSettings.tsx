import { useEffect, useRef } from 'react';
import { isClosed, PRESETS } from '../../museum/lighting/presets.ts';
import type { FrameStyle, RoomPlan } from '../../museum/plan.ts';
import { loudness } from '../../museum/player/sound.ts';
import { Section } from '../Section.tsx';
import { isByHand } from '../walls/hanging.ts';
import { Range } from './fields.tsx';
import { FINISHES } from './finishes.ts';
import type { Draft, Upload } from './useDraft.ts';

export const FRAMES: [FrameStyle, string][] = [['black', 'Thin black frame'], ['mat', 'Black frame with a mount'], ['float', 'No frame']];

type Patch = Partial<Pick<RoomPlan, 'frame' | 'printArea' | 'automatic' | 'finish' | 'lighting' | 'brightness' | 'music'>>;

interface Props {
  room: RoomPlan;
  onLive: (patch: Patch) => void;
  onSave: (patch: Patch) => void;
}

const percent = (v: number) => `${Math.round(v * 100)}%`;
const nameIn = <T extends string>(list: { id: T; name: string }[], id: T) => list.find((o) => o.id === id)?.name;

function Swatches<T extends string>({ label, kind, list, value, onPick }: {
  label: string; kind: 'finish' | 'light'; list: { id: T; name: string; note?: string }[]; value: T; onPick: (id: T) => void;
}) {
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {list.map((o) => (
        <label key={o.id} title={o.note}>
          <input type="radio" name={kind} checked={value === o.id} onChange={() => onPick(o.id)} />
          <span className={`swatch ${kind} ${o.id}`} aria-hidden="true" />
          <span>{o.name}</span>
        </label>
      ))}
    </div>
  );
}

function Hanging({ room, onLive, onSave }: Props) {
  return (
    <>
      <label>Frames
        <select value={room.frame} onChange={(e) => onSave({ frame: e.target.value as FrameStyle })}>
          {FRAMES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
      {!isByHand(room) && (
        <Range label="Size of prints" value={room.printArea} min={0.5} max={3} step={0.05} show={`about ${Math.round(Math.sqrt(room.printArea * 1.5) * 100)} cm wide`}
          onLive={(printArea) => onLive({ printArea })} onSave={(printArea) => onSave({ printArea })} />
      )}
      <label className="check"><input type="checkbox" checked={room.automatic} onChange={(e) => onSave({ automatic: e.target.checked })} /> The museum may add photographs from Automatic</label>
    </>
  );
}

function Light({ room, lit, onLive, onSave }: Props & { lit: boolean }) {
  return (
    <>
      <Swatches label="Light" kind="light" list={PRESETS} value={room.lighting} onPick={(lighting) => onSave({ lighting })} />
      {!lit && isClosed(room.lighting) && <p className="note">These lamps shine on photographs. Until some hang here, the room keeps daylight.</p>}
      <Range label="Brightness" value={room.brightness} min={0.4} max={1.6} step={0.05} show={percent(room.brightness)}
        onLive={(brightness) => onLive({ brightness })} onSave={(brightness) => onSave({ brightness })} />
    </>
  );
}

function Music({ room, upload, onFile, onLive, onSave }: Props & { upload: Upload | undefined; onFile: (file: File) => void }) {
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

const newsOf = (upload: Upload | undefined) => (!upload ? undefined : 'sent' in upload ? `Uploading ${percent(upload.sent)}` : 'Upload failed');

/** How a room is hung, looks and sounds. The same on the floor plan and beside its walls. */
export function RoomSettings({ room, lit, draft, onLive, onSave }: Props & { /** Whether there is anything for lamps to shine on. */ lit: boolean; draft: Draft }) {
  const { id, finish, lighting, brightness, music } = room;
  const upload = draft.uploads[id];
  const shared = { room, onLive, onSave };
  return (
    <>
      {room.hangs && <Section id="hanging" title="Frames and prints" now={FRAMES.find(([f]) => f === room.frame)?.[1]}><Hanging {...shared} /></Section>}
      <Section id="finish" title="Walls" now={nameIn(FINISHES, finish)}>
        <Swatches label="Walls" kind="finish" list={FINISHES} value={finish} onPick={(next) => onSave({ finish: next })} />
      </Section>
      <Section id="light" title="Light" now={`${nameIn(PRESETS, lighting)}${brightness === 1 ? '' : `, ${percent(brightness)}`}`}><Light {...shared} lit={lit} /></Section>
      <Section id="music" title="Music" now={newsOf(upload) ?? (music ? music.name : 'None')}>
        <Music key={id} {...shared} upload={upload} onFile={(file) => void draft.addMusic(id, file)} />
      </Section>
    </>
  );
}
