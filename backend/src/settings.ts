import { pool } from './db.ts';

export interface Settings {
  title: string;
  subtitle: string;
  intro: string;
  roomNames: Record<string, string>;
}

const SELECT = 'SELECT title, subtitle, intro, room_names AS "roomNames" FROM settings';

export async function getSettings(): Promise<Settings> {
  const { rows } = await pool.query<Settings>(SELECT);
  return rows[0]!;
}

export async function saveSettings(s: Settings): Promise<Settings> {
  await pool.query('UPDATE settings SET title = $1, subtitle = $2, intro = $3, room_names = $4', [
    s.title,
    s.subtitle,
    s.intro,
    s.roomNames,
  ]);
  return getSettings();
}
