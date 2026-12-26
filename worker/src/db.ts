import type { Actions } from './cookies';

export interface ItemRow {
  id: number;
  title: string;
  content_markdown: string;
  metadata: string;
  category: string;
  description_changed_for_reservation_id: number | null;
  is_visible_public: number;
  reservations_visible_public: number;
  comments_enabled: number;
  position: number;
  created_at: string;
  updated_at: string;
}

interface CategoryDetails {
  category_position: number;
  category_description: string;
}

interface PublicItemRow extends ItemRow, CategoryDetails {
  reservation_id: number | null;
  reserved_by_name: string | null;
  reservation_created_at: string | null;
  comments_count: number;
}

export interface CommentRow {
  id: number;
  item_id: number;
  author_name: string;
  text: string;
  created_at: string;
}

const CATEGORY_ORDER = 'LEFT JOIN wishlist_category_order c ON c.name = i.category';
const CATEGORY_DETAILS = 'c.position AS category_position, c.description AS category_description';
const ORDER_ITEMS = 'ORDER BY c.position ASC, i.position ASC, i.id DESC';

const PUBLIC_ITEM_SELECT = `
  SELECT i.*, ${CATEGORY_DETAILS},
         r.id AS reservation_id,
         r.reserved_by_name AS reserved_by_name,
         r.created_at AS reservation_created_at,
         (SELECT COUNT(*) FROM comments c WHERE c.item_id = i.id) AS comments_count
  FROM wishlist_items i
  LEFT JOIN reservations r ON r.item_id = i.id
  ${CATEGORY_ORDER}`;

function parseMetadata(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function serializeAdminItem(row: ItemRow, category?: CategoryDetails) {
  return {
    id: row.id,
    title: row.title,
    content_markdown: row.content_markdown,
    metadata: parseMetadata(row.metadata),
    category: row.category,
    category_position: category?.category_position,
    category_description: category?.category_description,
    position: category ? row.position : undefined,
    is_visible_public: row.is_visible_public === 1,
    reservations_visible_public: row.reservations_visible_public === 1,
    comments_enabled: row.comments_enabled === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function serializePublicItem(row: PublicItemRow, actions: Actions) {
  const showReservation = row.reservation_id !== null && row.reservations_visible_public === 1;
  return {
    ...serializeAdminItem(row),
    category_description: row.category_description,
    reservation: showReservation
      ? {
          id: row.reservation_id,
          reserved_by_name: row.reserved_by_name ?? '',
          created_at: row.reservation_created_at,
          can_undo: actions.reservation_ids.includes(row.reservation_id as number),
        }
      : null,
    description_changed_after_reservation:
      showReservation && row.description_changed_for_reservation_id === row.reservation_id,
    comments_count: row.comments_count,
  };
}

export function serializeComment(row: CommentRow, actions: Actions) {
  return {
    id: row.id,
    author_name: row.author_name,
    text: row.text,
    created_at: row.created_at,
    can_undo: actions.comment_ids.includes(row.id),
  };
}

export async function listPublicItems(db: D1Database, actions: Actions) {
  const { results } = await db
    .prepare(`${PUBLIC_ITEM_SELECT} WHERE i.is_visible_public = 1 ${ORDER_ITEMS}`)
    .all<PublicItemRow>();
  return results.map((row) => serializePublicItem(row, actions));
}

export async function getPublicItem(db: D1Database, itemId: number, actions: Actions) {
  const row = await db
    .prepare(`${PUBLIC_ITEM_SELECT} WHERE i.id = ? AND i.is_visible_public = 1`)
    .bind(itemId)
    .first<PublicItemRow>();
  return row ? serializePublicItem(row, actions) : null;
}

export function getVisibleItemRow(db: D1Database, itemId: number) {
  return db.prepare('SELECT * FROM wishlist_items WHERE id = ? AND is_visible_public = 1').bind(itemId).first<ItemRow>();
}

export function getItemRow(db: D1Database, itemId: number) {
  return db.prepare('SELECT * FROM wishlist_items WHERE id = ?').bind(itemId).first<ItemRow>();
}

export async function serializeOrderedAdminItem(db: D1Database, row: ItemRow) {
  const category = await db.prepare(`SELECT ${CATEGORY_DETAILS} FROM wishlist_category_order c WHERE name = ?`)
    .bind(row.category)
    .first<CategoryDetails>();
  return serializeAdminItem(row, category ?? undefined);
}

export async function listAdminItems(db: D1Database) {
  const { results } = await db
    .prepare(`SELECT i.*, ${CATEGORY_DETAILS} FROM wishlist_items i ${CATEGORY_ORDER} ${ORDER_ITEMS}`)
    .all<ItemRow & CategoryDetails>();
  return results.map((row) => serializeAdminItem(row, row));
}
