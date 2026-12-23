import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';

const COOKIE = 'museum_session';
let secret = '';

/** Uses SESSION_SECRET when set; otherwise generates one that survives restarts. */
export async function initAuth(): Promise<void> {
  if (config.sessionSecret) {
    secret = config.sessionSecret;
    return;
  }
  const file = path.join(config.dataDir, 'session-secret');
  try {
    secret = (await fs.readFile(file, 'utf8')).trim();
  } catch {
    secret = crypto.randomBytes(48).toString('hex');
    await fs.writeFile(file, secret, { mode: 0o600 });
  }
}

const hmac = (value: string, key: string) => crypto.createHmac('sha256', key).update(value).digest();

/** The password is part of the key, so changing it signs every session out. */
const sign = (expires: string) => hmac(expires, `${secret}:${config.adminPassword}`).toString('base64url');

const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && crypto.timingSafeEqual(a, b);

export function passwordMatches(candidate: string): boolean {
  return safeEqual(hmac(candidate, secret), hmac(config.adminPassword, secret));
}

const cookieOptions = () => ({
  path: '/api',
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.cookieSecure,
});

export function startSession(reply: FastifyReply): void {
  const maxAge = config.sessionHours * 3600;
  const expires = String(Date.now() + maxAge * 1000);
  reply.setCookie(COOKIE, `${expires}.${sign(expires)}`, { ...cookieOptions(), maxAge });
}

export function endSession(reply: FastifyReply): void {
  reply.clearCookie(COOKIE, cookieOptions());
}

export function isSignedIn(request: FastifyRequest): boolean {
  const [expires, signature] = (request.cookies[COOKIE] ?? '').split('.');
  if (!expires || !signature || !(Number(expires) > Date.now())) return false;
  return safeEqual(Buffer.from(signature), Buffer.from(sign(expires)));
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!isSignedIn(request)) await reply.code(401).send({ error: 'Sign in to continue.' });
}
