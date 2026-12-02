// Auth without extra dependencies: scrypt password hashes, an HMAC-signed
// session cookie for people, and a constant-time bearer check for services
// (EMS, MCP clients). Roles gate writes.

import crypto from 'node:crypto';
import { AppUser } from '../db/models.js';
import { config } from '../config.js';

const COOKIE = 'ctr_sess';
const secret = () => config.sessionSecret || (() => { throw new Error('CONTRACTS_SESSION_SECRET not set'); })();

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  const [, salt, hash] = String(stored || '').split('$');
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(a, Buffer.from(hash, 'hex'));
}

const sign = (v) => `${v}.${crypto.createHmac('sha256', secret()).update(v).digest('base64url')}`;
function unsign(s) {
  const i = String(s || '').lastIndexOf('.');
  if (i < 0) return null;
  const v = s.slice(0, i);
  const expected = sign(v);
  return expected.length === s.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(s)) ? v : null;
}

export function setSession(res, userId) {
  const exp = Date.now() + 12 * 3600e3;
  res.cookie(COOKIE, sign(`${userId}:${exp}`), { httpOnly: true, sameSite: 'lax', secure: config.publicUrl.startsWith('https'), maxAge: 12 * 3600e3, path: '/' });
}
export const clearSession = (res) => res.clearCookie(COOKIE, { path: '/' });

const bearerOk = (h) => {
  if (!config.apiToken || !h?.startsWith('Bearer ')) return false;
  const a = Buffer.from(h.slice(7)); const b = Buffer.from(config.apiToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export async function authenticate(req, _res, next) {
  if (bearerOk(req.headers.authorization)) { req.user = { id: 0, email: 'service', roles: ['admin', 'service'] }; return next(); }
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  const v = unsign(raw);
  if (v) {
    const [uid, exp] = v.split(':');
    if (Number(exp) > Date.now()) {
      const u = await AppUser.findByPk(Number(uid));
      if (u) req.user = u.get({ plain: true });
    }
  }
  next();
}

export const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'unauthenticated' }));
export const requireRole = (...roles) => (req, res, next) =>
  req.user && (req.user.roles.includes('admin') || req.user.roles.some((r) => roles.includes(r))) ? next() : res.status(403).json({ error: 'forbidden', need: roles });

function parseCookies(h = '') {
  return Object.fromEntries(h.split(';').map((p) => p.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
