import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, createItem, env, errorDetail } from './helpers';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('health', () => {
  it('returns ok', async () => {
    const response = await new Client().get('/api/health/');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('accepts paths without trailing slash and 404s unknown API paths as JSON', async () => {
    const client = new Client();
    expect((await client.get('/api/health')).status).toBe(200);
    const missing = await client.get('/api/nope/');
    expect(missing.status).toBe(404);
    expect(await errorDetail(missing)).toBe('Not found.');
  });

  it('returns 405 for unsupported methods', async () => {
    const response = await new Client().request('PUT', '/api/wishlist-items/', {});
    expect(response.status).toBe(405);
  });
});

describe('reservations', () => {
  it('persists a reservation and shows it publicly', async () => {
    const itemId = await createItem({ title: 'Coffee grinder', content_markdown: 'Great for espresso.' });
    const client = new Client();

    const reserve = await client.post(`/api/wishlist-items/${itemId}/reserve/`, { reserved_by_name: 'Alex' });
    expect(reserve.status).toBe(201);
    const reserved = (await reserve.json()) as { reservation: { reserved_by_name: string; can_undo: boolean } };
    expect(reserved.reservation).toMatchObject({ reserved_by_name: 'Alex', can_undo: true });

    const list = (await (await client.get('/api/wishlist-items/')).json()) as Array<{ id: number; reservation: unknown }>;
    expect(list.find((item) => item.id === itemId)?.reservation).toMatchObject({ reserved_by_name: 'Alex', can_undo: true });

    const otherView = (await (await new Client().get('/api/wishlist-items/')).json()) as Array<{ id: number; reservation: unknown }>;
    expect(otherView.find((item) => item.id === itemId)?.reservation).toMatchObject({ can_undo: false });
  });

  it('sets a site-wide, HttpOnly, SameSite=Lax, Secure actions cookie', async () => {
    const itemId = await createItem();
    const client = new Client();
    await client.post(`/api/wishlist-items/${itemId}/reserve/`, {});
    const cookie = client.lastSetCookies.find((value) => value.startsWith('wishlist_actions='));
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Secure');
  });

  it('can only be reserved once', async () => {
    const itemId = await createItem();
    const first = await new Client().post(`/api/wishlist-items/${itemId}/reserve/`, { reserved_by_name: 'First' });
    const second = await new Client().post(`/api/wishlist-items/${itemId}/reserve/`, { reserved_by_name: 'Second' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(await errorDetail(second)).toBe('Item is already reserved.');
    const { count } = (await env.DB.prepare('SELECT COUNT(*) AS count FROM reservations WHERE item_id = ?').bind(itemId).first<{ count: number }>())!;
    expect(count).toBe(1);
  });

  it('hides reservation details when reservations are not public', async () => {
    const itemId = await createItem({ reservations_visible_public: false });
    await new Client().post(`/api/wishlist-items/${itemId}/reserve/`, { reserved_by_name: 'Secret' });
    const list = (await (await new Client().get('/api/wishlist-items/')).json()) as Array<{ id: number; reservation: unknown }>;
    expect(list.find((item) => item.id === itemId)?.reservation).toBeNull();
  });

  it('disables new reservations while allowing the owner to undo an existing reservation', async () => {
    const itemId = await createItem();
    const visitor = new Client();
    const admin = new Client();
    const reservePath = `/api/wishlist-items/${itemId}/reserve/`;
    expect((await visitor.post(reservePath)).status).toBe(201);

    await admin.loginAdmin();
    const update = await admin.patch(`/api/admin/wishlist-items/${itemId}/`, {
      metadata: { reservations_enabled: false },
    });
    expect(update.status).toBe(200);
    expect((await visitor.delete(reservePath)).status).toBe(200);

    const blocked = await visitor.post(reservePath);
    expect(blocked.status).toBe(409);
    expect(await errorDetail(blocked)).toBe('Reservations are disabled for this item.');
  });

  it('lets the reserving user undo', async () => {
    const itemId = await createItem();
    const client = new Client();
    await client.post(`/api/wishlist-items/${itemId}/reserve/`, {});
    const undo = await client.delete(`/api/wishlist-items/${itemId}/reserve/`);
    expect(undo.status).toBe(200);
    expect(((await undo.json()) as { reservation: unknown }).reservation).toBeNull();
  });

  it("doesn't let another user undo", async () => {
    const itemId = await createItem();
    await new Client().post(`/api/wishlist-items/${itemId}/reserve/`, {});
    const undo = await new Client().delete(`/api/wishlist-items/${itemId}/reserve/`);
    expect(undo.status).toBe(403);
  });

  it('rejects a tampered actions cookie', async () => {
    const itemId = await createItem();
    const owner = new Client();
    await owner.post(`/api/wishlist-items/${itemId}/reserve/`, {});
    const attacker = new Client();
    const [payload, mac] = owner.cookies.get('wishlist_actions')!.split('.');
    attacker.cookies.set('wishlist_actions', `${payload}.${mac.slice(0, -2)}AA`);
    expect((await attacker.delete(`/api/wishlist-items/${itemId}/reserve/`)).status).toBe(403);
  });

  it('404s for hidden items', async () => {
    const itemId = await createItem({ is_visible_public: false });
    expect((await new Client().post(`/api/wishlist-items/${itemId}/reserve/`, {})).status).toBe(404);
    const list = (await (await new Client().get('/api/wishlist-items/')).json()) as Array<{ id: number }>;
    expect(list.some((item) => item.id === itemId)).toBe(false);
  });

  it('is rate limited per IP', async () => {
    const client = new Client({ RESERVE_RATE_LIMIT: '1/min' });
    const first = await client.post(`/api/wishlist-items/${await createItem()}/reserve/`, {});
    const second = await client.post(`/api/wishlist-items/${await createItem()}/reserve/`, {});
    expect(first.status).toBe(201);
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBeTruthy();
    // A different IP is unaffected.
    expect((await new Client({ RESERVE_RATE_LIMIT: '1/min' }).post(`/api/wishlist-items/${await createItem()}/reserve/`, {})).status).toBe(201);
  });
});

describe('comments', () => {
  it('creates and lists comments', async () => {
    const itemId = await createItem({ title: 'Books' });
    const client = new Client();
    const create = await client.post(`/api/wishlist-items/${itemId}/comments/`, { author_name: 'Mila', text: 'Love this pick' });
    expect(create.status).toBe(201);
    const created = (await create.json()) as { id: number; created_at: string };

    const list = await client.get(`/api/wishlist-items/${itemId}/comments/`);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([
      { id: created.id, author_name: 'Mila', text: 'Love this pick', created_at: created.created_at, can_undo: true },
    ]);

    const items = (await (await client.get('/api/wishlist-items/')).json()) as Array<{ id: number; comments_count: number }>;
    expect(items.find((item) => item.id === itemId)?.comments_count).toBe(1);
  });

  it('lets the author undo, but nobody else', async () => {
    const itemId = await createItem();
    const author = new Client();
    const { id } = (await (await author.post(`/api/wishlist-items/${itemId}/comments/`, { text: 'Hi' })).json()) as { id: number };
    expect((await new Client().delete(`/api/wishlist-items/${itemId}/comments/${id}/`)).status).toBe(403);
    expect((await author.delete(`/api/wishlist-items/${itemId}/comments/${id}/`)).status).toBe(204);
    expect(await (await author.get(`/api/wishlist-items/${itemId}/comments/`)).json()).toEqual([]);
  });

  it('rejects raw HTML and blank text', async () => {
    const itemId = await createItem();
    const html = await new Client().post(`/api/wishlist-items/${itemId}/comments/`, { text: '<script>alert(1)</script>' });
    expect(html.status).toBe(400);
    const blank = await new Client().post(`/api/wishlist-items/${itemId}/comments/`, { text: '   ' });
    expect(blank.status).toBe(400);
    expect(await blank.json()).toEqual({ error: { status_code: 400, errors: { text: ['This field may not be blank.'] } } });
  });

  it('respects comments_enabled', async () => {
    const itemId = await createItem({ comments_enabled: false });
    const response = await new Client().post(`/api/wishlist-items/${itemId}/comments/`, { text: 'Hi' });
    expect(response.status).toBe(403);
  });

  it('rate limits creation but not listing', async () => {
    const itemId = await createItem();
    const client = new Client({ COMMENT_RATE_LIMIT: '1/min' });
    expect((await client.post(`/api/wishlist-items/${itemId}/comments/`, { text: 'first' })).status).toBe(201);
    const second = await client.post(`/api/wishlist-items/${itemId}/comments/`, { text: 'second' });
    expect(second.status).toBe(429);
    expect(await second.json()).toHaveProperty('error');
    for (let i = 0; i < 5; i += 1) {
      expect((await client.get(`/api/wishlist-items/${itemId}/comments/`)).status).toBe(200);
    }
  });
});

describe('admin', () => {
  it('requires an authenticated session for CRUD', async () => {
    const itemId = await createItem({ title: 'Tripod' });
    const client = new Client();

    const unauthorized = await client.get('/api/admin/wishlist-items/');
    expect(unauthorized.status).toBe(403);
    expect(await unauthorized.json()).toHaveProperty('error');
    expect(await (await client.get('/api/admin/session/')).json()).toEqual({ is_authenticated: false });

    expect((await client.post('/api/admin/session/', { password: 'wrong' })).status).toBe(401);
    await client.loginAdmin();
    expect(await (await client.get('/api/admin/session/')).json()).toEqual({ is_authenticated: true });
    expect((await client.get('/api/admin/wishlist-items/')).status).toBe(200);

    const create = await client.post('/api/admin/wishlist-items/', {
      title: 'New camera',
      content_markdown: '**Mirrorless**',
      metadata: { links: ['https://example.com'] },
    });
    expect(create.status).toBe(201);
    const created = (await create.json()) as Record<string, unknown>;
    expect(created).not.toHaveProperty('reservation');
    expect(created).toMatchObject({
      title: 'New camera',
      metadata: { links: ['https://example.com'] },
      is_visible_public: true,
      reservations_visible_public: true,
      comments_enabled: true,
    });

    const update = await client.patch(`/api/admin/wishlist-items/${itemId}/`, { content_markdown: 'Updated', comments_enabled: false });
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ title: 'Tripod', content_markdown: 'Updated', comments_enabled: false });

    expect((await client.delete('/api/admin/session/')).status).toBe(204);
    expect((await client.get('/api/admin/wishlist-items/')).status).toBe(403);
  });

  it('deletes an item together with its reservation and comments', async () => {
    const itemId = await createItem();
    await new Client().post(`/api/wishlist-items/${itemId}/reserve/`, {});
    await new Client().post(`/api/wishlist-items/${itemId}/comments/`, { text: 'Hi' });
    const admin = new Client();
    await admin.loginAdmin();
    const path = `/api/admin/wishlist-items/${itemId}/`;
    expect((await admin.delete(path)).status).toBe(400);
    const headers = { 'X-Confirm-Delete': 'true' };
    const warning = await admin.request('DELETE', path, undefined, headers);
    expect(warning.status).toBe(409);
    expect(await errorDetail(warning)).toContain('This item is reserved');
    expect((await admin.request('DELETE', path, undefined, headers)).status).toBe(409);
    expect(
      (await admin.request('DELETE', path, undefined, { ...headers, 'X-Confirm-Reserved-Delete': 'true' })).status,
    ).toBe(204);
    expect((await admin.delete(path)).status).toBe(404);

    const unreservedId = await createItem();
    expect((await admin.request('DELETE', `/api/admin/wishlist-items/${unreservedId}/`, undefined, headers)).status)
      .toBe(204);
    const { count } = (await env.DB.prepare('SELECT COUNT(*) AS count FROM comments WHERE item_id = ?').bind(itemId).first<{ count: number }>())!;
    expect(count).toBe(0);
  });

  it('groups items by category and flags description changes only for the current visible reservation', async () => {
    const itemId = await createItem({ content_markdown: 'Original description' });
    const admin = new Client();
    const visitor = new Client();
    await admin.loginAdmin();
    const adminPath = `/api/admin/wishlist-items/${itemId}/`;
    const reservePath = `/api/wishlist-items/${itemId}/reserve/`;
    const publicItem = async () => {
      const items = (await (await visitor.get('/api/wishlist-items/')).json()) as Array<{ id: number }>;
      return items.find((item) => item.id === itemId);
    };

    await visitor.post(reservePath);
    await admin.patch(adminPath, { category: ' Музыка ', content_markdown: 'Original description' });
    expect(await publicItem()).toMatchObject({ category: 'Музыка', description_changed_after_reservation: false });

    const updated = await admin.patch(adminPath, { content_markdown: 'New description' });
    expect(updated.status).toBe(200);
    expect(await updated.json()).not.toHaveProperty('description_changed_after_reservation');
    expect(await publicItem()).toMatchObject({ description_changed_after_reservation: true });

    await admin.patch(adminPath, { reservations_visible_public: false });
    expect(await publicItem()).toMatchObject({ reservation: null, description_changed_after_reservation: false });
    await admin.patch(adminPath, { reservations_visible_public: true });
    expect(await publicItem()).toMatchObject({ description_changed_after_reservation: true });
    await visitor.delete(reservePath);
    await visitor.post(reservePath);
    expect(await publicItem()).toMatchObject({ description_changed_after_reservation: false });
  });

  it('rejects a forged session cookie', async () => {
    const client = new Client();
    client.cookies.set('wishlist_session', btoa(JSON.stringify({ admin: true, exp: 9999999999 })) + '.forged');
    expect((await client.get('/api/admin/wishlist-items/')).status).toBe(403);
  });

  it('rejects unsafe cross-origin requests', async () => {
    const client = new Client();
    await client.loginAdmin();
    const response = await client.request('POST', '/api/admin/wishlist-items/', { title: 'x' }, { Origin: 'https://evil.example' });
    expect(response.status).toBe(403);
  });

  it('validates markdown and metadata', async () => {
    const client = new Client();
    await client.loginAdmin();
    expect((await client.post('/api/admin/wishlist-items/', { title: 'x', content_markdown: '<b>hi</b>' })).status).toBe(400);
    const badLink = await client.post('/api/admin/wishlist-items/', { title: 'x', metadata: { links: ['javascript:alert(1)'] } });
    expect(badLink.status).toBe(400);
    expect(await badLink.json()).toEqual({
      error: { status_code: 400, errors: { metadata: { links: 'Blocked URL protocol detected.' } } },
    });
    expect((await client.post('/api/admin/wishlist-items/', { title: 'x', metadata: { links: ['not a url'] } })).status).toBe(400);
    expect((await client.post('/api/admin/wishlist-items/', { title: '' })).status).toBe(400);
    expect((await client.post('/api/admin/wishlist-items/', {})).status).toBe(400);
    const tooMany = await client.post('/api/admin/wishlist-items/', {
      title: 'x',
      metadata: { images: Array.from({ length: 6 }, (_, i) => `https://example.com/${i}.jpg`) },
    });
    expect(tooMany.status).toBe(400);
  });
});

describe('admin image upload', () => {
  const CLOUDINARY_URL = 'cloudinary://key:secret@demo';
  const UPLOADED = 'https://res.cloudinary.com/demo/image/upload/v1/photo.jpg';

  function mockCloudinary() {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ secure_url: UPLOADED }));
  }

  function imageForm(extra: Record<string, string> = {}, type = 'image/jpeg') {
    const form = new FormData();
    form.append('images', new File(['fake-jpg-content'], 'photo.jpg', { type }));
    for (const [key, value] of Object.entries(extra)) form.append(key, value);
    return form;
  }

  it('uploads and persists metadata', async () => {
    const fetchSpy = mockCloudinary();
    const itemId = await createItem({ title: 'Camera' });
    const client = new Client({ CLOUDINARY_URL });
    await client.loginAdmin();

    const response = await client.post(`/api/admin/wishlist-items/${itemId}/images/`, imageForm());
    expect(response.status).toBe(200);
    expect(((await response.json()) as { metadata: { images: string[] } }).metadata.images).toEqual([UPLOADED]);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    const sent = init!.body as FormData;
    expect(sent.get('api_key')).toBe('key');
    expect(sent.get('folder')).toBe(`wishlist-images/${itemId}`);
    expect(sent.get('signature')).toMatch(/^[0-9a-f]{40}$/);
  });

  it('uploads without persisting metadata', async () => {
    mockCloudinary();
    const itemId = await createItem({ title: 'Camera', metadata: { links: ['https://example.com'] } });
    const client = new Client({ CLOUDINARY_URL });
    await client.loginAdmin();

    const response = await client.post(
      `/api/admin/wishlist-items/${itemId}/images/`,
      imageForm({ persist_metadata: 'false', existing_image_count: '0' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ urls: [UPLOADED] });
    const row = await env.DB.prepare('SELECT metadata FROM wishlist_items WHERE id = ?').bind(itemId).first<{ metadata: string }>();
    expect(JSON.parse(row!.metadata)).toEqual({ links: ['https://example.com'] });
  });

  it('requires Cloudinary configuration', async () => {
    const itemId = await createItem();
    const client = new Client({ CLOUDINARY_URL: undefined });
    await client.loginAdmin();
    const response = await client.post(`/api/admin/wishlist-items/${itemId}/images/`, imageForm());
    expect(response.status).toBe(503);
    expect(await errorDetail(response)).toBe('Image uploads are not configured.');
  });

  it('rejects more than five images and non-images', async () => {
    const fetchSpy = mockCloudinary();
    const itemId = await createItem({ metadata: { images: Array.from({ length: 5 }, (_, i) => `https://example.com/image-${i}.jpg`) } });
    const client = new Client({ CLOUDINARY_URL });
    await client.loginAdmin();
    const tooMany = await client.post(`/api/admin/wishlist-items/${itemId}/images/`, imageForm());
    expect(tooMany.status).toBe(400);
    expect(await errorDetail(tooMany)).toBe('You can attach at most 5 images per item.');

    const other = await createItem();
    const notImage = await client.post(`/api/admin/wishlist-items/${other}/images/`, imageForm({}, 'text/plain'));
    expect(notImage.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns 502 when Cloudinary fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('nope', { status: 500 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const itemId = await createItem();
    const client = new Client({ CLOUDINARY_URL });
    await client.loginAdmin();
    expect((await client.post(`/api/admin/wishlist-items/${itemId}/images/`, imageForm())).status).toBe(502);
  });
});

describe('manual ordering', () => {
  const ids = async (client: Client, path: string) =>
    ((await (await client.get(path)).json()) as Array<{ id: number }>).map((item) => item.id);

  it('orders items within a category without moving other categories', async () => {
    const admin = new Client();
    await admin.loginAdmin();
    const first = await createItem({ title: 'first', category: 'Item order group' });
    const created = (await (await admin.post('/api/admin/wishlist-items/', {
      title: 'second', category: 'Item order group',
    })).json()) as { id: number };
    const pair = [first, created.id];
    const current = await ids(admin, '/api/admin/wishlist-items/');
    const groupIds = (all: number[]) => all.filter((id) => pair.includes(id));
    expect(groupIds(current)).toEqual(pair);

    const reordered = current.map((id) => id === first ? created.id : id === created.id ? first : id);
    const response = await admin.request('PUT', '/api/admin/wishlist-items/order/', { ids: reordered });
    expect(response.status).toBe(200);
    expect(await ids(admin, '/api/admin/wishlist-items/')).toEqual(reordered);
    expect(groupIds(await ids(new Client(), '/api/wishlist-items/'))).toEqual([created.id, first]);
  });

  it('keeps category positions when items are added or moved, until categories are explicitly reordered', async () => {
    const admin = new Client();
    const visitor = new Client();
    await admin.loginAdmin();
    const early = 'Early category';
    const late = 'Later category';
    const first = await createItem({ category: early });
    await createItem({ category: late });
    const allCategories = async (client: Client, path: string) => {
      const items = (await (await client.get(path)).json()) as Array<{ category: string }>;
      return [...new Set(items.map(({ category }) => category))];
    };
    const trackedCategories = async () => (await allCategories(visitor, '/api/wishlist-items/'))
      .filter((category) => category === early || category === late);
    expect(await trackedCategories()).toEqual([early, late]);

    expect((await admin.post('/api/admin/wishlist-items/', { title: 'New item', category: late })).status).toBe(201);
    expect((await admin.patch(`/api/admin/wishlist-items/${first}/`, { title: 'Edited title', category: late })).status).toBe(200);
    expect(await trackedCategories()).toEqual([late]);
    expect((await admin.patch(`/api/admin/wishlist-items/${first}/`, { category: early })).status).toBe(200);
    expect(await trackedCategories()).toEqual([early, late]);

    const categories = await allCategories(admin, '/api/admin/wishlist-items/');
    expect((await admin.request('PUT', '/api/admin/wishlist-items/order/', { categories: categories.slice(1) })).status).toBe(400);
    const swapped = categories.map((name) => name === early ? late : name === late ? early : name);
    expect((await admin.request('PUT', '/api/admin/wishlist-items/order/', { categories: swapped })).status).toBe(200);
    expect(await trackedCategories()).toEqual([late, early]);

    expect((await admin.post('/api/admin/wishlist-items/', { title: 'Another new item', category: early })).status).toBe(201);
    expect(await trackedCategories()).toEqual([late, early]);
  });

  it('edits category details for every item without changing category position', async () => {
    const admin = new Client();
    await admin.loginAdmin();
    const category = 'Category to rename';
    const name = 'Renamed category';
    const first = await createItem({ category });
    const second = await createItem({ category });
    await createItem({ category: 'Already used' });
    const endpoint = '/api/admin/wishlist-categories/';
    const before = await ids(admin, '/api/admin/wishlist-items/');
    const description = 'First line\nSecond line';

    expect((await new Client().patch(endpoint, { category, name, description })).status).toBe(403);
    expect((await admin.patch(endpoint, { category, name: 'Already used', description })).status).toBe(409);
    expect((await admin.patch(endpoint, { category, name, description })).status).toBe(200);
    expect(await ids(admin, '/api/admin/wishlist-items/')).toEqual(before);

    const list = await (await new Client().get('/api/wishlist-items/')).json() as Array<{ id: number }>;
    const renamed = list.filter(({ id }) => id === first || id === second);
    expect(renamed).toHaveLength(2);
    for (const item of renamed) expect(item).toMatchObject({ category: name, category_description: description });
  });

  it('rejects partial, duplicate or unknown ids, and requires admin', async () => {
    const admin = new Client();
    await admin.loginAdmin();
    await createItem();
    const current = await ids(admin, '/api/admin/wishlist-items/');
    for (const bad of [current.slice(1), [...current, current[0]], [...current.slice(1), 999999], 'nope']) {
      expect((await admin.request('PUT', '/api/admin/wishlist-items/order/', { ids: bad })).status).toBe(400);
    }
    expect((await new Client().request('PUT', '/api/admin/wishlist-items/order/', { ids: current })).status).toBe(403);
  });
});
