import path from 'node:path';

const env = process.env;

function int(name: string, fallback: number): number {
  const value = Number.parseInt(env[name] ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const dataDir = path.resolve(env.DATA_DIR || './data');

export const DEFAULT_PASSWORD = 'changeme';

export const config = {
  port: int('PORT', 4000),
  databaseUrl: env.DATABASE_URL || 'postgres://gallery:gallery@localhost:5432/gallery',

  dataDir,
  /** Web-ready renditions. The only directory that is ever served publicly. */
  publicDir: path.join(dataDir, 'public'),
  /** Untouched uploads, kept so renditions can be regenerated. Never served. */
  originalsDir: path.join(dataDir, 'originals'),
  tmpDir: path.join(dataDir, 'tmp'),

  adminPassword: env.ADMIN_PASSWORD || DEFAULT_PASSWORD,
  sessionSecret: env.SESSION_SECRET || '',
  sessionHours: int('SESSION_HOURS', 24 * 7),
  cookieSecure: env.COOKIE_SECURE === 'true',

  maxUploadBytes: int('MAX_UPLOAD_MB', 80) * 1024 * 1024,
};
