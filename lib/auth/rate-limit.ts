// Simple fixed-window rate limit, in memory (MASTER_GUIDE §5: "in-memory is fine").
// Each server instance counts separately, so this slows abuse rather than stopping it.

type Window = { startedAt: number; count: number };

export function createRateLimiter(limit: number, windowMs: number) {
  const windows = new Map<string, Window>();

  return function isAllowed(key: string, now = Date.now()): boolean {
    const current = windows.get(key);
    if (!current || now - current.startedAt >= windowMs) {
      windows.set(key, { startedAt: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= limit;
  };
}

// The client IP as seen by Vercel (first x-forwarded-for entry).
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
}
