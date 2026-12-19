#!/usr/bin/env node
// Aplica db/reloj-checador-entrada-salida-schema.sql a la base del panel
// (Lite → ENTRADA/SALIDA por WhatsApp + ubicación en vivo; sin QR). Uso:
//   node db/apply-reloj-checador-entrada-salida.mjs
// Lee DATABASE_URL_ADMIN (o DATABASE_URL) de .env en la raíz del proyecto
// (mismo contrato que el resto de scripts de db/). AL FINAL de la cadena de
// despliegue: después de apply-reloj-pro.mjs, antes de
// scripts/verify-tenant-rls.mjs. Idempotente.
//
// `apply-reloj-checador.mjs` (base) sigue creando `reloj_tokens` en cada
// corrida: esta migración corre AL FINAL y la elimina (mismo patrón que
// lite con las tablas del blindado). El historial de `reloj_registros` se
// conserva COMPLETO (incluidas las filas `qr` históricas con su token
// guardado — la columna no tiene FK).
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
  path.join(root, "db", "reloj-checador-entrada-salida-schema.sql"),
  "utf8"
);

const client = new Client({
  connectionString:
    process.env.DATABASE_URL_ADMIN || process.env.DATABASE_URL,
});

async function contar(sqlConteo) {
  try {
    const res = await client.query(sqlConteo);
    return res.rows[0]?.n ?? 0;
  } catch {
    return null;
  }
}

async function reporte() {
  const porMetodo = await client
    .query(
      "SELECT metodo, count(*)::int AS n FROM reloj_registros GROUP BY metodo ORDER BY metodo"
    )
    .catch(() => ({ rows: [] }));
  console.log(
    `Registros por metodo: ${porMetodo.rows
      .map((r) => `${r.metodo}=${r.n}`)
      .join(", ") || "sin registros"} (se conservan TODAS las filas).`
  );
  const tokens = await contar("SELECT count(*)::int AS n FROM reloj_tokens");
  console.log(`reloj_tokens: ${tokens === null ? "no existe" : tokens} fila(s) (se elimina).`);
  const sinCoords = await contar(
    "SELECT count(*)::int AS n FROM reloj_puntos_acceso WHERE activo AND (lat IS NULL OR lng IS NULL)"
  );
  console.log(
    `Puntos activos SIN coordenadas: ${sinCoords === null ? "?" : sinCoords} (se desactivan).`
  );
}

await client.connect();
try {
  await reporte();
  await client.query("BEGIN");
  // El propio SQL desactiva los puntos (fuente única); el conteo se lee
  // ANTES de aplicarlo: esos son los que quedaron inactivos.
  const pendientes = await client.query(
    "SELECT count(*)::int AS n FROM reloj_puntos_acceso WHERE activo AND (lat IS NULL OR lng IS NULL)"
  );
  await client.query(sql);
  await client.query("COMMIT");
  console.log(
    `reloj-checador-entrada-salida-schema.sql aplicado. Puntos desactivados sin coordenadas: ${pendientes.rows[0]?.n ?? 0}.`
  );
  const tipo = await client
    .query(
      `SELECT data_type FROM information_schema.columns
        WHERE table_name = 'reloj_registros' AND column_name = 'tipo'`
    )
    .catch(() => ({ rows: [] }));
  console.log(
    `reloj_registros.tipo: ${tipo.rows[0]?.data_type ?? "AUSENTE"}.`
  );
  const tablaTokens = await client.query(
    "SELECT to_regclass('public.reloj_tokens') AS reg"
  );
  console.log(
    `reloj_tokens tras la migración: ${tablaTokens.rows[0]?.reg ?? "eliminada"}.`
  );
  const encadenados = await client
    .query("SELECT count(*)::int AS n FROM reloj_registros WHERE hash IS NOT NULL")
    .catch(() => ({ rows: [{ n: 0 }] }));
  console.log(
    `Cadena de integridad conservada: registros con hash=${encadenados.rows[0]?.n ?? 0}.`
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Error aplicando reloj-checador-entrada-salida:", error.message);
  process.exit(1);
} finally {
  await client.end();
}
