#!/usr/bin/env node
// Aplica db/reloj-checador-blindado-schema.sql a la base del panel. Uso:
//   node db/apply-reloj-checador-blindado.mjs
// Lee DATABASE_URL_ADMIN (o DATABASE_URL) de .env en la raíz del proyecto
// (mismo contrato que el resto de scripts de db/). AL FINAL de la cadena de
// despliegue: después de apply-reloj-checador-modo.mjs, antes de
// scripts/verify-tenant-rls.mjs. El backfill de la cadena corre con el rol
// dueño dentro del mismo script (una pasada, idempotente: re-encadena).
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Client } from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env");

if (!process.env.DATABASE_URL_ADMIN && !process.env.DATABASE_URL) {
  const env = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const line = env
    .split("\n")
    .find((row) => row.startsWith("DATABASE_URL_ADMIN="));
  if (line) {
    process.env.DATABASE_URL_ADMIN ??= line
      .slice("DATABASE_URL_ADMIN=".length)
      .trim();
  }
}

if (!process.env.DATABASE_URL_ADMIN && !process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required (in .env or environment)");
  process.exit(1);
}

const sql = readFileSync(
  path.join(root, "db", "reloj-checador-blindado-schema.sql"),
  "utf8"
);

const client = new Client({
  connectionString:
    process.env.DATABASE_URL_ADMIN || process.env.DATABASE_URL,
});
await client.connect();
try {
  await client.query("BEGIN");
  await client.query(sql);
  await client.query("COMMIT");
  const encadenados = await client.query(
    "SELECT count(*)::int AS n FROM reloj_registros WHERE hash IS NOT NULL"
  );
  const anclas = await client.query(
    "SELECT count(*)::int AS n FROM reloj_cadena"
  );
  console.log(
    `reloj-checador-blindado-schema.sql aplicado. ` +
      `Registros encadenados: ${encadenados.rows[0]?.n ?? 0}; anclas: ${anclas.rows[0]?.n ?? 0}.`
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Error aplicando reloj-checador-blindado:", error.message);
  process.exit(1);
} finally {
  await client.end();
}
