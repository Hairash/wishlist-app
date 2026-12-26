import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { App } from './App';

function createJsonResponse(payload, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => payload,
  };
}

describe('App', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('renders items and markdown content from API', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: false }))
      .mockResolvedValueOnce(
        createJsonResponse([
          {
            id: 1,
            title: 'Coffee Grinder',
            category: 'Kitchen',
            content_markdown: '**Great** for espresso',
            metadata: {},
            reservation: null,
            comments_enabled: true,
            comments_count: 0,
          },
        ]),
      )
      .mockResolvedValueOnce(createJsonResponse([]));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Coffee Grinder' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kitchen' })).toBeInTheDocument();
    expect(screen.getByText('Great')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reserve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add comment' })).toBeInTheDocument();
    expect(screen.queryByText('No comments yet.')).not.toBeInTheDocument();
  });

  test('supports reserve flow and updates reservation label', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: false }))
      .mockResolvedValueOnce(
        createJsonResponse([
          {
            id: 2,
            title: 'Headphones',
            content_markdown: 'Noise cancelling',
            metadata: {},
            reservation: null,
            comments_enabled: true,
            comments_count: 0,
          },
        ]),
      )
      .mockResolvedValueOnce(createJsonResponse([]))
      .mockResolvedValueOnce(
        createJsonResponse({
          id: 2,
          title: 'Headphones',
          content_markdown: 'Noise cancelling',
          metadata: {},
          reservation: { id: 22, reserved_by_name: 'Alex', can_undo: true },
          description_changed_after_reservation: true,
          comments_enabled: true,
          comments_count: 0,
        }, true, 201),
      );

    render(<App />);

    await screen.findByRole('heading', { name: 'Headphones' });
    await screen.findByRole('button', { name: 'Reserve' });
    fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
    fireEvent.change(screen.getByLabelText('Your name (optional)'), { target: { value: 'Alex' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reserve' }));

    await screen.findByText('Reserved: Alex');
    expect(screen.getByText('Description changed after reservation')).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/wishlist-items/2/reserve/',
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
    expect(screen.getByRole('button', { name: 'Undo reserve' })).toBeInTheDocument();
  });

  test('shows comments on card and opens add comment dialog', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: false }))
      .mockResolvedValueOnce(
        createJsonResponse([
          {
            id: 3,
            title: 'Laptop Stand',
            content_markdown: 'Aluminum stand',
            metadata: {},
            reservation: null,
            comments_enabled: true,
            comments_count: 2,
          },
        ]),
      )
      .mockResolvedValueOnce(
        createJsonResponse([
          { id: 11, author_name: 'Sam', text: 'Looks great!', can_undo: false },
          { id: 12, author_name: '', text: 'Interested', can_undo: false },
        ]),
      );

    render(<App />);

    await screen.findByRole('heading', { name: 'Laptop Stand' });
    expect(screen.queryByText('2 comments')).not.toBeInTheDocument();
    expect(screen.getByText(/Sam:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));

    expect(await screen.findByText('Add comment: Laptop Stand')).toBeInTheDocument();
  });

  test('supports undoing reservation and comment made by same user', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: false }))
      .mockResolvedValueOnce(
        createJsonResponse([
          {
            id: 5,
            title: 'Desk',
            content_markdown: 'Standing desk',
            metadata: {},
            reservation: { id: 50, reserved_by_name: 'Jamie', can_undo: true },
            comments_enabled: true,
            comments_count: 1,
          },
        ]),
      )
      .mockResolvedValueOnce(
        createJsonResponse([{ id: 501, author_name: 'Jamie', text: 'I can get this', can_undo: true }]),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          id: 5,
          title: 'Desk',
          content_markdown: 'Standing desk',
          metadata: {},
          reservation: null,
          comments_enabled: true,
          comments_count: 1,
        }),
      )
      .mockResolvedValueOnce(createJsonResponse(null, true, 204));

    render(<App />);

    await screen.findByRole('heading', { name: 'Desk' });
    fireEvent.click(screen.getByRole('button', { name: 'Undo reserve' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reserve' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove comment' }));
    await waitFor(() => {
      expect(screen.queryByText(/Jamie:/)).not.toBeInTheDocument();
    });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/wishlist-items/5/comments/501/',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  test('supports admin login and protected admin route', async () => {
    window.history.replaceState({}, '', '/admin');
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: false }))
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([]));

    render(<App />);

    await screen.findByRole('heading', { name: 'Admin Login' });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'super-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Admin Wishlist Manager' })).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/admin/session/',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      '/api/admin/wishlist-items/',
      expect.objectContaining({
        credentials: 'include',
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    );
  });

  test('redirects authenticated admin from public route to /admin', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([]));

    render(<App />);

    await screen.findByRole('heading', { name: 'Admin Wishlist Manager' });
    await waitFor(() => {
      expect(window.location.pathname).toBe('/admin');
    });
  });

  test('uploads a photo from the card and shows the saved photo immediately', async () => {
    window.history.replaceState({}, '', '/admin');
    const item = { id: 1, title: 'Camera', content_markdown: 'Mirrorless', metadata: {} };
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([item]))
      .mockResolvedValueOnce(createJsonResponse({
        ...item,
        metadata: { images: ['https://example.com/image-1.jpg'] },
      }));

    render(<App />);

    const addPhoto = await screen.findByRole('button', { name: 'Add photos to Camera' });
    const input = document.querySelector('input[type="file"]');
    const openFilePicker = vi.spyOn(input, 'click');
    fireEvent.click(addPhoto);
    expect(openFilePicker).toHaveBeenCalledOnce();
    const file = new File(['image-bytes'], 'camera.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByRole('img', { name: 'Preview for Camera' })).toHaveAttribute('src', 'https://example.com/image-1.jpg');
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      '/api/admin/wishlist-items/1/images/',
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) }),
    );
  });

  test('edits a description inline and keeps visitor activity hidden', async () => {
    window.history.replaceState({}, '', '/admin');
    const item = {
      id: 1, title: 'Camera', content_markdown: '**Mirrorless**', metadata: {},
      reservation: { reserved_by_name: 'Guest' }, description_changed_after_reservation: true,
    };
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([item]))
      .mockResolvedValueOnce(createJsonResponse({ ...item, content_markdown: '**Compact**' }));

    render(<App />);
    fireEvent.click(await screen.findByText('Mirrorless'));
    const editor = screen.getByLabelText('Description');
    fireEvent.change(editor, { target: { value: '**Compact**' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Compact')).toHaveProperty('tagName', 'STRONG');
    expect(screen.queryByLabelText('Description')).not.toBeInTheDocument();
    expect(screen.queryByText(/Reserved:|Description changed after reservation/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add comment' })).not.toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenLastCalledWith('/api/admin/wishlist-items/1/', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ content_markdown: '**Compact**' }),
    }));
  });

  test('reorders items in the admin panel and saves the new order', async () => {
    window.history.replaceState({}, '', '/admin');
    const item = (id, title) => ({ id, title, content_markdown: '', metadata: {}, comments_enabled: true });
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([item(1, 'First'), item(2, 'Second')]))
      .mockResolvedValueOnce(createJsonResponse([item(2, 'Second'), item(1, 'First')]));

    render(<App />);

    const moveDown = await screen.findByRole('button', { name: 'Move First down' });
    expect(screen.getByRole('button', { name: 'Move First up' })).toBeDisabled();
    fireEvent.click(moveDown);

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenLastCalledWith(
        '/api/admin/wishlist-items/order/',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ ids: [2, 1] }) }),
      );
    });
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(headings).toEqual(['Second', 'First']);
  });

  test('moves an entire category while preserving the order of its items', async () => {
    window.history.replaceState({}, '', '/admin');
    const item = (id, title, category) => ({ id, title, category, content_markdown: '', metadata: {} });
    const books = [item(1, 'First book', 'Books'), item(3, 'Second book', 'Books')];
    const camera = item(2, 'Camera', 'Photography');
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([books[0], camera, books[1]]))
      .mockResolvedValueOnce(createJsonResponse([camera, ...books]));

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move category Books down' }));

    await waitFor(() => {
      expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
        .toEqual(['Camera', 'First book', 'Second book']);
    });
    expect(globalThis.fetch).toHaveBeenLastCalledWith('/api/admin/wishlist-items/order/', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ categories: ['Photography', 'Books'] }),
    }));
  });


  test('keeps categories in place when an item is added to a later category', async () => {
    window.history.replaceState({}, '', '/admin');
    const item = (id, title, category, category_position) => ({
      id, title, category, category_position, content_markdown: '', metadata: {},
    });
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([item(1, 'Book', 'Books', 1), item(2, 'Camera', 'Photography', 2)]))
      .mockResolvedValueOnce(createJsonResponse({ ...item(3, 'New lens', 'Photography', 2), position: 99 }));

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add item' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New lens' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'category:Photography' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item', exact: true }));

    await screen.findByRole('heading', { name: 'New lens' });
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent))
      .toEqual(['Admin Wishlist Manager', 'Books', 'Photography']);
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['Book', 'Camera', 'New lens']);
  });


  test('toggles whether visitors can reserve a card while preserving its photos', async () => {
    window.history.replaceState({}, '', '/admin');
    const item = { id: 1, title: 'Camera', content_markdown: '', metadata: { images: ['https://example.com/camera.jpg'] } };
    const disabled = { ...item, metadata: { ...item.metadata, reservations_enabled: false } };
    const enabled = { ...item, metadata: { ...item.metadata, reservations_enabled: true } };
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: true }))
      .mockResolvedValueOnce(createJsonResponse([item]))
      .mockResolvedValueOnce(createJsonResponse(disabled))
      .mockResolvedValueOnce(createJsonResponse(enabled));

    render(<App />);
    const badge = await screen.findByRole('switch', { name: 'Reservable: Camera' });
    expect(badge).toBeChecked();
    fireEvent.click(badge);
    await waitFor(() => expect(badge).toHaveTextContent('Not reservable'));
    expect(badge).not.toBeChecked();
    expect(globalThis.fetch).toHaveBeenLastCalledWith('/api/admin/wishlist-items/1/', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ metadata: disabled.metadata }),
    }));

    fireEvent.click(badge);
    await waitFor(() => expect(badge).toBeChecked());
    expect(screen.getByRole('img', { name: 'Preview for Camera' })).toBeInTheDocument();
  });


  test('shows a collapsed public contents menu and highlights the card at the reading line', async () => {
    const item = (id, title) => ({ id, title, category: 'Gifts', metadata: {}, content_markdown: '' });
    globalThis.fetch
      .mockResolvedValueOnce(createJsonResponse({ is_authenticated: false }))
      .mockResolvedValueOnce(createJsonResponse([item(1, 'Book'), item(2, 'Camera')]))
      .mockResolvedValue(createJsonResponse([]));

    render(<App />);
    const toggle = await screen.findByRole('button', { name: 'Contents' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('navigation', { name: 'Wishlist contents' })).not.toBeInTheDocument();

    const [book, camera] = screen.getAllByRole('article');
    let cameraTop = 500;
    vi.spyOn(book, 'getBoundingClientRect').mockReturnValue({ top: 50, bottom: 450 });
    vi.spyOn(camera, 'getBoundingClientRect').mockImplementation(() => ({ top: cameraTop, bottom: cameraTop + 400 }));
    fireEvent.click(toggle);
    expect(screen.getByRole('link', { name: 'Gifts' })).toHaveAttribute('href', '#wishlist-category-0');
    expect(screen.getByRole('link', { name: 'Book' })).toHaveAttribute('aria-current', 'location');

    cameraTop = 80;
    fireEvent.scroll(window);
    await waitFor(() => expect(screen.getByRole('link', { name: 'Camera' })).toHaveAttribute('aria-current', 'location'));
    expect(screen.getByRole('link', { name: 'Book' })).not.toHaveAttribute('aria-current');
  });

});
