import { ApiError, type Ctx } from './http';

const PERIODS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

/** Parses DRF-style rates such as "10/hour", "5/min", "100/day". */
export function parseRate(rate: string | undefined, fallback: string): { limit: number; seconds: number } {
  for (const candidate of [rate, fallback]) {
    const match = candidate?.trim().match(/^(\d+)\/([smhd])/i);
    if (match) {
      return { limit: Number(match[1]), seconds: PERIODS[match[2].toLowerCase()] };
    }
  }
  throw new Error(`Invalid rate: ${rate}`);
}

/**
 * Fixed-window per-IP limiter stored in D1. One atomic upsert per call; old rows are pruned
 * opportunistically so the table stays small without a cron trigger.
 */
export async function enforceRateLimit(ctx: Ctx, scope: string, rate: string | undefined, fallback: string): Promise<void> {
  const { limit, seconds } = parseRate(rate, fallback);
  const ip = ctx.request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % seconds);

  const row = await ctx.env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
  )
    .bind(`${scope}:${ip}`, windowStart)
    .first<{ count: number }>();

  if (Math.random() < 0.02) {
    ctx.exec.waitUntil(
      ctx.env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 2 * 86400).run(),
    );
  }

  if ((row?.count ?? 0) > limit) {
    const wait = windowStart + seconds - now;
    throw ApiError.detail(429, `Request was throttled. Expected available in ${wait} seconds.`, {
      'Retry-After': String(wait),
    });
  }
}
