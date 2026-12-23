import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { layOut } from '../museum/plan.ts';
import { ExhibitionText } from './ExhibitionText.tsx';
import { Photographs } from './Photographs.tsx';
import { FloorPlanEditor } from './plan/FloorPlanEditor.tsx';
import { useDraft } from './plan/useDraft.ts';
import type { Plans, Session, Settings } from './types.ts';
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

const TABS = [['photos', 'Photographs'], ['plan', 'Floor plan'], ['text', 'Wall texts']] as const;
type Tab = (typeof TABS)[number][0];

function Sections({ tab, plans, settings, onSettings, onError }: {
  tab: Tab; plans: Plans; settings: Settings; onSettings: (s: Settings) => void; onError: (e: unknown) => void;
}) {
  const draft = useDraft(plans, onError);
  /** The museum as visitors find it: photographs belong to these rooms. */
  const plan = useMemo(() => layOut(draft.published), [draft.published]);
  if (tab === 'photos') return <Photographs plan={plan} onError={onError} />;
  if (tab === 'plan') return <FloorPlanEditor draft={draft} onError={onError} />;
  return <ExhibitionText settings={settings} onSaved={onSettings} onError={onError} />;
}

export default function Admin() {
  const [session, setSession] = useState<Session | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);
  const [tab, setTab] = useState<Tab>('photos');
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Museum office';
    api<Session>('/auth/session').then(setSession, (e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!session?.signedIn) return;
    Promise.all([api<Settings>('/admin/settings'), api<Plans>('/admin/plan')]).then(([s, p]) => {
      setSettings(s);
      setPlans(p);
    }, (e: Error) => setError(e.message));
  }, [session?.signedIn]);

  /** Expired sessions send you back to the sign-in form; everything else is shown in place. Null takes the message away. */
  const leave = useCallback(() => {
    setSession({ signedIn: false, defaultPassword: false });
    setPlans(null);
  }, []);
  const onError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) leave();
    else setError(e ? (e as Error).message : '');
  }, [leave]);

  if (error && !session) return <main className="signin"><p className="error" role="alert">{error}</p></main>;
  if (!session) return null;
  if (!session.signedIn) return <SignIn onDone={(s) => { setError(''); setSession(s); }} />;

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    leave();
  };

  return (
    <div className="admin">
      <header className="topbar">
        <h1>{settings?.title ?? 'Museum'}</h1>
        <nav aria-label="Sections">
          {TABS.map(([id, name]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{name}</button>)}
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
      {settings && plans && <Sections tab={tab} plans={plans} settings={settings} onSettings={setSettings} onError={onError} />}
    </div>
  );
}
