#!/usr/bin/env node
// Aplica db/reloj-checador-lite-schema.sql a la base del panel (retiro del
// doble factor y del tercer factor blindado/kiosco → versión Lite). Uso:
//   node db/apply-reloj-checador-lite.mjs
// Lee DATABASE_URL_ADMIN (o DATABASE_URL) de .env en la raíz del proyecto
// (mismo contrato que el resto de scripts de db/). AL FINAL de la cadena de
// despliegue: después de apply-reloj-checador-blindado.mjs (que crea nivel/
// hash/reloj_cadena — NO sale de la cadena), antes de
// scripts/verify-tenant-rls.mjs. Idempotente.
//
// Tras el COMMIT limpia `storage/reloj-selfies/` SOLO si la cola de salida
// (wa_outbox) ya no tiene filas pendientes de kind reloj_confirmacion que
// referencien esos archivos; si las hay, se dejan drenar (el dispatcher
// degrada a texto cuando el archivo falta) y la limpieza queda para una
// corrida posterior.
import { existsSync, readFileSync, rmSync, readdirSync } from "node:fs";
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
  path.join(root, "db", "reloj-checador-lite-schema.sql"),
  "utf8"
);

const client = new Client({
  connectionString:
    process.env.DATABASE_URL_ADMIN || process.env.DATABASE_URL,
});

async function contar(tabla) {
  try {
    const res = await client.query(`SELECT count(*)::int AS n FROM ${tabla}`);
    return res.rows[0]?.n ?? 0;
  } catch {
    return null;
  }
}

async function reporte() {
  const porModo = await client.query(
    "SELECT modo_validacion, count(*)::int AS n FROM reloj_puntos_acceso GROUP BY modo_validacion ORDER BY modo_validacion"
  ).catch(() => ({ rows: [] }));
  console.log(
    `Puntos por modo (antes): ${porModo.rows
      .map((r) => `${r.modo_validacion}=${r.n}`)
      .join(", ") || "sin puntos"}.`
  );
  const porMetodo = await client.query(
    "SELECT metodo, count(*)::int AS n FROM reloj_registros GROUP BY metodo ORDER BY metodo"
  ).catch(() => ({ rows: [] }));
  console.log(
    `Registros por metodo: ${porMetodo.rows
      .map((r) => `${r.metodo}=${r.n}`)
      .join(", ") || "sin registros"} (se conservan TODAS las filas).`
  );
  const porNivel = await client.query(
    "SELECT COALESCE(nivel,'(sin nivel)') AS nivel, count(*)::int AS n FROM reloj_registros GROUP BY nivel ORDER BY nivel"
  ).catch(() => ({ rows: [] }));
  console.log(
    `Registros por nivel: ${porNivel.rows
      .map((r) => `${r.nivel}=${r.n}`)
      .join(", ") || "sin registros"}.`
  );
  for (const tabla of [
    "reloj_trabajadores",
    "reloj_enlaces",
    "reloj_intentos",
    "reloj_kioscos",
    "reloj_selfies",
  ]) {
    const n = await contar(tabla);
    console.log(`${tabla}: ${n === null ? "no existe" : n} fila(s).`);
  }
  const outbox = await client
    .query(
      "SELECT status, count(*)::int AS n FROM wa_outbox WHERE kind='reloj_confirmacion' GROUP BY status"
    )
    .catch(() => ({ rows: [] }));
  console.log(
    `wa_outbox kind reloj_confirmacion: ${
      outbox.rows.map((r) => `${r.status}=${r.n}`).join(", ") || "sin filas"
    } (no se borran).`
  );
  const campana = await client
    .query("SELECT count(*)::int AS n FROM notifications WHERE kind='reloj_alerta'")
    .catch(() => ({ rows: [{ n: 0 }] }));
  console.log(
    `notifications kind reloj_alerta: ${campana.rows[0]?.n ?? 0} (se conservan).`
  );
}

await client.connect();
try {
  await reporte();
  await client.query("BEGIN");
  // El propio SQL migra los puntos a 'simple' (fuente única); el conteo se
  // lee ANTES de aplicarlo: los que no estaban en simple son los migrados.
  const pendientes = await client.query(
    "SELECT count(*)::int AS n FROM reloj_puntos_acceso WHERE modo_validacion <> 'simple'"
  );
  await client.query(sql);
  await client.query("COMMIT");
  console.log(
    `reloj-checador-lite-schema.sql aplicado. Puntos migrados a simple: ${pendientes.rows[0]?.n ?? 0}.`
  );
  const resto = await client.query(
    "SELECT modo_validacion, count(*)::int AS n FROM reloj_puntos_acceso GROUP BY modo_validacion"
  );
  console.log(
    `Puntos por modo (después): ${resto.rows
      .map((r) => `${r.modo_validacion}=${r.n}`)
      .join(", ") || "sin puntos"}.`
  );
  const anclas = await contar("reloj_cadena");
  const encadenados = await client
    .query("SELECT count(*)::int AS n FROM reloj_registros WHERE hash IS NOT NULL")
    .catch(() => ({ rows: [{ n: 0 }] }));
  console.log(
    `Cadena de integridad conservada: anclas=${anclas}, registros con hash=${encadenados.rows[0]?.n ?? 0}.`
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Error aplicando reloj-checador-lite:", error.message);
  process.exit(1);
} finally {
  await client.end();
}

// -------------------------------------------------- limpieza de disco ------
// Solo si la cola ya drenó: ninguna fila pendiente de reloj_confirmacion
// puede seguir referenciando los binarios (el dispatcher degrada a texto si
// el archivo falta, pero mejor no cortar las que están por salir).
try {
  const cliente2 = new Client({
    connectionString:
      process.env.DATABASE_URL_ADMIN || process.env.DATABASE_URL,
  });
  await cliente2.connect();
  const pendientes = await cliente2
    .query(
      "SELECT count(*)::int AS n FROM wa_outbox WHERE kind='reloj_confirmacion' AND status IN ('pending','sending')"
    )
    .catch(() => ({ rows: [{ n: 1 }] }));
  await cliente2.end();
  const colaPendiente = Number(pendientes.rows[0]?.n ?? 0) > 0;
  const dirSelfies = path.join(root, "storage", "reloj-selfies");
  if (!existsSync(dirSelfies)) {
    console.log("storage/reloj-selfies: no existe, nada que limpiar.");
  } else if (colaPendiente) {
    console.log(
      "storage/reloj-selfies: la cola de salida aún tiene reloj_confirmacion pendientes; se deja drenar y se limpia en una corrida posterior."
    );
  } else {
    let archivos = 0;
    for (const _entrada of readdirSync(dirSelfies, { recursive: true })) {
      archivos += 1;
    }
    rmSync(dirSelfies, { recursive: true, force: true });
    console.log(
      `storage/reloj-selfies eliminado del disco (~${archivos} archivo(s)).`
    );
  }
} catch (error) {
  console.error(`Limpieza de storage/reloj-selfies omitida: ${error.message}`);
}
