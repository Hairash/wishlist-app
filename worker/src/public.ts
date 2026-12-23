import { readActions, writeActions } from './cookies';
import { getPublicItem, getVisibleItemRow, listPublicItems, serializeAdminItem, serializeComment, type CommentRow } from './db';
import { ApiError, json, noContent, notFound, nowIso, parseId, readJsonObject, type Ctx } from './http';
import { enforceRateLimit } from './ratelimit';
import { charField, validateMarkdown, ValidationError, type FieldErrors } from './validators';

export async function listItems(ctx: Ctx): Promise<Response> {
  return json(await listPublicItems(ctx.env.DB, await readActions(ctx)));
}

export async function reserveItem(ctx: Ctx): Promise<Response> {
  await enforceRateLimit(ctx, 'reserve', ctx.env.RESERVE_RATE_LIMIT, '10/hour');
  const itemId = parseId(ctx.params.itemId);
  const itemRow = await getVisibleItemRow(ctx.env.DB, itemId);
  if (!itemRow) {
    throw notFound();
  }
  if (serializeAdminItem(itemRow).metadata.reservations_enabled === false) {
    throw ApiError.detail(409, 'Reservations are disabled for this item.');
  }

  const errors: FieldErrors = {};
  const name = charField(await readJsonObject(ctx.request), 'reserved_by_name', errors, { allowBlank: true, maxLength: 255 });
  if (Object.keys(errors).length) {
    throw new ValidationError(errors);
  }

  // UNIQUE(item_id) makes this atomic: a concurrent second reservation inserts nothing.
  const created = await ctx.env.DB.prepare(
    `INSERT INTO reservations (item_id, reserved_by_name, created_at) VALUES (?, ?, ?)
     ON CONFLICT (item_id) DO NOTHING RETURNING id`,
  )
    .bind(itemId, name ?? '', nowIso())
    .first<{ id: number }>();
  if (!created) {
    throw ApiError.detail(409, 'Item is already reserved.');
  }

  const actions = await readActions(ctx);
  actions.reservation_ids.push(created.id);
  await writeActions(ctx, actions);

  const item = await getPublicItem(ctx.env.DB, itemId, actions);
  return json(item, 201);
}

export async function undoReservation(ctx: Ctx): Promise<Response> {
  const itemId = parseId(ctx.params.itemId);
  if (!(await getVisibleItemRow(ctx.env.DB, itemId))) {
    throw notFound();
  }
  const reservation = await ctx.env.DB.prepare('SELECT id FROM reservations WHERE item_id = ?')
    .bind(itemId)
    .first<{ id: number }>();
  if (!reservation) {
    throw notFound();
  }

  const actions = await readActions(ctx);
  if (!actions.reservation_ids.includes(reservation.id)) {
    throw ApiError.detail(403, 'Only the user who reserved this item can undo reservation.');
  }

  await ctx.env.DB.prepare('DELETE FROM reservations WHERE id = ?').bind(reservation.id).run();
  actions.reservation_ids = actions.reservation_ids.filter((id) => id !== reservation.id);
  await writeActions(ctx, actions);

  return json(await getPublicItem(ctx.env.DB, itemId, actions));
}

export async function listComments(ctx: Ctx): Promise<Response> {
  const itemId = parseId(ctx.params.itemId);
  if (!(await getVisibleItemRow(ctx.env.DB, itemId))) {
    throw notFound();
  }
  const { results } = await ctx.env.DB.prepare('SELECT * FROM comments WHERE item_id = ? ORDER BY created_at, id')
    .bind(itemId)
    .all<CommentRow>();
  const actions = await readActions(ctx);
  return json(results.map((row) => serializeComment(row, actions)));
}

export async function createComment(ctx: Ctx): Promise<Response> {
  await enforceRateLimit(ctx, 'comment', ctx.env.COMMENT_RATE_LIMIT, '20/hour');
  const itemId = parseId(ctx.params.itemId);
  const item = await getVisibleItemRow(ctx.env.DB, itemId);
  if (!item) {
    throw notFound();
  }
  if (item.comments_enabled !== 1) {
    throw ApiError.detail(403, 'Comments are disabled for this item.');
  }

  const input = await readJsonObject(ctx.request);
  const errors: FieldErrors = {};
  const authorName = charField(input, 'author_name', errors, { allowBlank: true, maxLength: 255 });
  const text = charField(input, 'text', errors, { required: true, maxLength: 5000 });
  if (text !== undefined) {
    const markdownError = validateMarkdown(text);
    if (markdownError) errors.text = [markdownError];
  }
  if (Object.keys(errors).length) {
    throw new ValidationError(errors);
  }

  const row = await ctx.env.DB.prepare(
    'INSERT INTO comments (item_id, author_name, text, created_at) VALUES (?, ?, ?, ?) RETURNING *',
  )
    .bind(itemId, authorName ?? '', text, nowIso())
    .first<CommentRow>();

  const actions = await readActions(ctx);
  actions.comment_ids.push(row!.id);
  await writeActions(ctx, actions);
  return json(serializeComment(row!, actions), 201);
}

export async function undoComment(ctx: Ctx): Promise<Response> {
  const itemId = parseId(ctx.params.itemId);
  const commentId = parseId(ctx.params.commentId);
  if (!(await getVisibleItemRow(ctx.env.DB, itemId))) {
    throw notFound();
  }
  const comment = await ctx.env.DB.prepare('SELECT id FROM comments WHERE id = ? AND item_id = ?')
    .bind(commentId, itemId)
    .first<{ id: number }>();
  if (!comment) {
    throw notFound();
  }

  const actions = await readActions(ctx);
  if (!actions.comment_ids.includes(comment.id)) {
    throw ApiError.detail(403, 'Only the user who created this comment can undo it.');
  }

  await ctx.env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(comment.id).run();
  actions.comment_ids = actions.comment_ids.filter((id) => id !== comment.id);
  await writeActions(ctx, actions);
  return noContent();
}
