import pg from 'pg';
import { config } from './config.ts';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

/**
 * Ordered, append-only list. Each entry runs once, inside a transaction, and is
 * recorded in `migrations`; to change the schema, add an entry at the end.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE photos (
    id            uuid PRIMARY KEY,
    title         text NOT NULL DEFAULT '',
    caption       text NOT NULL DEFAULT '',
    room_id       text,                              -- NULL: placed automatically
    position      integer NOT NULL DEFAULT 0,
    visible       boolean NOT NULL DEFAULT true,
    width         integer NOT NULL,
    height        integer NOT NULL,
    placeholder   text NOT NULL,                     -- tiny inline WebP data URI
    original_name text NOT NULL DEFAULT '',
    original_ext  text NOT NULL DEFAULT 'jpg',
    exif_file     jsonb NOT NULL DEFAULT '{}',       -- as read from the upload
    exif_edits    jsonb NOT NULL DEFAULT '{}',       -- typed in by the admin; wins
    exif_hidden   text[] NOT NULL DEFAULT '{}',      -- fields kept off the plaque
    show_exif     boolean NOT NULL DEFAULT true,
    is_sample     boolean NOT NULL DEFAULT false,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX photos_position ON photos (position, created_at);

  CREATE TABLE settings (
    id         boolean PRIMARY KEY DEFAULT true CHECK (id),
    title      text NOT NULL DEFAULT 'Passersby',
    subtitle   text NOT NULL DEFAULT 'Street photographs',
    intro      text NOT NULL DEFAULT 'Nobody here was asked to pose. These pictures were made in the half second between noticing something and losing it: a glance, a stride, a shadow crossing a wall.',
    room_names jsonb NOT NULL DEFAULT '{}'
  );
  INSERT INTO settings DEFAULT VALUES;
  `,
  `
  CREATE TABLE rooms (
    id         text PRIMARY KEY,
    lighting   text,                                 -- NULL: as designed
    brightness double precision NOT NULL DEFAULT 1,
    volume     double precision NOT NULL DEFAULT 0.6,
    music_id   uuid,
    music_ext  text,
    music_name text NOT NULL DEFAULT ''
  );
  `,
];

export async function migrate(): Promise<void> {
  const client = await pool.connect();
  try {
    // Serialises concurrent starts, e.g. two backend replicas.
    await client.query('SELECT pg_advisory_lock(7261)');
    await client.query('CREATE TABLE IF NOT EXISTS migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const { rows } = await client.query<{ version: number }>('SELECT version FROM migrations');
    const applied = new Set(rows.map((r) => r.version));
    for (const [index, sql] of MIGRATIONS.entries()) {
      const version = index + 1;
      if (applied.has(version)) continue;
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO migrations (version) VALUES ($1)', [version]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(7261)').catch(() => {});
    client.release();
  }
}

/** Postgres may still be starting when the API does. */
export async function waitForDatabase(attempts = 30): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (error) {
      if (i >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
