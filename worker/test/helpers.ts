import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import worker from '../src/index';
import type { Env } from '../src/http';

const ORIGIN = 'https://wishlist.example.com';
let ipCounter = 0;

/** Minimal browser-like client: keeps cookies between requests, uses a unique IP per client. */
export class Client {
  readonly cookies = new Map<string, string>();
  readonly ip = `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  lastSetCookies: string[] = [];

  constructor(public envOverrides: Partial<Env> = {}) {}

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const init: RequestInit = { method, headers: { 'CF-Connecting-IP': this.ip, ...headers } };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      init.body = JSON.stringify(body);
      (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    }
    if (this.cookies.size) {
      (init.headers as Record<string, string>).Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request(`${ORIGIN}${path}`, init) as Parameters<typeof worker.fetch>[0], { ...env, ...this.envOverrides } as Env, ctx);
    await waitOnExecutionContext(ctx);
    this.lastSetCookies = response.headers.getSetCookie();
    for (const cookie of this.lastSetCookies) {
      const [pair, ...attrs] = cookie.split(';');
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (attrs.some((attr) => attr.trim() === 'Max-Age=0')) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  get = (path: string, headers?: Record<string, string>) => this.request('GET', path, undefined, headers);
  post = (path: string, body?: unknown, headers?: Record<string, string>) => this.request('POST', path, body ?? {}, headers);
  patch = (path: string, body: unknown) => this.request('PATCH', path, body);
  delete = (path: string) => this.request('DELETE', path);

  async loginAdmin(): Promise<void> {
    const response = await this.post('/api/admin/session/', { password: 'super-secret' });
    if (response.status !== 200) throw new Error(`login failed: ${response.status}`);
  }
}

type ItemInput = Partial<{
  title: string;
  category: string;
  content_markdown: string;
  metadata: Record<string, unknown>;
  is_visible_public: boolean;
  reservations_visible_public: boolean;
  comments_enabled: boolean;
}>;

export async function createItem(fields: ItemInput = {}): Promise<number> {
  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    `INSERT INTO wishlist_items (title, category, content_markdown, metadata, is_visible_public, reservations_visible_public, comments_enabled, created_at, updated_at, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MIN(position), 0) - 1 FROM wishlist_items)) RETURNING id`,
  )
      .bind(
      fields.title ?? 'Item',
      fields.category ?? '',
      fields.content_markdown ?? '',
      JSON.stringify(fields.metadata ?? {}),
      fields.is_visible_public === false ? 0 : 1,
      fields.reservations_visible_public === false ? 0 : 1,
      fields.comments_enabled === false ? 0 : 1,
      now,
      now,
    )
    .first<{ id: number }>();
  return row!.id;
}

export async function errorDetail(response: Response): Promise<unknown> {
  const payload = (await response.json()) as { error: { errors: { detail?: unknown } } };
  return payload.error.errors.detail;
}

export { env };
