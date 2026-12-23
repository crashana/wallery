import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import type { Settings } from './types.ts';

export function ExhibitionText({ settings, onSaved, onError }: { settings: Settings; onSaved: (s: Settings) => void; onError: (e: unknown) => void }) {
  const [draft, setDraft] = useState(settings);
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(settings);
  const update = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const saved = await api<Settings>('/admin/settings', { method: 'PUT', body: { ...draft, title: draft.title.trim() } });
      setDraft(saved);
      onSaved(saved);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="texts" onSubmit={submit}>
      <section>
        <h2>Title wall</h2>
        <p className="note">The lettering on the wall visitors face when they arrive.</p>
        <label>Title<input required maxLength={80} value={draft.title} onChange={(e) => update({ title: e.target.value })} /></label>
        <label>Subtitle<input maxLength={120} value={draft.subtitle} onChange={(e) => update({ subtitle: e.target.value })} /></label>
        <label>Introduction<textarea rows={6} maxLength={900} value={draft.intro} onChange={(e) => update({ intro: e.target.value })} /></label>
      </section>
      <button className="button" disabled={!changed || busy || !draft.title.trim()}>{busy ? 'Saving…' : changed ? 'Save wall texts' : 'Saved'}</button>
    </form>
  );
}
