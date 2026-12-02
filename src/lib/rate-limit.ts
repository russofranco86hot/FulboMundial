/**
 * Rate limiting para endpoints sensibles (login, registro, IA).
 *
 * Orden de preferencia:
 *  1. Postgres (tabla rate_limits): contador atómico de ventana fija, exacto entre todos los
 *     servidores. Es el principal: el binding nativo de Cloudflare cuenta por máquina y en
 *     producción no cortaba ni con 60 intentos seguidos.
 *  2. Binding nativo de Cloudflare (AUTH_RATE_LIMITER / AI_RATE_LIMITER) si la DB falla.
 *  3. Memoria del isolate (dev, tests o todo lo anterior caído).
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";

type RateLimiterBinding = { limit(opts: { key: string }): Promise<{ success: boolean }> };

export type RateLimitBucket = "auth" | "ai";

const BINDING_NAMES: Record<RateLimitBucket, string> = {
  auth: "AUTH_RATE_LIMITER",
  ai: "AI_RATE_LIMITER",
};

// Límites por ventana (los usa la DB y la memoria; el binding tiene los suyos en wrangler.jsonc).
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

let tableReady: Promise<void> | null = null;

function dbConfigured(): boolean {
  const url = process.env.DATABASE_URL;
  return !!url && !url.includes("invalid:invalid");
}

async function ensureTable() {
  if (!tableReady) {
    tableReady = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS rate_limits (
          key TEXT PRIMARY KEY,
          window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          count INTEGER NOT NULL DEFAULT 0
        )`
      )
      .then(() => undefined)
      .catch((err) => {
        tableReady = null;
        throw err;
      });
  }
  return tableReady;
}

/** Incrementa el contador de la ventana actual y devuelve el total. Una sola query atómica. */
async function dbHit(bucket: RateLimitBucket, key: string): Promise<number> {
  await ensureTable();
  const periodSec = Math.round(FALLBACK_LIMITS[bucket].periodMs / 1000);
  const k = `${bucket}:${key}`.slice(0, 300);
  const res = await db.execute(sql`
    INSERT INTO rate_limits (key, window_start, count) VALUES (${k}, NOW(), 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.window_start < NOW() - make_interval(secs => ${periodSec})
                   THEN 1 ELSE rate_limits.count + 1 END,
      window_start = CASE WHEN rate_limits.window_start < NOW() - make_interval(secs => ${periodSec})
                   THEN NOW() ELSE rate_limits.window_start END
    RETURNING count
  `);
  // Limpieza ocasional de ventanas viejas (≈1% de las requests).
  if (Math.random() < 0.01) {
    db.execute(sql`DELETE FROM rate_limits WHERE window_start < NOW() - INTERVAL '1 hour'`).catch(
      () => {}
    );
  }
  return Number((res.rows[0] as { count?: number } | undefined)?.count ?? 0);
}

/** Devuelve true si la request puede seguir, false si superó el límite. */
export async function checkRateLimit(bucket: RateLimitBucket, key: string): Promise<boolean> {
  if (dbConfigured()) {
    try {
      return (await dbHit(bucket, key)) <= FALLBACK_LIMITS[bucket].limit;
    } catch (err) {
      console.error("[rate-limit] DB no disponible, usando binding/memoria:", err);
    }
  }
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
