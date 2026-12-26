import { useEffect, useRef, useState } from 'react';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

function isSafeHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderInlineMarkdown(text, keyPrefix) {
  const parts = [];
  const regex = /(!?\[[^\]]*\]\([^)]+\))/g;
  const tokens = text.split(regex);

  tokens.forEach((token, idx) => {
    const imageMatch = token.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imageMatch) {
      const [, alt, src] = imageMatch;
      if (isSafeHttpUrl(src)) {
        parts.push(<img key={`${keyPrefix}-img-${idx}`} src={src} alt={alt || 'Markdown image'} />);
      }
      return;
    }

    const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHttpUrl(href)) {
        parts.push(
          <a key={`${keyPrefix}-link-${idx}`} href={href} target="_blank" rel="noreferrer">
            {label}
          </a>,
        );
      } else {
        parts.push(label);
      }
      return;
    }

    const boldRegex = /(\*\*[^*]+\*\*)/g;
    const boldParts = token.split(boldRegex);
    boldParts.forEach((segment, boldIdx) => {
      if (segment.startsWith('**') && segment.endsWith('**')) {
        parts.push(<strong key={`${keyPrefix}-bold-${idx}-${boldIdx}`}>{segment.slice(2, -2)}</strong>);
      } else {
        parts.push(segment);
      }
    });
  });

  return parts;
}

function renderSafeMarkdown(markdown) {
  return (markdown || '').split(/\n{2,}/).map((paragraph, index) => (
    <p key={`md-${index}`}>{renderInlineMarkdown(paragraph, `md-${index}`)}</p>
  ));
}

// API errors look like {"error": {"status_code": 400, "errors": {"detail": "..."} | {"field": ["..."]}}}.
function extractErrorMessage(payload) {
  const errors = payload?.error?.errors ?? payload;
  if (!errors || typeof errors !== 'object') {
    return null;
  }
  if (typeof errors.detail === 'string') {
    return errors.detail;
  }
  for (const value of Object.values(errors)) {
    const message = Array.isArray(value) ? value[0] : value;
    if (typeof message === 'string') {
      return message;
    }
    if (message && typeof message === 'object') {
      const nested = extractErrorMessage(message);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

async function requestJson(url, options) {
  const isFormDataBody = options?.body instanceof FormData;
  const response = await fetch(url, {
    headers: isFormDataBody
      ? { ...(options?.headers ?? {}) }
      : {
          'Content-Type': 'application/json',
          ...(options?.headers ?? {}),
        },
    credentials: 'include',
    ...options,
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = new Error(extractErrorMessage(payload) ?? 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }

  return payload;
}

function groupWishlistItems(items) {
  const groups = new Map();
  for (const item of items) {
    const category = item.category || '';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(item);
  }
  return [...groups]
    .map(([category, group]) => [category, group.sort((a, b) => (a.position ?? 0) - (b.position ?? 0))])
    .sort(([, a], [, b]) => (a[0].category_position ?? 0) - (b[0].category_position ?? 0));
}

function WishlistCategory({ id, category, description, controls, onEdit, editDisabled, children }) {
  const dialog = useRef(null);
  const [draft, setDraft] = useState({ name: '', description: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const title = category || 'Uncategorized';

  function openEditor() {
    setDraft({ name: category, description: description ?? '' });
    setError('');
    dialog.current.showModal();
  }

  async function saveCategory(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onEdit(category, draft);
      dialog.current?.close();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="wishlist-category">
      <div className="wishlist-category-header">
        <h2>{onEdit ? (
          <button type="button" className="inline-title category-edit-trigger" disabled={editDisabled} onClick={openEditor}>
            {title}
          </button>
        ) : title}</h2>
        {controls}
      </div>
      {onEdit ? (
        <button type="button" className="category-description category-edit-trigger" disabled={editDisabled} onClick={openEditor}>
          {description || '+ Add category description'}
        </button>
      ) : description && <p className="category-description">{description}</p>}
      {children}
      {onEdit && (
        <dialog
          ref={dialog}
          className="modal-content category-editor"
          aria-label={`Edit category: ${title}`}
          onCancel={(event) => { if (saving) event.preventDefault(); }}
        >
          <form onSubmit={saveCategory}>
            <h3>Edit category</h3>
            <label htmlFor={`${id}-name`}>Category name</label>
            <input id={`${id}-name`} required={Boolean(category)} maxLength={80}
              placeholder="Uncategorized" value={draft.name} disabled={saving}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <label htmlFor={`${id}-description`}>Category description</label>
            <textarea id={`${id}-description`} maxLength={2000} rows={5}
              value={draft.description} disabled={saving}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
            {error && <p role="alert">{error}</p>}
            <div className="dialog-actions">
              <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              <button type="button" disabled={saving} onClick={() => dialog.current.close()}>Cancel</button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  );
}

function WishlistTitle() {
  return <h1 className="site-title"><span lang="ru">Ваня Чайка</span> · Wishlist</h1>;
}

function ItemGallery({ images, title, onRemove, disabled }) {
  const dialog = useRef(null);
  const [index, setIndex] = useState(0);

  function openPhoto(photoIndex) {
    setIndex(photoIndex);
    dialog.current.showModal();
  }

  return (
    <>
      <div className="item-images">
        {images.map((image, photoIndex) => (
          <div className="item-photo" key={image}>
            <button type="button" onClick={() => openPhoto(photoIndex)} aria-label={`Open photo ${photoIndex + 1} for ${title}`}>
              <img src={image} alt={`Preview for ${title}`} />
            </button>
            {onRemove && (
              <button
                className="remove-photo"
                type="button"
                aria-label={`Remove photo ${photoIndex + 1} from ${title}`}
                onClick={() => onRemove(image)}
                disabled={disabled}
              >×</button>
            )}
          </div>
        ))}
      </div>
      <dialog
        ref={dialog}
        className="image-gallery"
        aria-label={`Photos for ${title}`}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current.close();
        }}
      >
        <button className="gallery-close" type="button" aria-label="Close photo" onClick={() => dialog.current.close()}>×</button>
        <img className="gallery-photo" src={images[index] ?? images[0]} alt={`${title}, photo ${index + 1} of ${images.length}`} />
        {images.length > 1 && (
          <div className="gallery-navigation">
            <button type="button" aria-label="Previous photo" disabled={index === 0} onClick={() => setIndex(index - 1)}>‹</button>
            <span aria-live="polite">{index + 1} / {images.length}</span>
            <button type="button" aria-label="Next photo" disabled={index === images.length - 1} onClick={() => setIndex(index + 1)}>›</button>
          </div>
        )}
      </dialog>
    </>
  );
}

function ItemCard({
  item,
  comments,
  commentsLoading,
  commentsError,
  onReserve,
  onUndoReserve,
  onCreateComment,
  onUndoComment,
}) {
  const [reservationName, setReservationName] = useState('');
  const [commentAuthor, setCommentAuthor] = useState('');
  const [commentText, setCommentText] = useState('');
  const [isReserveDialogOpen, setIsReserveDialogOpen] = useState(false);
  const [isCommentFormDialogOpen, setIsCommentFormDialogOpen] = useState(false);
  const [reserveState, setReserveState] = useState({ status: 'idle', message: '' });
  const [commentState, setCommentState] = useState({ status: 'idle', message: '' });

  const images = Array.isArray(item.metadata?.images) ? item.metadata.images.filter(isSafeHttpUrl) : [];

  async function handleReserve(event) {
    event.preventDefault();
    setReserveState({ status: 'loading', message: '' });

    try {
      const updatedItem = await onReserve(item.id, reservationName);
      setReserveState({
        status: 'success',
        message: updatedItem.reservation?.reserved_by_name ? `Reserved by ${updatedItem.reservation.reserved_by_name}` : 'Reserved anonymously',
      });
      setReservationName('');
      setIsReserveDialogOpen(false);
    } catch (error) {
      setReserveState({ status: 'error', message: error.message });
    }
  }

  async function handleCommentSubmit(event) {
    event.preventDefault();
    setCommentState({ status: 'loading', message: '' });

    try {
      await onCreateComment(item.id, {
        author_name: commentAuthor,
        text: commentText,
      });
      setCommentState({ status: 'success', message: 'Comment posted.' });
      setCommentAuthor('');
      setCommentText('');
      setIsCommentFormDialogOpen(false);
    } catch (error) {
      setCommentState({ status: 'error', message: error.message });
    }
  }

  return (
    <article id={`wishlist-item-${item.id}`} tabIndex={-1} className="item-card">
      <div className="item-card-header">
        <h3>{item.title}</h3>
        <div className="item-card-actions">
          {item.reservation ? (
            <>
              <span className="reservation-pill">Reserved: {item.reservation.reserved_by_name || 'Anonymous'}</span>
              {item.reservation.can_undo ? (
                <button type="button" onClick={() => onUndoReserve(item.id)} className="button-pill">Undo reserve</button>
              ) : null}
            </>
          ) : item.metadata?.reservations_enabled !== false ? (
            <button type="button" onClick={() => setIsReserveDialogOpen(true)} className="button-pill reserve-button">
              Reserve
            </button>
          ) : null}
        </div>
      </div>

      {item.description_changed_after_reservation && (
        <p className="reservation-update"><span aria-hidden="true">⚠</span> Description changed after reservation</p>
      )}
      <div className="markdown">{renderSafeMarkdown(item.content_markdown)}</div>

      {images.length > 0 && <ItemGallery images={images} title={item.title} />}

      <section className="comments-preview">
        {commentsLoading ? <p>Loading comments...</p> : null}
        {commentsError ? <p role="alert">{commentsError}</p> : null}

        {!commentsLoading && comments.length > 0 ? (
          <ul className="comment-blocks">
            {comments.map((comment) => (
              <li key={comment.id} className="comment-pill">
                <span>
                  <strong>{comment.author_name || 'Anonymous'}:</strong> {comment.text}
                </span>
                {comment.can_undo ? (
                  <button type="button" onClick={() => onUndoComment(item.id, comment.id)} className="button-pill">
                    Remove comment
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {item.comments_enabled ? (
          <button type="button" onClick={() => setIsCommentFormDialogOpen(true)} className="button-pill">
            Add comment
          </button>
        ) : (
          <p>Comments are disabled for this item.</p>
        )}
      </section>

      {reserveState.message && <p role="status">{reserveState.message}</p>}

      {isReserveDialogOpen && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby={`reserve-title-${item.id}`}>
            <h3 id={`reserve-title-${item.id}`}>Reserve: {item.title}</h3>
            <form onSubmit={handleReserve}>
              <label htmlFor={`reserve-name-${item.id}`}>Your name (optional)</label>
              <input
                id={`reserve-name-${item.id}`}
                value={reservationName}
                onChange={(event) => setReservationName(event.target.value)}
                placeholder="Anonymous"
              />
              <div className="dialog-actions">
                <button type="submit" disabled={reserveState.status === 'loading'}>
                  {reserveState.status === 'loading' ? 'Reserving...' : 'Confirm reserve'}
                </button>
                <button type="button" onClick={() => setIsReserveDialogOpen(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isCommentFormDialogOpen && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-content comment-dialog" role="dialog" aria-modal="true" aria-labelledby={`comment-form-title-${item.id}`}>
            <div className="comments-heading">
              <h3 id={`comment-form-title-${item.id}`}>Add comment: {item.title}</h3>
              <button type="button" onClick={() => setIsCommentFormDialogOpen(false)}>Close</button>
            </div>

            {item.comments_enabled ? (
              <form onSubmit={handleCommentSubmit}>
                <label htmlFor={`comment-author-${item.id}`}>Name (optional)</label>
                <input
                  id={`comment-author-${item.id}`}
                  value={commentAuthor}
                  onChange={(event) => setCommentAuthor(event.target.value)}
                />

                <label htmlFor={`comment-text-${item.id}`}>Comment</label>
                <textarea
                  id={`comment-text-${item.id}`}
                  required
                  value={commentText}
                  onChange={(event) => setCommentText(event.target.value)}
                />

                <button type="submit" disabled={commentState.status === 'loading'}>
                  {commentState.status === 'loading' ? 'Posting...' : 'Post comment'}
                </button>
              </form>
            ) : (
              <p>Comments are disabled for this item.</p>
            )}
            {commentState.message && <p role="status">{commentState.message}</p>}
          </div>
        </div>
      )}
    </article>
  );
}

function PublicWishlistView() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [commentsByItem, setCommentsByItem] = useState({});

  useEffect(() => {
    let alive = true;
    async function loadItems() {
      try {
        const data = await requestJson(`${API_BASE}/wishlist-items/`);
        if (alive) {
          if (!Array.isArray(data)) {
            setError('Unexpected wishlist API response.');
            return;
          }

          setItems(data);
          setError('');

          const commentResults = await Promise.all(
            data.map(async (item) => {
              try {
                const list = await requestJson(`${API_BASE}/wishlist-items/${item.id}/comments/`);
                return [item.id, { list, loading: false, error: '' }];
              } catch (commentLoadError) {
                return [item.id, { list: [], loading: false, error: commentLoadError.message }];
              }
            }),
          );
          if (alive) {
            setCommentsByItem(Object.fromEntries(commentResults));
          }
        }
      } catch (loadError) {
        if (alive) {
          setError(loadError.message);
        }
      } finally {
        if (alive) {
          setLoading(false);
        }
      }
    }

    loadItems();
    return () => {
      alive = false;
    };
  }, []);

  async function reserveItem(itemId, reservedByName) {
    const updatedItem = await requestJson(`${API_BASE}/wishlist-items/${itemId}/reserve/`, {
      method: 'POST',
      body: JSON.stringify({ reserved_by_name: reservedByName }),
    });

    setItems((current) => current.map((item) => (item.id === itemId ? updatedItem : item)));
    return updatedItem;
  }

  async function createComment(itemId, payload) {
    const comment = await requestJson(`${API_BASE}/wishlist-items/${itemId}/comments/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    setCommentsByItem((current) => {
      const currentList = current[itemId]?.list ?? [];
      return {
        ...current,
        [itemId]: {
          list: [...currentList, comment],
          loading: false,
          error: '',
        },
      };
    });
    return comment;
  }

  async function undoReserve(itemId) {
    const updatedItem = await requestJson(`${API_BASE}/wishlist-items/${itemId}/reserve/`, {
      method: 'DELETE',
    });
    setItems((current) => current.map((item) => (item.id === itemId ? updatedItem : item)));
  }

  async function undoComment(itemId, commentId) {
    await requestJson(`${API_BASE}/wishlist-items/${itemId}/comments/${commentId}/`, {
      method: 'DELETE',
    });
    setCommentsByItem((current) => {
      const currentList = current[itemId]?.list ?? [];
      return {
        ...current,
        [itemId]: {
          list: currentList.filter((comment) => comment.id !== commentId),
          loading: false,
          error: '',
        },
      };
    });
  }

  if (loading) {
    return <p>Loading wishlist...</p>;
  }

  if (error) {
    return <p role="alert">{error}</p>;
  }

  if (items.length === 0) return <p>No wishlist items available yet.</p>;

  const groups = groupWishlistItems(items);
  return (
    <div className="wishlist-workspace">
      <WishlistContents groups={groups} />
      <div className="wishlist-categories">
        {groups.map(([category, group], index) => (
          <WishlistCategory
            key={category}
            id={`wishlist-category-${index}`}
            category={category}
            description={group[0].category_description}
          >
            {group.map((item) => {
              const commentState = commentsByItem[item.id] ?? { list: [], loading: false, error: '' };
              return (
                <ItemCard
                  key={item.id}
                  item={item}
                  comments={commentState.list}
                  commentsLoading={commentState.loading}
                  commentsError={commentState.error}
                  onReserve={reserveItem}
                  onUndoReserve={undoReserve}
                  onCreateComment={createComment}
                  onUndoComment={undoComment}
                />
              );
            })}
          </WishlistCategory>
        ))}
      </div>
    </div>
  );
}

const EMPTY_CATEGORY = { selected: '', newName: '' };

function CategoryField({ id, categories, value, onChange }) {
  return (
    <>
      <label htmlFor={id}>Category</label>
      <select
        id={id}
        value={value.selected === null ? 'new' : `category:${value.selected}`}
        onChange={(event) => {
          const choice = event.target.value;
          onChange({ selected: choice === 'new' ? null : choice.slice('category:'.length), newName: '' });
        }}
      >
        <option value="category:">Uncategorized</option>
        {categories.map((category) => <option key={category} value={`category:${category}`}>{category}</option>)}
        <option value="new">New category…</option>
      </select>
      {value.selected === null && (
        <>
          <label htmlFor={`${id}-new`}>New category name</label>
          <input
            id={`${id}-new`}
            required
            maxLength={80}
            pattern={'.*\\S.*'}
            value={value.newName}
            onChange={(event) => onChange({ selected: null, newName: event.target.value })}
          />
        </>
      )}
    </>
  );
}

function WishlistContents({ groups }) {
  const [expanded, setExpanded] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const navigationRef = useRef(null);

  useEffect(() => {
    if (!expanded) return undefined;
    const cards = groups.flatMap(([, items]) => items.map(({ id }) => ({
      id,
      element: document.getElementById(`wishlist-item-${id}`),
    }))).filter(({ element }) => element);
    let frame = null;

    function updateActiveCard() {
      frame = null;
      const readingLine = Math.min(150, window.innerHeight * 0.3);
      let current = null;
      for (const { id, element } of cards) {
        const { top, bottom } = element.getBoundingClientRect();
        if (top > readingLine) {
          if (current === null && top < window.innerHeight && bottom > 0) current = id;
          break;
        }
        current = id;
      }
      setActiveId(current);
    }

    function onScroll() {
      if (frame === null) frame = requestAnimationFrame(updateActiveCard);
    }

    updateActiveCard();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [expanded, groups]);

  useEffect(() => {
    const navigation = navigationRef.current;
    const active = navigation?.querySelector('[aria-current="location"]');
    if (!expanded || !active) return;
    if (getComputedStyle(navigation).overflowY !== 'auto') return;
    const bounds = navigation.getBoundingClientRect();
    const link = active.getBoundingClientRect();
    if (link.top < bounds.top) navigation.scrollTop += link.top - bounds.top;
    else if (link.bottom > bounds.bottom) navigation.scrollTop += link.bottom - bounds.bottom;
  }, [activeId, expanded]);

  return (
    <aside className="wishlist-contents" data-expanded={expanded}>
      <button
        type="button"
        className="contents-toggle"
        aria-controls="wishlist-contents-list"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span aria-hidden="true">{expanded ? '‹' : '☰'}</span>
        Contents
      </button>
      <nav id="wishlist-contents-list" ref={navigationRef} aria-label="Wishlist contents" hidden={!expanded}>
        <ul>
          {groups.map(([category, items], index) => (
            <li key={category}>
              <a href={`#wishlist-category-${index}`}>{category || 'Uncategorized'}</a>
              <ul>
                {items.map((item) => (
                  <li key={item.id}>
                    <a href={`#wishlist-item-${item.id}`} aria-current={activeId === item.id ? 'location' : undefined}>
                      {item.title}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}

function AdminPanel({ onLogout }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formState, setFormState] = useState({ title: '', content_markdown: '' });
  const [creating, setCreating] = useState(false);
  const [savingNewItem, setSavingNewItem] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [category, setCategory] = useState(EMPTY_CATEGORY);
  const categories = [...new Set(items.map((item) => item.category).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));

  async function loadItems() {
    try {
      const payload = await requestJson(`${API_BASE}/admin/wishlist-items/`);
      setItems(Array.isArray(payload) ? payload : []);
      setError(Array.isArray(payload) ? '' : 'Unexpected admin API response.');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadItems();
  }, []);

  async function handleCreate(event) {
    event.preventDefault();
    setSavingNewItem(true);
    try {
      const created = await requestJson(`${API_BASE}/admin/wishlist-items/`, {
        method: 'POST',
        body: JSON.stringify({
          ...formState,
          category: category.selected ?? category.newName,
        }),
      });
      setItems((current) => [...current, created]);
      setFormState({ title: '', content_markdown: '' });
      setCreating(false);
      setCategory(EMPTY_CATEGORY);
      setError('');
    } catch (createError) {
      setError(createError.message);
    } finally {
      setSavingNewItem(false);
    }
  }

  async function updateItem(itemId, fields) {
    const updated = await requestJson(`${API_BASE}/admin/wishlist-items/${itemId}/`, {
      method: 'PATCH',
      body: JSON.stringify(fields),
    });
    setItems((current) => current.map((item) => (item.id === itemId ? updated : item)));
    return updated;
  }

  async function updateCategory(categoryName, draft) {
    const saved = await requestJson(`${API_BASE}/admin/wishlist-categories/`, {
      method: 'PATCH',
      body: JSON.stringify({ category: categoryName, ...draft }),
    });
    setItems((current) => current.map((item) => (item.category || '') === categoryName
      ? { ...item, category: saved.name, category_description: saved.description }
      : item));
    setCategory((current) => current.selected === categoryName ? { ...current, selected: saved.name } : current);
  }

  async function uploadImages(itemId, files) {
    const formData = new FormData();
    for (const file of files) formData.append('images', file);
    const updated = await requestJson(`${API_BASE}/admin/wishlist-items/${itemId}/images/`, {
      method: 'POST',
      body: formData,
    });
    setItems((current) => current.map((item) => (item.id === itemId ? updated : item)));
  }

  async function saveOrder(order) {
    setOrdering(true);
    try {
      const updated = await requestJson(`${API_BASE}/admin/wishlist-items/order/`, {
        method: 'PUT',
        body: JSON.stringify(order),
      });
      const sorted = new Map(updated.map((item, index) => [item.id, { ...item, index }]));
      setItems((current) => [...current]
        .sort((a, b) => (sorted.get(a.id)?.index ?? -1) - (sorted.get(b.id)?.index ?? -1))
        .map((item) => {
          const saved = sorted.get(item.id);
          return saved && saved.category === item.category
            ? { ...item, position: saved.position, category_position: saved.category_position }
            : item;
        }));
      setError('');
    } catch (moveError) {
      setError(moveError.message);
    } finally {
      setOrdering(false);
    }
  }

  function moveItem(item, neighbor) {
    const ids = groups.flatMap(([, group]) => group.map(({ id }) => id));
    const a = ids.indexOf(item.id);
    const b = ids.indexOf(neighbor.id);
    [ids[a], ids[b]] = [ids[b], ids[a]];
    return saveOrder({ ids });
  }

  const groups = groupWishlistItems(items);

  function moveCategory(index, delta) {
    const reordered = [...groups];
    const target = index + delta;
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    return saveOrder({ categories: reordered.map(([name]) => name) });
  }

  async function deleteItem(itemId) {
    if (!window.confirm('Delete this wishlist item? This cannot be undone.')) return;
    try {
      const url = `${API_BASE}/admin/wishlist-items/${itemId}/`;
      const headers = { 'X-Confirm-Delete': 'true' };
      try {
        await requestJson(url, { method: 'DELETE', headers });
      } catch (error) {
        if (error.status !== 409) throw error;
        if (!window.confirm(error.message)) return;
        await requestJson(url, {
          method: 'DELETE',
          headers: { ...headers, 'X-Confirm-Reserved-Delete': 'true' },
        });
      }
      setItems((current) => current.filter((item) => item.id !== itemId));
      setError('');
    } catch (deleteError) {
      setError(deleteError.message);
    }
  }

  return (
    <>
      <WishlistTitle />
      <div className="admin-toolbar">
        <h2>Admin Wishlist Manager</h2>
        <button type="button" onClick={() => setCreating(!creating)} disabled={ordering || savingNewItem}>
          {creating ? 'Cancel' : '+ Add item'}
        </button>
        <button type="button" onClick={onLogout}>Log out</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {creating && (
        <form className="item-card" onSubmit={handleCreate}>
          <h2>Add item</h2>
          <label htmlFor="create-title">Title</label>
          <input id="create-title" required value={formState.title} onChange={(event) => setFormState((s) => ({ ...s, title: event.target.value }))} />
          <CategoryField id="create-category" categories={categories} value={category} onChange={setCategory} />
          <label htmlFor="create-markdown">Description</label>
          <textarea id="create-markdown" value={formState.content_markdown} onChange={(event) => setFormState((s) => ({ ...s, content_markdown: event.target.value }))} />
          <button type="submit" disabled={savingNewItem || ordering}>{savingNewItem ? 'Adding…' : 'Add item'}</button>
        </form>
      )}
      {loading && <p>Loading wishlist…</p>}
      {!loading && !items.length && <p>No wishlist items available yet.</p>}
      {groups.length > 0 && (
        <div className="wishlist-workspace">
          <WishlistContents groups={groups} />
          <div className="wishlist-categories">
            {groups.map(([name, group], groupIndex) => (
              <WishlistCategory
                key={name}
                id={`wishlist-category-${groupIndex}`}
                category={name}
                description={group[0].category_description}
                onEdit={updateCategory}
                editDisabled={ordering || savingNewItem}
                controls={
                  <MoveControls
                    label={`category ${name || 'Uncategorized'}`}
                    onUp={groupIndex > 0 ? () => moveCategory(groupIndex, -1) : null}
                    onDown={groupIndex < groups.length - 1 ? () => moveCategory(groupIndex, 1) : null}
                    disabled={ordering || savingNewItem}
                  />
                }
              >
                {group.map((item, index) => (
                  <AdminItemEditor
                    key={item.id}
                    item={item}
                    categories={categories}
                    disabled={ordering}
                    onUpdate={updateItem}
                    onUpload={uploadImages}
                    onDelete={deleteItem}
                    onMoveUp={index > 0 ? () => moveItem(item, group[index - 1]) : null}
                    onMoveDown={index < group.length - 1 ? () => moveItem(item, group[index + 1]) : null}
                  />
                ))}
              </WishlistCategory>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function MoveControls({ label, onUp, onDown, disabled }) {
  return (
    <div className="admin-order-buttons">
      <button type="button" onClick={onUp} disabled={disabled || !onUp} aria-label={`Move ${label} up`}>↑</button>
      <button type="button" onClick={onDown} disabled={disabled || !onDown} aria-label={`Move ${label} down`}>↓</button>
    </div>
  );
}

function AdminItemEditor({ item, categories, disabled, onUpdate, onUpload, onDelete, onMoveUp, onMoveDown }) {
  const [editor, setEditor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const imageInput = useRef(null);
  const metadata = item.metadata ?? {};
  const reservable = metadata.reservations_enabled !== false;
  const images = Array.isArray(metadata.images) ? metadata.images : [];
  const visibleImages = images.filter(isSafeHttpUrl);
  const controlsDisabled = disabled || busy;

  function startEditing(field) {
    const value = field === 'category' ? { selected: item.category || '', newName: '' } : item[field] || '';
    setEditor({ field, value });
    setError('');
  }

  async function perform(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(false);
    }
  }

  function saveEdit(event) {
    event.preventDefault();
    const { field, value } = editor;
    const updatedValue = field === 'category' ? value.selected ?? value.newName : value;
    return perform(async () => {
      await onUpdate(item.id, { [field]: updatedValue });
      setEditor(null);
    });
  }

  function uploadSelection(event) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    if (images.length + files.length > 5) {
      setError(`You can add ${Math.max(0, 5 - images.length)} more photos to this item.`);
      return;
    }
    return perform(() => onUpload(item.id, files));
  }

  function removeImage(url) {
    return perform(() => onUpdate(item.id, {
      metadata: { ...metadata, images: images.filter((image) => image !== url) },
    }));
  }

  function editForm(field, label) {
    if (editor?.field !== field) return null;
    const id = `edit-${field}-${item.id}`;
    const setValue = (value) => setEditor({ field, value });
    return (
      <form className="inline-editor" onSubmit={saveEdit}>
        {field === 'category' ? (
          <CategoryField id={id} categories={categories} value={editor.value} onChange={setValue} />
        ) : (
          <>
            <label htmlFor={id}>{label}</label>
            {field === 'title' ? (
              <input id={id} autoFocus required maxLength={255} disabled={controlsDisabled} value={editor.value} onChange={(event) => setValue(event.target.value)} />
            ) : (
              <textarea id={id} autoFocus rows={5} disabled={controlsDisabled} value={editor.value} onChange={(event) => setValue(event.target.value)} />
            )}
          </>
        )}
        <div className="admin-actions">
          <button type="submit" disabled={controlsDisabled}>Save</button>
          <button type="button" disabled={busy} onClick={() => { setEditor(null); setError(''); }}>Cancel</button>
        </div>
      </form>
    );
  }

  return (
    <article id={`wishlist-item-${item.id}`} tabIndex={-1} className="item-card admin-item">
      <div className="item-card-header">
        <h3>
          <button type="button" className="inline-title" onClick={() => startEditing('title')} disabled={controlsDisabled}>
            {item.title}
          </button>
        </h3>
        <div className="admin-card-controls">
          <MoveControls label={item.title} onUp={onMoveUp} onDown={onMoveDown} disabled={controlsDisabled} />
          <button
            className="reservation-toggle"
            type="button"
            role="switch"
            aria-label={`Reservable: ${item.title}`}
            aria-checked={reservable}
            disabled={controlsDisabled}
            onClick={() => perform(() => onUpdate(item.id, {
              metadata: { ...metadata, reservations_enabled: !reservable },
            }))}
          >
            {reservable ? 'Reservable' : 'Not reservable'}
          </button>
        </div>
      </div>
      {editForm('title', 'Title')}
      {editor?.field === 'content_markdown' ? editForm('content_markdown', 'Description') : (
        <div className="admin-description">
          {item.content_markdown ? (
            <div
              className="markdown"
              tabIndex={controlsDisabled ? undefined : 0}
              aria-label={`Edit description for ${item.title}`}
              onClick={(event) => {
                if (!controlsDisabled && !event.target.closest('a')) startEditing('content_markdown');
              }}
              onKeyDown={(event) => {
                if (!controlsDisabled && event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
                  event.preventDefault();
                  startEditing('content_markdown');
                }
              }}
            >
              {renderSafeMarkdown(item.content_markdown)}
            </div>
          ) : (
            <button type="button" className="inline-action" onClick={() => startEditing('content_markdown')} disabled={controlsDisabled}>
              + Add description
            </button>
          )}
        </div>
      )}
      <div className="admin-photos">
        {visibleImages.length > 0 && <ItemGallery images={visibleImages} title={item.title} onRemove={removeImage} disabled={controlsDisabled} />}
        <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={uploadSelection} />
        <button
          className="add-photo"
          type="button"
          aria-label={`Add photos to ${item.title}`}
          onClick={() => imageInput.current.click()}
          disabled={controlsDisabled || images.length >= 5}
          title={images.length >= 5 ? 'Maximum of five photos' : undefined}
        >+</button>
      </div>
      {editForm('category', 'Category')}
      <div className="admin-actions admin-item-footer">
        <button type="button" className="inline-action" onClick={() => startEditing('category')} disabled={controlsDisabled}>Change category</button>
        <button type="button" className="inline-action" onClick={() => perform(() => onDelete(item.id))} disabled={controlsDisabled}>Delete</button>
      </div>
      {busy && <p role="status">Saving…</p>}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

function AdminLogin({ onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function handleSubmit(event) {
    event.preventDefault();
    try {
      await requestJson(`${API_BASE}/admin/session/`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      onLogin();
    } catch (loginError) {
      setError(loginError.message);
    }
  }

  return (
    <form className="item-card" onSubmit={handleSubmit}>
      <h1>Admin Login</h1>
      <label htmlFor="admin-password">Password</label>
      <input id="admin-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
      <button type="submit">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function App() {
  const [path, setPath] = useState(window.location.pathname);
  const [checkingSession, setCheckingSession] = useState(true);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);

  function navigate(nextPath, replace = false) {
    if (replace) {
      window.history.replaceState({}, '', nextPath);
    } else {
      window.history.pushState({}, '', nextPath);
    }
    setPath(nextPath);
  }

  useEffect(() => {
    function onPopState() {
      setPath(window.location.pathname);
    }

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    async function checkSession() {
      try {
        const payload = await requestJson(`${API_BASE}/admin/session/`);
        const isAuthenticated = payload?.is_authenticated === true;
        setIsAdminAuthenticated(isAuthenticated);
        if (isAuthenticated && window.location.pathname === '/') {
          navigate('/admin', true);
        }
      } finally {
        setCheckingSession(false);
      }
    }

    checkSession();
  }, []);

  async function handleLogout() {
    await requestJson(`${API_BASE}/admin/session/`, { method: 'DELETE' });
    setIsAdminAuthenticated(false);
    navigate('/', true);
  }

  if (checkingSession) {
    return <main className="container"><p>Loading...</p></main>;
  }

  if (path === '/admin') {
    return (
      <main className="container">
        {isAdminAuthenticated ? (
          <AdminPanel onLogout={handleLogout} />
        ) : (
          <AdminLogin onLogin={() => setIsAdminAuthenticated(true)} />
        )}
      </main>
    );
  }

  return (
    <main className="container">
      <WishlistTitle />
      <p className="wishlist-intro" lang="ru">
        Под всеми карточками можно оставлять комментарии. Так вы можете договариваться с другими, если хотите
        подарить общий подарок, ищете помощи или совета в выборе или если хотите обозначить, что именно вы
        собрались дарить. Некоторые карточки также можно резервировать.
      </p>
      <PublicWishlistView />
    </main>
  );
}
