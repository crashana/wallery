import pg from 'pg';
import { readFileSync } from 'node:fs';
import { config } from './config.ts';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export async function transaction<T>(job: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await job(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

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
  // The floor plan moves from the code into the database, taking the room names given so far with it.
  `
  CREATE TABLE plans (
    name       text PRIMARY KEY CHECK (name IN ('draft', 'published')),
    plan       jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  WITH original AS (
    SELECT ${quoted(readFileSync(new URL('./original-plan.json', import.meta.url), 'utf8'))}::jsonb AS plan
  ), named AS (
    SELECT jsonb_agg(
      CASE WHEN COALESCE(s.room_names ->> (r.room ->> 'id'), '') = '' THEN r.room
           ELSE jsonb_set(r.room, '{name}', s.room_names -> (r.room ->> 'id')) END
      ORDER BY r.ord) AS rooms
    FROM original, settings s, jsonb_array_elements(original.plan -> 'rooms') WITH ORDINALITY AS r(room, ord)
  )
  INSERT INTO plans (name, plan)
  SELECT n.name, jsonb_set(original.plan, '{rooms}', named.rooms)
  FROM original, named, (VALUES ('draft'), ('published')) AS n(name);
  ALTER TABLE settings DROP COLUMN room_names;
  `,
  // Light and music join the rest of the room in the plan, and are published with it.
  `
  UPDATE plans SET plan = jsonb_set(plan, '{rooms}', (
    SELECT jsonb_agg(
      r.room || jsonb_build_object(
        'lighting', COALESCE(s.lighting, r.room ->> 'lighting'),
        'brightness', COALESCE(s.brightness, 1),
        'music', CASE WHEN s.music_id IS NOT NULL THEN jsonb_build_object(
          'src', '/media/' || s.music_id || '/track.' || s.music_ext, 'name', s.music_name, 'volume', s.volume) END
      ) ORDER BY r.ord)
    FROM jsonb_array_elements(plan -> 'rooms') WITH ORDINALITY AS r(room, ord)
    LEFT JOIN rooms s ON s.id = r.room ->> 'id'
  ));
  DROP TABLE rooms;
  `,
  // So do the photographs that hang in it. The ones in no room are placed automatically.
  `
  UPDATE plans SET plan = jsonb_set(plan, '{rooms}', (
    SELECT jsonb_agg(
      r.room || jsonb_build_object('automatic', true, 'photos', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', p.id, 'place', NULL, 'frame', NULL) ORDER BY p.position, p.created_at, p.id)
        FROM photos p WHERE p.room_id = r.room ->> 'id'
      ), '[]')) ORDER BY r.ord)
    FROM jsonb_array_elements(plan -> 'rooms') WITH ORDINALITY AS r(room, ord)
  ));
  ALTER TABLE photos DROP COLUMN room_id;
  ALTER TABLE photos ADD COLUMN held boolean NOT NULL DEFAULT false; -- added to a room of the draft: visitors see it once that is published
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
