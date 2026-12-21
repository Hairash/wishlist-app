export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  CLOUDINARY_URL?: string;
  RESERVE_RATE_LIMIT?: string;
  COMMENT_RATE_LIMIT?: string;
  /** Comma-separated extra origins allowed to send unsafe requests (local Vite dev server). */
  ALLOWED_ORIGINS?: string;
}

export interface Ctx {
  request: Request;
  env: Env;
  exec: ExecutionContext;
  params: Record<string, string>;
  url: URL;
  /** Set-Cookie headers to attach to the response. */
  cookies: string[];
}

export type ErrorDetails = Record<string, unknown> | unknown[];

/** Thrown from handlers; rendered as `{"error": {"status_code", "errors"}}` (same shape as the Django API). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly errors: ErrorDetails,
    public readonly headers: Record<string, string> = {},
  ) {
    super(typeof errors === 'object' && errors && 'detail' in errors ? String(errors.detail) : 'API error');
  }

  static detail(status: number, message: string, headers?: Record<string, string>): ApiError {
    return new ApiError(status, { detail: message }, headers);
  }
}

export const notFound = () => ApiError.detail(404, 'Not found.');

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204 });
}

export function errorResponse(error: ApiError): Response {
  const response = json({ error: { status_code: error.status, errors: error.errors } }, error.status);
  for (const [name, value] of Object.entries(error.headers)) {
    response.headers.set(name, value);
  }
  return response;
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw ApiError.detail(400, 'JSON parse error.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw ApiError.detail(400, 'Expected a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

export function parseId(value: string | undefined): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw notFound();
  }
  return id;
}

export function nowIso(): string {
  return new Date().toISOString();
}
