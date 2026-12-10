/**
 * Motor de migraciones versionadas (independiente del driver, para poder testearlo).
 *
 * - Las migraciones son los .sql de ./drizzle generados con `npm run db:generate` y listados en
 *   drizzle/meta/_journal.json. Se registran en drizzle.__drizzle_migrations con el mismo formato
 *   que usa drizzle-kit (hash SHA-256 del archivo + timestamp del journal), así ambos son compatibles.
 * - Cada migración corre en una transacción: o se aplica entera o no se aplica.
 * - Base existente sin historial (la de producción antes de esto): NO se ejecuta la migración
 *   base. Primero se verifica que la base real tenga todas las tablas y columnas del esquema y,
 *   si coincide, la base se marca como aplicada. Si falta algo, se frena y se informa qué falta.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export interface SqlExecutor {
  query(text: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  /** Ejecuta las sentencias en una sola transacción. */
  transaction(statements: { text: string; params?: unknown[] }[]): Promise<void>;
}

export interface MigrationFile {
  tag: string;
  when: number;
  hash: string;
  statements: string[];
  /** Tablas/columnas que existen después de aplicar esta migración (de su snapshot de drizzle-kit). */
  schemaAfter?: Map<string, string[]>;
}

export interface MigrateResult {
  baselined: string | null;
  applied: string[];
  warnings: string[];
}

export function readMigrations(folder: string): MigrationFile[] {
  const journal = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  return journal.entries.map((e, idx) => {
    const content = readFileSync(join(folder, `${e.tag}.sql`), "utf8");
    return {
      tag: e.tag,
      when: e.when,
      schemaAfter: readSnapshotSchema(folder, idx),
      hash: createHash("sha256").update(content).digest("hex"),
      statements: content
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  });
}

function readSnapshotSchema(folder: string, idx: number): Map<string, string[]> | undefined {
  try {
    const snap = JSON.parse(
      readFileSync(join(folder, "meta", `${String(idx).padStart(4, "0")}_snapshot.json`), "utf8")
    ) as { tables: Record<string, { name: string; schema?: string; columns: Record<string, unknown> }> };
    const out = new Map<string, string[]>();
    for (const t of Object.values(snap.tables)) {
      if ((t.schema || "public") === "public") out.set(t.name, Object.keys(t.columns));
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Tablas y columnas que el código espera, sacadas de src/db/schema.ts. */
export function expectedSchema(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const value of Object.values(schema)) {
    if (value && typeof value === "object" && Symbol.for("drizzle:IsDrizzleTable") in value) {
      const cfg = getTableConfig(value as PgTable);
      out.set(cfg.name, cfg.columns.map((c) => c.name));
    }
  }
  return out;
}

/** Devuelve lo que falta en la base respecto del esquema (vacío = coincide). */
export async function findSchemaDrift(
  db: SqlExecutor,
  expected: Map<string, string[]> = expectedSchema()
): Promise<string[]> {
  const rows = await db.query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
  );
  const actual = new Map<string, Set<string>>();
  for (const r of rows) {
    const t = String(r.table_name);
    if (!actual.has(t)) actual.set(t, new Set());
    actual.get(t)!.add(String(r.column_name));
  }
  const missing: string[] = [];
  for (const [table, columns] of expected) {
    const have = actual.get(table);
    if (!have) {
      missing.push(`falta la tabla "${table}"`);
      continue;
    }
    for (const c of columns) if (!have.has(c)) missing.push(`falta la columna "${table}"."${c}"`);
  }
  return missing;
}

async function ensureMigrationsTable(db: SqlExecutor) {
  await db.query(`CREATE SCHEMA IF NOT EXISTS drizzle`);
  await db.query(
    `CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`
  );
}

export async function runMigrations(
  db: SqlExecutor,
  migrations: MigrationFile[],
  log: (msg: string) => void = () => {}
): Promise<MigrateResult> {
  const result: MigrateResult = { baselined: null, applied: [], warnings: [] };
  if (migrations.length === 0) return result;
  await ensureMigrationsTable(db);

  const appliedRows = await db.query(
    `SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC`
  );
  let lastApplied = appliedRows.length ? Number(appliedRows[0].created_at) : 0;

  if (appliedRows.length === 0) {
    const existing = await db.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'players'`
    );
    if (existing.length > 0) {
      // Base existente sin historial: verificar contra el esquema DE LA MIGRACIÓN BASE (no el
      // actual, que puede tener tablas de migraciones posteriores) y marcarla como aplicada.
      const drift = await findSchemaDrift(db, migrations[0].schemaAfter ?? expectedSchema());
      if (drift.length > 0) {
        throw new Error(
          `La base existente no coincide con el esquema; no se marca la migración base.\n- ${drift.join("\n- ")}\n` +
            `Agregá lo que falta (o corregí src/db/schema.ts) y volvé a correr la migración.`
        );
      }
      const base = migrations[0];
      await db.query(`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)`, [
        base.hash,
        base.when,
      ]);
      result.baselined = base.tag;
      lastApplied = base.when;
      log(`✔ Base existente verificada: ${base.tag} marcada como aplicada (sin ejecutarla).`);
    }
  } else {
    const known = new Set(appliedRows.map((r) => String(r.hash)));
    for (const m of migrations) {
      if (m.when <= lastApplied && !known.has(m.hash)) {
        result.warnings.push(`${m.tag} cambió después de aplicarse (el hash no coincide). No se re-ejecuta.`);
      }
    }
  }

  for (const m of migrations) {
    if (m.when <= lastApplied) continue;
    log(`→ Aplicando ${m.tag} (${m.statements.length} sentencias)…`);
    await db.transaction([
      ...m.statements.map((text) => ({ text })),
      {
        text: `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)`,
        params: [m.hash, m.when],
      },
    ]);
    result.applied.push(m.tag);
    log(`✔ ${m.tag} aplicada.`);
  }
  if (result.applied.length === 0 && !result.baselined) log("✔ La base ya estaba al día.");
  return result;
}
