import { useEffect, useMemo, useRef } from 'react';
import { roomById } from '../museum/plan.ts';
import { sound } from '../museum/player/sound.ts';
import { controls } from '../museum/player/state.ts';
import { useMuseum } from '../museum/store.ts';
import type { Exhibition, Photo } from '../museum/types.ts';
import { exifLines } from './exif.ts';
import { FloorMap } from './FloorMap.tsx';

const Key = ({ children }: { children: string }) => <kbd>{children}</kbd>;

function Welcome({ exhibition }: { exhibition: Exhibition }) {
  const phase = useMuseum((s) => s.phase);
  const progress = useMuseum((s) => s.progress);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (phase === 'title') button.current?.focus({ preventScroll: true });
  }, [phase]);

  const enter = () => {
    const { set, sound: on } = useMuseum.getState();
    sound.start(on);
    set({ phase: 'exploring' });
    button.current?.blur();
    controls.lock();
  };

  return (
    <>
      <div className={`cover ${phase === 'loading' ? '' : 'lifted'}`} aria-hidden={phase !== 'loading'}>
        <div className="cover-text" role="status">
          <p className="cover-title">{exhibition.title}</p>
          <p>Lighting the rooms</p>
          <div className="bar"><span style={{ transform: `scaleX(${progress})` }} /></div>
        </div>
      </div>
      {phase === 'title' && (
        <div className="welcome">
          <button ref={button} className="button large" onClick={enter}>Walk in</button>
          <dl className="keys">
            <div><dt><Key>W</Key><Key>A</Key><Key>S</Key><Key>D</Key></dt><dd>walk</dd></div>
            <div><dt>Mouse</dt><dd>look around</dd></div>
            <div><dt>Click</dt><dd>step up to a photograph</dd></div>
            <div><dt><Key>Shift</Key></dt><dd>walk faster</dd></div>
          </dl>
        </div>
      )}
    </>
  );
}

function Plaque({ photo }: { photo: Photo }) {
  const { place, gear, exposure } = exifLines(photo.exif);
  const empty = !photo.title && !photo.caption && !place && !gear && !exposure.length;
  return (
    <>
      {!empty && (
        <article className="plaque" key={photo.id} aria-live="polite">
          <div>
            <h2>{photo.title || 'Untitled'}</h2>
            {place && <p className="place">{place}</p>}
            {photo.caption && <p className="caption">{photo.caption}</p>}
          </div>
          {(gear || exposure.length > 0) && (
            <div className="exif">
              {gear && <p>{gear}</p>}
              {exposure.length > 0 && <p className="exposure">{exposure.map((e) => <span key={e}>{e}</span>)}</p>}
            </div>
          )}
        </article>
      )}
      <p className="focus-keys">
        <span>Scroll to zoom</span>
        <span><Key>←</Key><Key>→</Key> next photograph</span>
        <span><Key>S</Key> or click to step back</span>
      </p>
    </>
  );
}

function Hud({ exhibition }: { exhibition: Exhibition }) {
  const { focusId, nearId, roomId, locked, oriented, mapOpen, sound: soundOn, set } = useMuseum();
  const byId = useMemo(() => new Map(exhibition.photos.map((p) => [p.id, p])), [exhibition]);
  const focused = focusId ? byId.get(focusId) : undefined;
  const near = nearId ? byId.get(nearId) : undefined;

  useEffect(() => sound.setEnabled(soundOn), [soundOn]);
  useEffect(() => {
    const room = exhibition.rooms[roomId];
    sound.music(room?.music ? { src: room.music.src, volume: room.volume } : null);
  }, [exhibition, roomId]);

  return (
    <>
      {!focused && (
        <p className="room-name" key={roomId}>{exhibition.roomNames[roomId] || roomById(roomId)?.name}</p>
      )}
      {!focused && (
        <nav className="tools" aria-label="Museum">
          <button onClick={() => set({ mapOpen: !mapOpen })} aria-pressed={mapOpen}>Map <Key>M</Key></button>
          <button onClick={() => set({ sound: !soundOn })} aria-pressed={soundOn}>Sound {soundOn ? 'on' : 'off'} <Key>N</Key></button>
        </nav>
      )}

      {locked && !focused && <span className={`reticle ${near ? 'on' : ''}`} aria-hidden="true" />}

      {focused ? (
        <Plaque photo={focused} />
      ) : near ? (
        <p className="prompt" key={near.id}>
          <strong>{near.title || 'Untitled'}</strong>
          <span>Click to look closer</span>
        </p>
      ) : !locked && !mapOpen ? (
        <p className="prompt hint">Click anywhere to look with the mouse, or drag to turn</p>
      ) : !oriented && !mapOpen ? (
        <p className="prompt hint"><Key>W</Key><Key>A</Key><Key>S</Key><Key>D</Key> to walk, <Key>Shift</Key> to walk faster, <Key>Esc</Key> to free the mouse</p>
      ) : null}

      {mapOpen && <FloorMap exhibition={exhibition} />}
    </>
  );
}

export function Overlay({ exhibition }: { exhibition: Exhibition }) {
  const phase = useMuseum((s) => s.phase);
  const veiled = useMuseum((s) => s.veiled);
  const hovering = useMuseum((s) => s.hovering && !s.locked && !s.focusId);
  useEffect(() => {
    document.body.style.cursor = hovering ? 'pointer' : '';
  }, [hovering]);

  return (
    <div className="overlay">
      <Welcome exhibition={exhibition} />
      {phase === 'exploring' && <Hud exhibition={exhibition} />}
      <div className={`veil ${veiled ? 'down' : ''}`} aria-hidden="true" />
    </div>
  );
}
