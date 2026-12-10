import "./setup-env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { readMigrations, runMigrations, findSchemaDrift, type SqlExecutor } from "../src/db/migrate-core";

function executor(pg: PGlite): SqlExecutor {
  return {
    query: async (text, params = []) => (await pg.query(text, params)).rows as Record<string, unknown>[],
    transaction: async (statements) => {
      await pg.transaction(async (tx) => {
        for (const s of statements) await tx.query(s.text, s.params ?? []);
      });
    },
  };
}

const REAL = readMigrations(join(process.cwd(), "drizzle"));

/** Copia ./drizzle a una carpeta temporal y agrega una migración extra. */
function withExtraMigration(tag: string, sql: string): string {
  const dir = mkdtempSync(join(tmpdir(), "mig-"));
  cpSync(join(process.cwd(), "drizzle"), dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  journal.entries.push({ idx: journal.entries.length, version: "7", when: Date.now() + 1000, tag, breakpoints: true });
  writeFileSync(journalPath, JSON.stringify(journal));
  mkdirSync(join(dir, "meta"), { recursive: true });
  writeFileSync(join(dir, `${tag}.sql`), sql);
  return dir;
}

test("migraciones: la base completa es SQL válido y crea todo el esquema en una base vacía", async () => {
  const pg = new PGlite();
  const db = executor(pg);
  const r = await runMigrations(db, REAL);
  assert.deepEqual(r.applied, REAL.map((m) => m.tag));
  assert.equal(r.baselined, null);
  assert.deepEqual(await findSchemaDrift(db), []);
  // Idempotente: correrla de nuevo no hace nada.
  const again = await runMigrations(db, REAL);
  assert.deepEqual(again.applied, []);
});

test("migraciones: base existente sin historial (producción) se verifica y se marca, sin re-ejecutar", async () => {
  const pg = new PGlite();
  const db = executor(pg);
  // Simula producción: las tablas existen pero no hay registro de migraciones.
  for (const s of REAL[0].statements) await pg.query(s);
  await pg.query(`INSERT INTO players (name) VALUES ('Fran')`);
  const r = await runMigrations(db, REAL);
  assert.equal(r.baselined, "0000_baseline");
  assert.deepEqual(r.applied, REAL.slice(1).map((m) => m.tag), "aplica las posteriores a la base");
  assert.deepEqual(await findSchemaDrift(db), [], "queda igual al esquema actual");
  const players = await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM players`);
  assert.equal(players.rows[0].n, 1, "no toca los datos");
});

test("migraciones: si la base existente no coincide con el esquema, frena y dice qué falta", async () => {
  const pg = new PGlite();
  const db = executor(pg);
  for (const s of REAL[0].statements) await pg.query(s);
  await pg.query(`ALTER TABLE groups DROP COLUMN team_a_name`);
  await assert.rejects(runMigrations(db, REAL), /"groups"."team_a_name"/);
  const marked = await pg.query(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
  assert.equal((marked.rows[0] as { n: number }).n, 0, "no marca nada si hay diferencias");
});

test("migraciones: aplica una migración nueva después de la base", async () => {
  const pg = new PGlite();
  const db = executor(pg);
  await runMigrations(db, REAL);
  const dir = withExtraMigration("0001_test_col", `ALTER TABLE "players" ADD COLUMN "nickname" text;`);
  const r = await runMigrations(db, readMigrations(dir));
  assert.deepEqual(r.applied, ["0001_test_col"]);
  await pg.query(`SELECT nickname FROM players`);
});

test("migraciones: una migración que falla se revierte entera y no queda registrada", async () => {
  const pg = new PGlite();
  const db = executor(pg);
  await runMigrations(db, REAL);
  const dir = withExtraMigration(
    "0001_broken",
    `ALTER TABLE "players" ADD COLUMN "nickname" text;\n--> statement-breakpoint\nALTER TABLE "no_existe" ADD COLUMN "x" text;`
  );
  await assert.rejects(runMigrations(db, readMigrations(dir)));
  const cols = await pg.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'players' AND column_name = 'nickname'`
  );
  assert.equal(cols.rows.length, 0, "la primera sentencia también se revirtió");
  const n = await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
  assert.equal(n.rows[0].n, REAL.length, "solo las migraciones reales registradas");
});
