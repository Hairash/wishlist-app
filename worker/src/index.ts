import * as admin from './admin';
import { ApiError, errorResponse, json, type Ctx, type Env } from './http';
import * as publicApi from './public';
import { ValidationError } from './validators';

export type { Env } from './http';

type Handler = (ctx: Ctx) => Promise<Response>;

interface Route {
  pattern: RegExp;
  methods: Partial<Record<string, Handler>>;
}

function route(path: string, methods: Route['methods']): Route {
  // "/wishlist-items/:itemId/reserve" -> /^\/api\/wishlist-items\/(?<itemId>[^/]+)\/reserve\/?$/
  const source = path.replace(/\//g, '\\/').replace(/:(\w+)/g, '(?<$1>[^/]+)');
  return { pattern: new RegExp(`^\\/api${source}\\/?$`), methods };
}

const routes: Route[] = [
  route('/health', { GET: async () => json({ status: 'ok' }) }),
  route('/wishlist-items', { GET: publicApi.listItems }),
  route('/wishlist-items/:itemId/reserve', { POST: publicApi.reserveItem, DELETE: publicApi.undoReservation }),
  route('/wishlist-items/:itemId/comments', { GET: publicApi.listComments, POST: publicApi.createComment }),
  route('/wishlist-items/:itemId/comments/:commentId', { DELETE: publicApi.undoComment }),
  route('/admin/session', { GET: admin.getSession, POST: admin.login, DELETE: admin.logout }),
  route('/admin/wishlist-items', { GET: admin.listItems, POST: admin.createItem }),
  route('/admin/wishlist-categories', { PATCH: admin.updateCategory }),
  route('/admin/wishlist-items/order', { PUT: admin.reorderItems }),
  route('/admin/wishlist-items/:itemId', { PATCH: admin.updateItem, DELETE: admin.deleteItem }),
  route('/admin/wishlist-items/:itemId/images', { POST: admin.uploadImages }),
];

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cookies are SameSite=Lax, which already stops cross-site POSTs from being authenticated.
 * As defence in depth, reject unsafe requests whose Origin is neither this site nor an
 * explicitly allowed dev origin.
 */
function assertTrustedOrigin(request: Request, url: URL, env: Env): void {
  const origin = request.headers.get('Origin');
  if (SAFE_METHODS.has(request.method) || !origin || origin === url.origin) {
    return;
  }
  const allowed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (!allowed.includes(origin)) {
    throw ApiError.detail(403, 'Cross-origin request rejected.');
  }
}

async function handleApi(request: Request, env: Env, exec: ExecutionContext, url: URL): Promise<Response> {
  const ctx: Ctx = { request, env, exec, url, params: {}, cookies: [] };
  try {
    const match = routes.find((candidate) => candidate.pattern.test(url.pathname));
    if (!match) {
      throw ApiError.detail(404, 'Not found.');
    }
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const handler = match.methods[method];
    if (!handler) {
      throw new ApiError(405, { detail: `Method "${request.method}" not allowed.` }, {
        Allow: Object.keys(match.methods).join(', '),
      });
    }
    assertTrustedOrigin(request, url, env);
    ctx.params = url.pathname.match(match.pattern)?.groups ?? {};

    const response = await handler(ctx);
    for (const cookie of ctx.cookies) {
      response.headers.append('Set-Cookie', cookie);
    }
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    if (error instanceof ValidationError) {
      return errorResponse(new ApiError(400, error.errors));
    }
    if (error instanceof ApiError) {
      return errorResponse(error);
    }
    console.error('Unhandled API error', error);
    return errorResponse(ApiError.detail(500, 'Internal server error.'));
  }
}

export default {
  async fetch(request, env, exec): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, exec, url);
    }
    // Only reached if assets don't match and run_worker_first doesn't apply (e.g. in tests).
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
