import { parseCloudinaryUrl, uploadImage } from './cloudinary';
import { endAdminSession, isAdmin, requireAdmin, startAdminSession } from './cookies';
import { timingSafeEqual } from './crypto';
import { getItemRow, listAdminItems, serializeAdminItem, serializeOrderedAdminItem, type ItemRow } from './db';
import { ApiError, json, noContent, notFound, nowIso, parseId, readJsonObject, type Ctx } from './http';
import { booleanField, charField, validateMarkdown, validateMetadata, ValidationError, type FieldErrors } from './validators';

const MAX_IMAGES = 5;

// --- Session ---------------------------------------------------------------------------------

export async function getSession(ctx: Ctx): Promise<Response> {
  return json({ is_authenticated: await isAdmin(ctx) });
}

export async function login(ctx: Ctx): Promise<Response> {
  const configured = ctx.env.ADMIN_PASSWORD ?? '';
  const input = await readJsonObject(ctx.request);
  const provided = typeof input.password === 'string' ? input.password : '';
  if (!configured || !timingSafeEqual(provided, configured)) {
    throw ApiError.detail(401, 'Invalid admin password.');
  }
  await startAdminSession(ctx);
  return json({ is_authenticated: true });
}

export async function logout(ctx: Ctx): Promise<Response> {
  endAdminSession(ctx);
  return noContent();
}

// --- Items -----------------------------------------------------------------------------------

type ItemFields = Partial<{
  title: string;
  content_markdown: string;
  category: string;
  metadata: Record<string, unknown>;
  is_visible_public: boolean;
  reservations_visible_public: boolean;
  comments_enabled: boolean;
}>;

function validateItemInput(input: Record<string, unknown>, partial: boolean): ItemFields {
  const errors: FieldErrors = {};
  const fields: ItemFields = {};

  const title = charField(input, 'title', errors, { required: !partial, maxLength: 255 });
  if (title !== undefined) fields.title = title;

  const content = charField(input, 'content_markdown', errors, { allowBlank: true });
  if (content !== undefined) {
    const markdownError = validateMarkdown(content);
    if (markdownError) errors.content_markdown = [markdownError];
    else fields.content_markdown = content;
  }

  const category = charField(input, 'category', errors, { allowBlank: true, maxLength: 80 });
  if (category !== undefined) fields.category = category;

  if ('metadata' in input) {
    const result = validateMetadata(input.metadata);
    if (result.error) errors.metadata = result.error;
    else fields.metadata = result.value;
  }

  for (const name of ['is_visible_public', 'reservations_visible_public', 'comments_enabled'] as const) {
    const value = booleanField(input, name, errors);
    if (value !== undefined) fields[name] = value;
  }

  if (Object.keys(errors).length) {
    throw new ValidationError(errors);
  }
  return fields;
}

function toColumns(fields: ItemFields): Record<string, string | number> {
  const columns: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'boolean') columns[key] = value ? 1 : 0;
    else if (key === 'metadata') columns[key] = JSON.stringify(value);
    else columns[key] = value as string;
  }
  return columns;
}

export async function listItems(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  return json(await listAdminItems(ctx.env.DB));
}

export async function createItem(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  const fields = validateItemInput(await readJsonObject(ctx.request), false);
  const now = nowIso();
  const columns = { content_markdown: '', metadata: '{}', ...toColumns(fields), created_at: now, updated_at: now };
  const names = Object.keys(columns);
  // Category order is separate; a new item goes after the existing items.
  const row = await ctx.env.DB.prepare(
    `INSERT INTO wishlist_items (${names.join(', ')}, position)
     VALUES (${names.map(() => '?').join(', ')}, (SELECT COALESCE(MAX(position), 0) + 1 FROM wishlist_items))
     RETURNING *`,
  )
    .bind(...Object.values(columns))
    .first<ItemRow>();
  return json(await serializeOrderedAdminItem(ctx.env.DB, row!), 201);
}

export async function updateItem(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  const itemId = parseId(ctx.params.itemId);
  if (!(await getItemRow(ctx.env.DB, itemId))) {
    throw notFound();
  }
  const fields = validateItemInput(await readJsonObject(ctx.request), true);
  const columns = { ...toColumns(fields), updated_at: nowIso() };
  const assignments = Object.keys(columns).map((name) => `${name} = ?`);
  const values = Object.values(columns);
  if (fields.content_markdown !== undefined) {
    assignments.push(`description_changed_for_reservation_id = CASE
      WHEN content_markdown <> ? THEN (SELECT id FROM reservations WHERE item_id = wishlist_items.id)
      ELSE description_changed_for_reservation_id
    END`);
    values.push(fields.content_markdown);
  }
  const row = await ctx.env.DB.prepare(
    `UPDATE wishlist_items SET ${assignments.join(', ')} WHERE id = ? RETURNING *`,
  )
    .bind(...values, itemId)
    .first<ItemRow>();
  if (!row) throw notFound();
  return json(await serializeOrderedAdminItem(ctx.env.DB, row));
}

export async function updateCategory(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  const input = await readJsonObject(ctx.request);
  const errors: FieldErrors = {};
  const category = charField(input, 'category', errors, { required: true, allowBlank: true, maxLength: 80 });
  const name = charField(input, 'name', errors, { required: true, allowBlank: category === '', maxLength: 80 });
  const description = charField(input, 'description', errors, { required: true, allowBlank: true, maxLength: 2000 });
  if (Object.keys(errors).length || category === undefined || name === undefined || description === undefined) {
    throw new ValidationError(errors);
  }

  const db = ctx.env.DB;
  const updated = await db.prepare(
    `UPDATE wishlist_category_order SET name = ?, description = ?
     WHERE name = ? AND (name = ? OR NOT EXISTS (SELECT 1 FROM wishlist_category_order WHERE name = ?))
     RETURNING name, description`,
  ).bind(name, description, category, name, name).first<{ name: string; description: string }>();
  if (updated) return json(updated);
  if (!(await db.prepare('SELECT 1 FROM wishlist_category_order WHERE name = ?').bind(category).first())) {
    throw notFound();
  }
  throw ApiError.detail(409, 'A category with this name already exists.');
}

async function reorderCategories(db: D1Database, categories: unknown): Promise<void> {
  const { results } = await db.prepare(
    `SELECT name, position FROM wishlist_category_order
     WHERE EXISTS (SELECT 1 FROM wishlist_items WHERE category = name)
     ORDER BY position`,
  ).all<{ name: string; position: number }>();
  const existing = new Set(results.map(({ name }) => name));
  if (
    !Array.isArray(categories) ||
    categories.length !== existing.size ||
    new Set(categories).size !== categories.length ||
    !categories.every((name) => typeof name === 'string' && existing.has(name))
  ) {
    throw new ValidationError({ categories: ['Provide every category containing items exactly once.'] });
  }
  if (categories.length === 0) return;

  // Reuse only the active slots to keep the places of temporarily empty categories.
  await db.batch(categories.map((name, index) => db
    .prepare('UPDATE wishlist_category_order SET position = ? WHERE name = ?')
    .bind(results[index].position, name)));
}

export async function reorderItems(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  const body = await readJsonObject(ctx.request);
  const db = ctx.env.DB;
  if ('categories' in body) {
    await reorderCategories(db, body.categories);
    return json(await listAdminItems(db));
  }

  const { ids } = body;
  const { results } = await db.prepare('SELECT id FROM wishlist_items').all<{ id: number }>();
  const existing = new Set(results.map((row) => row.id));

  const valid =
    Array.isArray(ids) &&
    ids.length === existing.size &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === 'number' && existing.has(id));
  if (!valid) {
    throw new ValidationError({ ids: ['Provide every item id exactly once.'] });
  }

  await db.batch((ids as number[]).map((id, index) => db.prepare('UPDATE wishlist_items SET position = ? WHERE id = ?').bind(index, id)));
  return json(await listAdminItems(db));
}

export async function deleteItem(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  const itemId = parseId(ctx.params.itemId);
  const db = ctx.env.DB;
  if (ctx.request.headers.get('X-Confirm-Delete') !== 'true') {
    if (!(await getItemRow(db, itemId))) throw notFound();
    throw ApiError.detail(400, 'Confirm item deletion before continuing.');
  }
  const confirmedReservation = ctx.request.headers.get('X-Confirm-Reserved-Delete') === 'true';
  const deleted = await db.prepare(
    `DELETE FROM wishlist_items
     WHERE id = ? AND (? = 1 OR NOT EXISTS (SELECT 1 FROM reservations WHERE item_id = ?))
     RETURNING id`,
  )
    .bind(itemId, Number(confirmedReservation), itemId)
    .first<{ id: number }>();
  if (deleted) return noContent();

  if (!(await getItemRow(db, itemId))) throw notFound();
  throw ApiError.detail(409, 'This item is reserved. Deleting it also removes the reservation. Delete anyway?');
}

// --- Images ----------------------------------------------------------------------------------

export async function uploadImages(ctx: Ctx): Promise<Response> {
  await requireAdmin(ctx);
  const cloudinary = parseCloudinaryUrl(ctx.env.CLOUDINARY_URL);
  if (!cloudinary) {
    throw ApiError.detail(503, 'Image uploads are not configured.');
  }

  const itemId = parseId(ctx.params.itemId);
  const item = await getItemRow(ctx.env.DB, itemId);
  if (!item) {
    throw notFound();
  }

  let form: FormData;
  try {
    form = await ctx.request.formData();
  } catch {
    throw ApiError.detail(400, 'Expected multipart form data.');
  }
  const files = form.getAll('images').filter((entry): entry is File => typeof entry !== 'string');
  if (!files.length) {
    throw ApiError.detail(400, 'Please provide at least one image file.');
  }

  const persistMetadata = !['0', 'false', 'no'].includes(String(form.get('persist_metadata') ?? 'true').toLowerCase());
  const metadata = serializeAdminItem(item).metadata;

  let existingCount: number;
  if (persistMetadata) {
    existingCount = Array.isArray(metadata.images) ? metadata.images.length : 0;
  } else {
    existingCount = Number(form.get('existing_image_count') ?? 0);
    if (!Number.isInteger(existingCount)) {
      throw ApiError.detail(400, 'Invalid existing image count.');
    }
    existingCount = Math.max(existingCount, 0);
  }

  if (existingCount + files.length > MAX_IMAGES) {
    throw ApiError.detail(400, `You can attach at most ${MAX_IMAGES} images per item.`);
  }
  if (files.some((file) => !file.type.startsWith('image/'))) {
    throw ApiError.detail(400, 'Only image files are allowed.');
  }

  const urls: string[] = [];
  for (const file of files) {
    try {
      urls.push(await uploadImage(cloudinary, file, `wishlist-images/${itemId}`));
    } catch (error) {
      console.error('Image upload failed', error);
      throw ApiError.detail(502, 'Image upload failed.');
    }
  }

  if (!persistMetadata) {
    return json({ urls });
  }

  const existingImages = Array.isArray(metadata.images) ? metadata.images : [];
  const updated = await ctx.env.DB.prepare('UPDATE wishlist_items SET metadata = ?, updated_at = ? WHERE id = ? RETURNING *')
    .bind(JSON.stringify({ ...metadata, images: [...existingImages, ...urls] }), nowIso(), itemId)
    .first<ItemRow>();
  if (!updated) throw notFound();
  return json(await serializeOrderedAdminItem(ctx.env.DB, updated));
}
