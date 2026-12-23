import { pool } from './db.ts';

export interface Settings {
  title: string;
  subtitle: string;
  intro: string;
}

const SELECT = 'SELECT title, subtitle, intro FROM settings';

export async function getSettings(): Promise<Settings> {
  const { rows } = await pool.query<Settings>(SELECT);
  return rows[0]!;
}

export async function saveSettings(s: Settings): Promise<Settings> {
  await pool.query('UPDATE settings SET title = $1, subtitle = $2, intro = $3', [
    s.title,
    s.subtitle,
    s.intro,
  ]);
  return getSettings();
}
