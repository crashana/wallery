import { useEffect, useMemo, useRef } from 'react';
import { sound } from '../museum/player/sound.ts';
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
            <div><dt>Mouse</dt><dd>look around</dd></div>
            <div><dt>Click</dt><dd>walk to that spot, or open a photograph</dd></div>
            <div><dt><Key>W</Key><Key>A</Key><Key>S</Key><Key>D</Key></dt><dd>or walk with the keys</dd></div>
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

function Hud({ exhibition, draft }: { exhibition: Exhibition; draft: boolean }) {
  const { focusId, nearId, hovering, roomId, oriented, mapOpen, sound: soundOn, set } = useMuseum();
  const byId = useMemo(() => new Map(exhibition.photos.map((p) => [p.id, p])), [exhibition]);
  const focused = focusId ? byId.get(focusId) : undefined;
  const near = nearId ? byId.get(nearId) : undefined;

  useEffect(() => sound.setEnabled(soundOn), [soundOn]);
  useEffect(() => {
    sound.music(exhibition.plan.rooms.find((r) => r.id === roomId)?.music ?? null);
  }, [exhibition, roomId]);

  return (
    <>
      {!focused && (
        <p className="room-name" key={roomId}>{exhibition.plan.rooms.find((r) => r.id === roomId)?.name}</p>
      )}
      {draft && !focused && <p className="draft">Draft of the floor plan, with every room open. Only you can see it.</p>}
      {!focused && (
        <nav className="tools" aria-label="Museum">
          <button onClick={() => set({ mapOpen: !mapOpen })} aria-pressed={mapOpen}>Map <Key>M</Key></button>
          <button onClick={() => set({ sound: !soundOn })} aria-pressed={soundOn}>Sound {soundOn ? 'on' : 'off'} <Key>N</Key></button>
        </nav>
      )}

      {focused ? (
        <Plaque photo={focused} />
      ) : near ? (
        <p className="prompt" key={near.id}>
          <strong>{near.title || 'Untitled'}</strong>
          <span>{hovering ? 'Click' : <Key>E</Key>} to look closer</span>
        </p>
      ) : !oriented && !mapOpen ? (
        <p className="prompt hint">Click the floor to walk there. Move the mouse to look around</p>
      ) : null}

      {mapOpen && <FloorMap exhibition={exhibition} />}
    </>
  );
}

export function Overlay({ exhibition, draft }: { exhibition: Exhibition; draft: boolean }) {
  const phase = useMuseum((s) => s.phase);
  const veiled = useMuseum((s) => s.veiled);
  const hovering = useMuseum((s) => s.hovering && !s.focusId);
  useEffect(() => {
    document.body.classList.toggle('on-photograph', hovering);
  }, [hovering]);

  return (
    <div className="overlay">
      <Welcome exhibition={exhibition} />
      {phase === 'exploring' && <Hud exhibition={exhibition} draft={draft} />}
      <div className={`veil ${veiled ? 'down' : ''}`} aria-hidden="true" />
    </div>
  );
}
