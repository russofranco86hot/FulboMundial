// Aplica las migraciones pendientes de ./drizzle a la base de DATABASE_URL.
// Uso: npm run db:migrate          (lo corre el CI antes de cada deploy)
//      npm run db:migrate -- --check   (solo verifica el esquema, no cambia nada)
import { neon } from "@neondatabase/serverless";
import { findSchemaDrift, readMigrations, runMigrations, type SqlExecutor } from "../src/db/migrate-core";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("Falta DATABASE_URL.");
    process.exit(1);
  }
  const sql = neon(url);
  const db: SqlExecutor = {
    query: async (text, params = []) => (await sql(text, params)) as Record<string, unknown>[],
    transaction: async (statements) => {
      await sql.transaction(statements.map((s) => sql(s.text, s.params ?? [])));
    },
  };

  if (process.argv.includes("--check")) {
    const drift = await findSchemaDrift(db);
    if (drift.length) {
      console.error(`✖ La base no coincide con src/db/schema.ts:\n- ${drift.join("\n- ")}`);
      process.exit(1);
    }
    console.log("✔ La base coincide con el esquema.");
    return;
  }

  const result = await runMigrations(db, readMigrations("drizzle"), (m) => console.log(m));
  for (const w of result.warnings) console.warn(`⚠ ${w}`);
}

main().catch((err) => {
  console.error(`✖ Migración fallida: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
