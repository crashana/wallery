import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { ExhibitionText } from './ExhibitionText.tsx';
import { Photographs } from './Photographs.tsx';
import { Rooms } from './Rooms.tsx';
import type { Session, Settings } from './types.ts';
import '../styles/admin.css';

function SignIn({ onDone }: { onDone: (s: Session) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await api<Session>('/auth/login', { method: 'POST', body: { password } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="signin">
      <form onSubmit={submit}>
        <h1>Museum office</h1>
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" autoFocus required value={password}
          onChange={(e) => setPassword(e.target.value)} aria-invalid={!!error} aria-describedby={error ? 'signin-error' : undefined} />
        {error && <p id="signin-error" className="error" role="alert">{error}</p>}
        <button className="button" disabled={busy || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <a href="/">Back to the exhibition</a>
      </form>
    </main>
  );
}

export default function Admin() {
  const [session, setSession] = useState<Session | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<'photos' | 'rooms' | 'text'>('photos');
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Museum office';
    api<Session>('/auth/session').then(setSession, (e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (session?.signedIn) api<Settings>('/admin/settings').then(setSettings, (e: Error) => setError(e.message));
  }, [session?.signedIn]);

  /** Expired sessions send you back to the sign-in form; everything else is shown in place. */
  const onError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) setSession({ signedIn: false, defaultPassword: false });
    else setError((e as Error).message);
  }, []);

  if (error && !session) return <main className="signin"><p className="error" role="alert">{error}</p></main>;
  if (!session) return null;
  if (!session.signedIn) return <SignIn onDone={(s) => { setError(''); setSession(s); }} />;

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setSession({ signedIn: false, defaultPassword: false });
  };

  return (
    <div className="admin">
      <header className="topbar">
        <h1>{settings?.title ?? 'Museum'}</h1>
        <nav aria-label="Sections">
          <button aria-current={tab === 'photos' ? 'page' : undefined} onClick={() => setTab('photos')}>Photographs</button>
          <button aria-current={tab === 'rooms' ? 'page' : undefined} onClick={() => setTab('rooms')}>Light and music</button>
          <button aria-current={tab === 'text' ? 'page' : undefined} onClick={() => setTab('text')}>Wall texts</button>
        </nav>
        <a className="button quiet" href="/" target="_blank" rel="noreferrer">Visit the museum</a>
        <button className="button quiet" onClick={signOut}>Sign out</button>
      </header>
      {session.defaultPassword && (
        <p className="banner">
          You are using the default password. Set <code>ADMIN_PASSWORD</code> in <code>.env</code> and restart before putting this site online.
        </p>
      )}
      {error && (
        <p className="banner bad" role="alert">{error} <button onClick={() => setError('')}>Dismiss</button></p>
      )}
      {settings && tab === 'photos' && <Photographs roomNames={settings.roomNames} onError={onError} />}
      {settings && tab === 'rooms' && <Rooms roomNames={settings.roomNames} onError={onError} />}
      {settings && tab === 'text' && <ExhibitionText settings={settings} onSaved={setSettings} onError={onError} />}
    </div>
  );
}
