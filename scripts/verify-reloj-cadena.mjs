#!/usr/bin/env node
/**
 * Verificación E2E de la CADENA DE INTEGRIDAD del reloj checador (SOLO BD
 * `*_staging`): fixtures con el rol dueño → backfill (apply) → verificación
 * TS con el rol app → rotura detectada → poda con ancla → limpieza total.
 *
 *   node scripts/verify-reloj-cadena.mjs
 *
 * Requiere DATABASE_URL (rol app) y DATABASE_URL_ADMIN (dueño) de una BD
 * cuyo nombre termine en `_staging`. Contrato compartido entre el backfill
 * SQL (db/reloj-checador-blindado-schema.sql) y la re-derivación de
 * src/server/reloj-checador/cadena.ts: si algún formato diverge, esta
 * verificación falla ANTES de un despliegue.
 */
import { createHash } from "node:crypto"
import { execSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { register } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
register(path.join(root, "scripts/lib/ts-resolver.mjs"), pathToFileURL(path.join(root, "scripts/lib/")))

if (!process.env.DATABASE_URL_ADMIN || !process.env.DATABASE_URL) {
  const envPath = path.join(root, ".env")
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, "utf8").split("\n")) {
      if (line.startsWith("DATABASE_URL_ADMIN=")) {
        process.env.DATABASE_URL_ADMIN ??= line.slice("DATABASE_URL_ADMIN=".length).trim()
      }
      if (line.startsWith("DATABASE_URL=")) {
        process.env.DATABASE_URL ??= line.slice("DATABASE_URL=".length).trim()
      }
    }
  }
}
if (!/reseller_staging/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Este verificador SOLO corre contra una BD *_staging")
  process.exit(1)
}

const { verificarCadena } = await import(
  path.join(root, "src/server/reloj-checador/cadena.ts")
)
// Con TENANT_STRICT=on el pool de la app no fija GUC sin contexto: los
// llamados a verificarCadena corren bajo runWithTenant (wrapper sancionado
// para jobs sin request).
const { runWithTenant } = await import(
  path.join(root, "src/server/tenant/context.ts")
)

const owner = new Client({ connectionString: process.env.DATABASE_URL_ADMIN })
const app = new Client({ connectionString: process.env.DATABASE_URL })
await owner.connect()
await app.connect()

let fallos = 0
const assert = (cond, msg) => {
  if (!cond) {
    fallos++
    console.error("FAIL", msg)
  } else {
    console.log("ok -", msg)
  }
}

const t = await owner.query(
  "SELECT id::text AS id FROM tenants ORDER BY created_at LIMIT 1"
)
const tenantId = t.rows[0].id
await app.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId])
await owner.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId])

const u = await owner.query(
  "SELECT id::text AS id FROM users WHERE tenant_id = $1::uuid AND whatsapp_phone IS NOT NULL ORDER BY created_at LIMIT 1",
  [tenantId]
)
const userId = u.rows[0].id

await owner.query("DELETE FROM reloj_registros WHERE push_name = 'ZZCADENA'")
await owner.query("DELETE FROM reloj_puntos_acceso WHERE codigo = 'ZzC4d3'")
await owner.query("DELETE FROM reloj_cadena WHERE tenant_id = $1::uuid", [tenantId])

const punto = await owner.query(
  `INSERT INTO reloj_puntos_acceso (codigo, nombre, lat, lng, activo, created_by, updated_by, tenant_id)
   VALUES ('ZzC4d3','Cadena',19.123456789,-99.987654321,true,$1::uuid,$1::uuid,$2::uuid)
   RETURNING id::text AS id`,
  [userId, tenantId]
)
const puntoId = punto.rows[0].id
const casos = [
  { metodo: "qr", token: "CAd3n4aXyZ01", lat: 19.123456789, lng: -99.987654321, precision: 12, alt: null, dist: 42, radio: 150, nivel: "doble" },
  { metodo: "ubicacion", token: null, lat: 19.5, lng: -99.9, precision: null, alt: -12.345, dist: 3, radio: 150, nivel: "simple" },
  { metodo: "manual", token: null, lat: null, lng: null, precision: null, alt: null, dist: null, radio: null, nivel: null },
]
for (const [i, r] of casos.entries()) {
  await owner.query(
    `INSERT INTO reloj_registros (tenant_id, punto_acceso_id, metodo, token, qr_emitido_at, user_id, phone, push_name, username, lat, lng, precision_m, altitud_m, distancia_m, radio_aplicado_m, motivo_manual, registrado_por, nivel, registrado_at)
     VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6::uuid,'525500009977','ZZCADENA','zz@cadena.test',$7,$8,$9,$10,$11,$12,$13,$14::uuid,$15,$16::timestamptz)`,
    [tenantId, puntoId, r.metodo, r.token, r.metodo === "qr" ? "2026-01-01T17:30:00Z" : null, userId,
     r.lat, r.lng, r.precision, r.alt, r.dist, r.radio,
     r.metodo === "manual" ? "prueba de cadena" : null,
     r.metodo === "manual" ? userId : null,
     r.nivel, `2026-01-0${i + 1}T18:00:00.123Z`]
  )
}

// Backfill: el apply de LITE re-corre el DO de la cadena del blindado
// (idempotente; el canon NO cambia y las columnas `nivel`/`hash` siguen).
// REGLA del plan Lite: `db/apply-reloj-checador-blindado.mjs` NO sale de la
// cadena (crea nivel/hash/reloj_cadena); el backfill corre aquí a través de
// él para que una BD nueva quede encadenada igual.
execSync("node db/apply-reloj-checador-blindado.mjs", { cwd: root, env: process.env, stdio: "pipe" })
execSync("node db/apply-reloj-checador-lite.mjs", { cwd: root, env: process.env, stdio: "pipe" })

// Hash de control calculado EN ESTE SCRIPT (formato compartido) contra el
// hash GUARDADO por el backfill SQL: si divergen, el contrato está roto.
const fila1 = (
  await owner.query(
    `SELECT id::text AS id, user_id::text AS uid, phone, metodo, nivel,
            punto_acceso_id::text AS punto, token, lat, lng, precision_m,
            hash, hash_anterior,
            to_char(registrado_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS iso
       FROM reloj_registros WHERE push_name='ZZCADENA' AND metodo='qr' LIMIT 1`
  )
).rows[0]
const canonEsperado =
  `v1|${tenantId}|${fila1.id}|${fila1.uid}|${fila1.phone}|${fila1.metodo}|${fila1.nivel ?? ""}|${fila1.punto}|${fila1.token}|` +
  `${Math.floor(Number(fila1.lat) * 1e6 + 0.5)}|${Math.floor(Number(fila1.lng) * 1e6 + 0.5)}|12||42|${fila1.iso}||${fila1.hash_anterior ?? ""}`
const hashEsperado = createHash("sha256").update(canonEsperado, "utf8").digest("hex")
assert(fila1.hash === hashEsperado, "hash del backfill SQL == hash canónico del script")

const verificacion = await runWithTenant(tenantId, () => verificarCadena({ limite: 50_000 }))
assert(
  verificacion.ok === true && verificacion.total === 3,
  `cadena íntegra por TS (total=${verificacion.total}, error=${verificacion.primerError})`
)

// Rotura a propósito: alterar el contenido SIN recalcular el hash.
await owner.query("UPDATE reloj_registros SET precision_m = 99 WHERE push_name='ZZCADENA' AND metodo='qr'")
const rota = await runWithTenant(tenantId, () => verificarCadena({ limite: 50_000 }))
assert(
  rota.ok === false && /no coincide/.test(rota.primerError ?? ""),
  `rotura detectada: ${rota.primerError}`
)
await owner.query("UPDATE reloj_registros SET precision_m = 12 WHERE push_name='ZZCADENA' AND metodo='qr'")

// Poda con ancla: conservar solo el más reciente; la cadena sigue íntegra.
const podadas = await owner.query("SELECT podar_reloj_registros(1) AS n")
assert(Number(podadas.rows[0].n) >= 1, `poda borra el excedente (${podadas.rows[0].n})`)
const verif2 = await runWithTenant(tenantId, () => verificarCadena({ limite: 50_000 }))
assert(
  verif2.ok === true,
  `cadena íntegra tras la poda (total=${verif2.total}, podados=${verif2.ancla?.podados}, error=${verif2.primerError})`
)
assert(
  Number(verif2.ancla?.podados) >= Number(podadas.rows[0].n),
  "el ancla acumula los podados"
)

// Limpieza total + re-backfill para dejar el ancla coherente con el vacío.
await owner.query("DELETE FROM reloj_registros WHERE push_name='ZZCADENA'")
await owner.query("DELETE FROM reloj_puntos_acceso WHERE id = $1::uuid", [puntoId])
await owner.end()
execSync("node db/apply-reloj-checador-blindado.mjs", { cwd: root, env: process.env, stdio: "pipe" })
execSync("node db/apply-reloj-checador-lite.mjs", { cwd: root, env: process.env, stdio: "pipe" })
await app.end()

if (fallos > 0) {
  console.error(`${fallos} fallos`)
  process.exit(1)
}
console.log("Cadena de integridad verificada (staging, sin residuos).")
