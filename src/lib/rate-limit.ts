/**
 * Rate limiting para endpoints sensibles (login, registro, IA).
 *
 * En Cloudflare usa los bindings nativos de Rate Limiting declarados en wrangler.jsonc
 * (AUTH_RATE_LIMITER, AI_RATE_LIMITER). Si el binding no existe (dev local, tests),
 * cae a un limitador en memoria por isolate: menos preciso, pero nunca deja el endpoint abierto.
 */

type RateLimiterBinding = { limit(opts: { key: string }): Promise<{ success: boolean }> };

export type RateLimitBucket = "auth" | "ai";

const BINDING_NAMES: Record<RateLimitBucket, string> = {
  auth: "AUTH_RATE_LIMITER",
  ai: "AI_RATE_LIMITER",
};

// Mismos valores que en wrangler.jsonc, para el fallback en memoria.
const FALLBACK_LIMITS: Record<RateLimitBucket, { limit: number; periodMs: number }> = {
  auth: { limit: 10, periodMs: 60_000 },
  ai: { limit: 6, periodMs: 60_000 },
};

let workerBindings: Record<string, unknown> = {};

/** Lo llama worker.ts en cada request/cron con el `env` de Cloudflare. */
export function setRateLimitBindings(env: Record<string, unknown> | undefined) {
  if (env) workerBindings = env;
}

const memory = new Map<string, { count: number; resetAt: number }>();

function memoryLimit(bucket: RateLimitBucket, key: string, now = Date.now()): boolean {
  const { limit, periodMs } = FALLBACK_LIMITS[bucket];
  const k = `${bucket}:${key}`;
  const entry = memory.get(k);
  if (!entry || entry.resetAt <= now) {
    memory.set(k, { count: 1, resetAt: now + periodMs });
    if (memory.size > 5000) {
      for (const [mk, mv] of memory) if (mv.resetAt <= now) memory.delete(mk);
    }
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

/** Devuelve true si la request puede seguir, false si superó el límite. */
export async function checkRateLimit(bucket: RateLimitBucket, key: string): Promise<boolean> {
  const binding = workerBindings[BINDING_NAMES[bucket]] as RateLimiterBinding | undefined;
  if (binding && typeof binding.limit === "function") {
    try {
      const { success } = await binding.limit({ key: `${bucket}:${key}` });
      return success;
    } catch (err) {
      console.error("[rate-limit] binding error, usando memoria:", err);
    }
  }
  return memoryLimit(bucket, key);
}

/** IP del cliente detrás de Cloudflare. */
export function clientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export const __test = { memoryLimit, memory };
