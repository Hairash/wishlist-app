import { signValue, verifyValue } from './crypto';
import { ApiError, type Ctx } from './http';

const SESSION_COOKIE = 'wishlist_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 14;
const ACTIONS_COOKIE = 'wishlist_actions';
const ACTIONS_MAX_AGE = 60 * 60 * 24 * 90;

export interface Actions {
  reservation_ids: number[];
  comment_ids: number[];
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('Cookie');
  if (!header) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
}

function setCookie(ctx: Ctx, name: string, value: string, maxAge: number): void {
  // Frontend and API share one origin, so SameSite=Lax works everywhere (incl. Safari) and blocks
  // cross-site form posts from carrying the cookie.
  const secure = ctx.url.protocol === 'https:' ? '; Secure' : '';
  ctx.cookies.push(`${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`);
}

function sessionSecret(ctx: Ctx): string {
  const secret = ctx.env.SESSION_SECRET;
  if (!secret) {
    throw ApiError.detail(500, 'Server is missing SESSION_SECRET.');
  }
  return secret;
}

// --- Admin session -------------------------------------------------------------------------

export async function isAdmin(ctx: Ctx): Promise<boolean> {
  const token = readCookie(ctx.request, SESSION_COOKIE);
  if (!token) {
    return false;
  }
  const payload = (await verifyValue(sessionSecret(ctx), SESSION_COOKIE, token)) as { admin?: unknown; exp?: unknown } | null;
  return payload?.admin === true && typeof payload.exp === 'number' && payload.exp > Date.now() / 1000;
}

export async function requireAdmin(ctx: Ctx): Promise<void> {
  if (!(await isAdmin(ctx))) {
    throw ApiError.detail(403, 'Admin authentication required.');
  }
}

export async function startAdminSession(ctx: Ctx): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
  setCookie(ctx, SESSION_COOKIE, await signValue(sessionSecret(ctx), SESSION_COOKIE, { admin: true, exp }), SESSION_MAX_AGE);
}

export function endAdminSession(ctx: Ctx): void {
  setCookie(ctx, SESSION_COOKIE, '', 0);
}

// --- Public "undo" actions (which reservations/comments this browser created) -------------

function toIdList(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((id): id is number => Number.isSafeInteger(id) && id > 0);
}

export async function readActions(ctx: Ctx): Promise<Actions> {
  const token = readCookie(ctx.request, ACTIONS_COOKIE);
  const payload = token ? ((await verifyValue(sessionSecret(ctx), ACTIONS_COOKIE, token)) as Partial<Actions> | null) : null;
  return {
    reservation_ids: toIdList(payload?.reservation_ids),
    comment_ids: toIdList(payload?.comment_ids),
  };
}

export async function writeActions(ctx: Ctx, actions: Actions): Promise<void> {
  const normalized: Actions = {
    reservation_ids: [...new Set(actions.reservation_ids)],
    comment_ids: [...new Set(actions.comment_ids)],
  };
  setCookie(ctx, ACTIONS_COOKIE, await signValue(sessionSecret(ctx), ACTIONS_COOKIE, normalized), ACTIONS_MAX_AGE);
}
