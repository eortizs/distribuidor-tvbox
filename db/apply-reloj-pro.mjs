#!/usr/bin/env node
// Aplica db/reloj-pro-schema.sql a la base del panel (tabla de dispositivos
// de la app Android «Reloj Checador Pro», plan
// 1797623144618-reloj-checador-pro-android.md). Uso:
//   node db/apply-reloj-pro.mjs
// Lee DATABASE_URL_ADMIN (o DATABASE_URL) de .env en la raíz del proyecto
// (mismo contrato que el resto de scripts de db/). AL FINAL de la cadena de
// despliegue: después de apply-reloj-checador-lite.mjs, antes de
// scripts/verify-tenant-rls.mjs. Idempotente.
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
  path.join(root, "db", "reloj-pro-schema.sql"),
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
  const dispositivo = await client
    .query("SELECT count(*)::int AS n FROM reloj_pro_devices")
    .catch(() => ({ rows: [{ n: null }] }));
  console.log(
    `reloj-pro-schema.sql aplicado. reloj_pro_devices: ${dispositivo.rows[0]?.n ?? 0} fila(s).`
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Error aplicando reloj-pro:", error.message);
  process.exit(1);
} finally {
  await client.end();
}
