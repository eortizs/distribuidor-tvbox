/**
 * Smoke E2E de la BAJA por WhatsApp (opt-out con CANCELAR) contra producción
 * (bajo demanda). Crea una sesión temporal del propietario del tenant legado
 * y verifica por las RUTAS HTTP reales:
 *   1. Sin sesión la API responde 401 y la página redirige (307).
 *   2. Con sesión el listado responde 200 y la página trae la sección.
 *   3. La reactivación rechaza número inválido (422) y baja inexistente (404).
 *   4. Con una baja fixture, el DISPATCHER descarta un envío encolado a ese
 *      teléfono (fila eliminada + huella `suprimido` en la bitácora) — sin
 *      tocar WhatsApp, porque el número no existe.
 *   5. La reactivación apaga la baja (200) y el listado deja de mostrarla.
 * BORRA la sesión y todos los fixtures; no deja nada en la base.
 *
 *   node scripts/smoke-whatsapp-opt-out.mjs
 */
import { createHash, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const env = readFileSync(path.join(root, ".env"), "utf8")
for (const key of ["DATABASE_URL_ADMIN", "LEGACY_TENANT_ID"]) {
  const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
  if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
}
const adminUrl = process.env.DATABASE_URL_ADMIN
if (!adminUrl) {
  console.error("DATABASE_URL_ADMIN es requerido (fixtures y sesión temporal)")
  process.exit(1)
}
const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
const BASE = process.env.SMOKE_BASE_URL || "https://distribuidor-tvbox.people-ia.com"
/** Teléfono de prueba: forma canónica de un número que no existe en WhatsApp. */
const PHONE = "525500009987"

const failures = []
function ok(nombre, condicion, detalle = "") {
  if (condicion) console.log(`  ✓ ${nombre}`)
  else {
    failures.push(nombre)
    console.error(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`)
  }
}

const owner = new Client({ connectionString: adminUrl })
await owner.connect()

const token = randomBytes(32).toString("base64url")
const tokenHash = createHash("sha256").update(token).digest("hex")
const sessionId = crypto.randomUUID()
let sessionCreada = false

try {
  const usuario = await owner.query(
    `SELECT id::text FROM users
       WHERE tenant_id = $1::uuid AND role = 'propietario'
       ORDER BY created_at ASC LIMIT 1`,
    [LEGACY]
  )
  const userId = usuario.rows[0]?.id
  if (!userId) throw new Error("No hay propietario en el tenant legado")

  await owner.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, tenant_id)
      VALUES ($1::uuid, $2::uuid, $3, now() + interval '20 minutes', $4::uuid)`,
    [sessionId, userId, tokenHash, LEGACY]
  )
  sessionCreada = true

  const cookie = `reseller_session=${token}`
  const api = async (ruta, init = {}) => {
    const response = await fetch(`${BASE}${ruta}`, {
      ...init,
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        ...(init.withCookie === false ? {} : { Cookie: cookie }),
        ...(init.headers ?? {}),
      },
    })
    const body = await response.json().catch(() => null)
    return { status: response.status, body }
  }
  const pagina = async (ruta, withCookie = true) => {
    const response = await fetch(`${BASE}${ruta}`, {
      redirect: "manual",
      headers: withCookie ? { Cookie: cookie } : {},
    })
    return { status: response.status, html: await response.text() }
  }

  console.log("1. Sin sesión")
  const sinSesionApi = await api("/api/whatsapp/opt-outs", { withCookie: false })
  ok("GET /api/whatsapp/opt-outs sin sesión → 401", sinSesionApi.status === 401, `${sinSesionApi.status}`)
  const sinSesionPagina = await pagina("/modulos/whatsapp", false)
  ok("GET /modulos/whatsapp sin sesión → redirección", sinSesionPagina.status === 307, `${sinSesionPagina.status}`)

  console.log("2. Con sesión de propietario")
  const listado = await api("/api/whatsapp/opt-outs")
  ok("GET /api/whatsapp/opt-outs → 200 con lista", listado.status === 200 && Array.isArray(listado.body?.data?.items), `${listado.status}`)
  const modulo = await pagina("/modulos/whatsapp")
  ok(
    "GET /modulos/whatsapp → 200 con la sección «Bajas por CANCELAR»",
    modulo.status === 200 && modulo.html.includes("Bajas por CANCELAR"),
    `${modulo.status}`
  )

  console.log("3. Reactivación: validaciones")
  const invalido = await api("/api/whatsapp/opt-outs/reactivar", {
    method: "POST",
    body: JSON.stringify({ phone: "abc" }),
  })
  ok("número inválido → 422", invalido.status === 422, `${invalido.status}`)
  const inexistente = await api("/api/whatsapp/opt-outs/reactivar", {
    method: "POST",
    body: JSON.stringify({ phone: "525500009999" }),
  })
  ok("baja inexistente → 404", inexistente.status === 404, `${inexistente.status}`)

  console.log("4. Supresión del dispatcher")
  await owner.query(
    `INSERT INTO wa_opt_outs (tenant_id, phone) VALUES ($1::uuid, $2)`,
    [LEGACY, PHONE]
  )
  const conBaja = await api("/api/whatsapp/opt-outs")
  ok(
    "el listado muestra la baja del fixture",
    conBaja.body?.data?.items?.some((item) => item.phone === PHONE) === true
  )
  const outboxId = crypto.randomUUID()
  await owner.query(
    `INSERT INTO wa_outbox (id, user_id, phone, title, body, kind, status, tenant_id)
      VALUES ($1::uuid, $2::uuid, $3, 'ZZSMOKE opt-out', 'prueba de supresión', 'payment_order', 'pending', $4::uuid)`,
    [outboxId, userId, PHONE, LEGACY]
  )
  let descartada = false
  for (let intento = 0; intento < 12 && !descartada; intento += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const fila = await owner.query(`SELECT id FROM wa_outbox WHERE id = $1::uuid`, [outboxId])
    descartada = fila.rowCount === 0
  }
  ok("el dispatcher descartó el envío encolado al número dado de baja", descartada)
  const huella = await owner.query(
    `SELECT meta->>'suprimido' AS motivo FROM wa_message_log
      WHERE phone = $1 AND direction = 'out' ORDER BY id DESC LIMIT 1`,
    [PHONE]
  )
  ok(
    "la bitácora dejó huella de la supresión",
    huella.rows[0]?.motivo === "baja_cancelar",
    `${huella.rows[0]?.motivo ?? "sin fila"}`
  )

  console.log("5. Reactivación")
  const reactivada = await api("/api/whatsapp/opt-outs/reactivar", {
    method: "POST",
    body: JSON.stringify({ phone: PHONE }),
  })
  ok("reactivar la baja del fixture → 200", reactivada.status === 200 && reactivada.body?.data?.reactivated === true, `${reactivada.status}`)
  const sinBaja = await api("/api/whatsapp/opt-outs")
  ok(
    "el listado ya no muestra la baja reactivada",
    sinBaja.body?.data?.items?.some((item) => item.phone === PHONE) === false
  )
  const repetida = await api("/api/whatsapp/opt-outs/reactivar", {
    method: "POST",
    body: JSON.stringify({ phone: PHONE }),
  })
  ok("reactivar dos veces → 404", repetida.status === 404, `${repetida.status}`)
} catch (error) {
  failures.push(`excepción: ${error?.message}`)
  console.error(`  ✗ excepción: ${error?.message}`)
} finally {
  if (sessionCreada) {
    await owner.query(`DELETE FROM sessions WHERE id = $1::uuid`, [sessionId]).catch(() => {})
  }
  await owner.query(`DELETE FROM wa_outbox WHERE phone = $1 AND title = 'ZZSMOKE opt-out'`, [PHONE]).catch(() => {})
  await owner.query(`DELETE FROM wa_message_log WHERE phone = $1`, [PHONE]).catch(() => {})
  await owner.query(`DELETE FROM wa_opt_outs WHERE phone = $1 AND tenant_id = $2::uuid`, [PHONE, LEGACY]).catch(() => {})
  await owner.end()
}

if (failures.length > 0) {
  console.error(`\n${failures.length} fallos: ${failures.join(" | ")}`)
  process.exit(1)
}
console.log("\nSmoke de la baja por WhatsApp: OK (sin cambios persistentes).")
