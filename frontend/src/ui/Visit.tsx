import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api.ts';
import type { Exhibition } from '../museum/types.ts';
import { FlatGallery } from './FlatGallery.tsx';
import { Overlay } from './Overlay.tsx';
import '../styles/visit.css';

const Museum = lazy(() => import('../museum/Museum.tsx').then((m) => ({ default: m.Museum })));

/** Opened from the floor plan in the admin panel, before anything is published. */
const query = new URLSearchParams(window.location.search);
const draft = query.has('draft');

/** On a trial walk empty rooms are open as well, to see what they are like. */
const forTrial = (e: Exhibition): Exhibition => ({
  ...e,
  from: query.get('room') ?? undefined,
  plan: { ...e.plan, rooms: e.plan.rooms.map((r) => ({ ...r, keepOpen: true })) },
});

/** Walking needs WebGL 2 with float targets, and a mouse and keyboard. */
function whyFlat(): string | null {
  if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
    return 'The walk-through needs a mouse and keyboard. Open this page on a computer to step inside.';
  }
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl?.getExtension('EXT_color_buffer_float')) {
    return 'This browser cannot draw the 3D rooms, so here are the photographs on their own.';
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return null;
}

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    console.error(error);
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function Visit() {
  const [exhibition, setExhibition] = useState<Exhibition | null>(null);
  const [error, setError] = useState('');
  const [lost, setLost] = useState(false);
  const [flat] = useState(whyFlat);

  const load = useCallback(() => {
    setError('');
    api<Exhibition>(draft ? '/admin/preview' : '/exhibition').then(
      (data) => {
        document.title = data.title;
        setExhibition(draft ? forTrial(data) : data);
      },
      (e: Error) => setError(draft && e instanceof ApiError && e.status === 401 ? 'Sign in to the museum office first to see the draft.' : e.message),
    );
  }, []);
  useEffect(load, [load]);

  if (error) {
    return (
      <main className="notice">
        <h1>The museum is closed for a moment</h1>
        <p>{error}</p>
        <button className="button" onClick={load}>Try again</button>
      </main>
    );
  }
  if (lost) {
    return (
      <main className="notice">
        <h1>The lights went out</h1>
        <p>The graphics card stopped drawing the rooms. Reloading turns them back on.</p>
        <button className="button" onClick={() => window.location.reload()}>Reload</button>
      </main>
    );
  }
  if (!exhibition) return <div className="cover" aria-busy="true" />;
  if (flat) return <FlatGallery exhibition={exhibition} reason={flat} />;

  return (
    <SceneBoundary fallback={<FlatGallery exhibition={exhibition} reason="The 3D rooms could not be drawn, so here are the photographs on their own." />}>
      <div className="stage">
        <Suspense fallback={null}>
          <Museum exhibition={exhibition} onLost={() => setLost(true)} />
        </Suspense>
      </div>
      <Overlay exhibition={exhibition} draft={draft} />
    </SceneBoundary>
  );
}
