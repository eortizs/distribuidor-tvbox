#!/usr/bin/env node
/**
 * Smoke E2E de las RENOVACIONES ATASCADAS contra el build desplegado (bajo
 * demanda, producción). Verifica el camino REAL en vivo:
 *
 *   1. Sin sesión las rutas responden 401 (fail-closed).
 *   2. El scheduler EN VIVO detecta una orden fixture y avisa al admin
 *      (campana `renewal_stuck` + bitácora) sin que nadie lo dispare a mano.
 *   3. Por las rutas HTTP reales: el listado muestra la orden, «confirmar»
 *      lee el panel de verdad (usuario inexistente → 503 sin tocar nada),
 *      «fallar» la saca del limbo y las guardias responden 409.
 *   4. Con sesión temporal del propietario del legado (solo GET): el listado
 *      responde 200 y el bundle de /clientes trae la sección del admin.
 *
 * Todo lo que muta ocurre en un TENANT TEMPORAL (`zzverify-stuck-*`) con un
 * propietario SIN WhatsApp: ningún usuario real recibe avisos y no se compra
 * nada (la fixture no es elegible por el scheduler de renovaciones y su
 * usuario no existe en el panel). BORRA sesiones, avisos y fixtures; el
 * residue check final exige cero restos. Exit 0 = todo OK.
 *
 *   node scripts/smoke-renewal-stuck.mjs
 */
import { createHash, randomBytes, randomUUID } from "node:crypto"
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
  console.error("DATABASE_URL_ADMIN es requerido (fixtures y sesiones temporales)")
  process.exit(1)
}
const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
/** Sitio público del legado (a través de Cloudflare), igual que el resto de smokes. */
const BASE = process.env.SMOKE_BASE_URL || "https://distribuidor-tvbox.people-ia.com"
/** Origen directo del servidor local: las rutas del tenant temporal se prueban por Host. */
const LOCAL = process.env.SMOKE_LOCAL_ORIGIN || "http://127.0.0.1:3010"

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

const stamp = `${Date.now()}`
const slug = `zzverify-stuck-${stamp.slice(-10)}`
const TENANT = randomUUID()
const ADMIN_TEMP = randomUUID()
const ORDEN = randomUUID()
const USUARIO = `zzverify-stuck-smoke-${stamp.slice(-6)}`
const sesiones = []

async function sesionTemporal(userId, tenantId) {
  const token = randomBytes(32).toString("base64url")
  const id = randomUUID()
  await owner.query(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, tenant_id)
      VALUES ($1::uuid, $2::uuid, $3, now() + interval '15 minutes', $4::uuid)`,
    [id, userId, createHash("sha256").update(token).digest("hex"), tenantId]
  )
  sesiones.push(id)
  return `reseller_session=${token}`
}

/** Llamada HTTP con contrato `{ ok, data, error }`. */
async function llamar(url, cookie, init = {}, host = null) {
  const response = await fetch(url, {
    ...init,
    redirect: "manual",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
      // La app resuelve el host por `x-forwarded-host` antes que por `Host`
      // (el fetch de Node no deja sobreescribir `Host`).
      ...(host ? { "x-forwarded-host": host } : {}),
      ...(init.headers ?? {}),
    },
  })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}

try {
  console.log("1. Sin sesión (fail-closed)")
  const rutaLista = "/api/mercadopago/orders/stuck"
  const sinSesionGet = await llamar(`${BASE}${rutaLista}`, null)
  ok("GET /api/mercadopago/orders/stuck sin sesión → 401", sinSesionGet.status === 401, `${sinSesionGet.status}`)
  const sinSesionPost = await llamar(`${BASE}/api/mercadopago/orders/${ORDEN}/stuck`, null, {
    method: "POST",
    body: JSON.stringify({ accion: "fallar" }),
  })
  ok("POST …/[id]/stuck sin sesión → 401", sinSesionPost.status === 401, `${sinSesionPost.status}`)

  console.log("2. Fixture aislada y detección EN VIVO por el scheduler")
  await owner.query("BEGIN")
  await owner.query("SELECT set_config('app.tenant_id', $1, false)", [TENANT])
  await owner.query(
    `INSERT INTO tenants (id, slug, name, kind, modules)
     VALUES ($1, $2, 'ZZVERIFY Stuck Smoke', 'business', '{core,general,flujo}')`,
    [TENANT, slug]
  )
  await owner.query(
    `INSERT INTO users (id, username, role, tenant_id)
     VALUES ($1, $2, 'propietario', $3)`,
    [ADMIN_TEMP, `${slug}@example.invalid`, TENANT]
  )
  // NO elegible por el scheduler de renovaciones (próximo reintento en 3 h y
  // recién actualizada), pero sí por el detector: racha de «en curso» de 11 min.
  await owner.query(
    `INSERT INTO mp_orders
       (id, status, user_name, months, amount, method, buyer_user_id,
        external_reference, created_at, updated_at, renewal_retry_count,
        renewal_next_retry_at, renewal_baseline_expires_at)
     VALUES ($1, 'paid', $2, 1, 100.00, 'cupon', NULL, $3,
             now() - interval '14 minutes', now(), 1,
             now() + interval '3 hours', '2026-12-11 20:45:44')`,
    [ORDEN, USUARIO, ORDEN]
  )
  const hace = (min) => new Date(Date.now() - min * 60_000)
  const evento = (event, at, outcome = null) =>
    owner.query(
      `INSERT INTO mp_order_events (order_id, transaction_id, event, outcome, attempt, created_at)
       VALUES ($1, $2, $3, $4, 1, $5)`,
      [ORDEN, `txn-${randomUUID().slice(0, 8)}`, event, outcome, at]
    )
  await evento("coupon_renewal_detached", hace(14), "pending")
  await evento("renewal_started", hace(13.5))
  await evento("renewal_retry_scheduled", hace(13), "retry_scheduled")
  await evento("renewal_started", hace(12))
  await evento("renewal_in_progress", hace(11.5), "in_process")
  await owner.query("COMMIT")

  let detectada = false
  for (let intento = 0; intento < 36 && !detectada; intento += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const r = await owner.query(
      `SELECT renewal_stuck_alerted_at IS NOT NULL AS avisada FROM mp_orders WHERE id = $1`,
      [ORDEN]
    )
    detectada = r.rows[0]?.avisada === true
  }
  ok("el scheduler en vivo marcó la orden como avisada (≤ 3 min)", detectada)
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const aviso = await owner.query(
    `SELECT title, body FROM notifications
      WHERE user_id = $1 AND kind = 'renewal_stuck' AND order_id = $2`,
    [ADMIN_TEMP, ORDEN]
  )
  ok("el admin del tenant recibió el aviso renewal_stuck", aviso.rows.length === 1, `${aviso.rows.length} filas`)
  ok(
    "el aviso explica el caso y dónde resolverlo",
    /no se ha aplicado/.test(aviso.rows[0]?.body ?? "") &&
      /Renovaciones atascadas/.test(aviso.rows[0]?.body ?? "")
  )
  const trazas = await owner.query(
    `SELECT count(*)::int AS n FROM mp_order_events
      WHERE order_id = $1 AND event = 'renewal_stuck_alerted'`,
    [ORDEN]
  )
  ok("la bitácora registra renewal_stuck_alerted", trazas.rows[0].n === 1, `${trazas.rows[0].n}`)
  const cola = await owner.query(`SELECT count(*)::int AS n FROM wa_outbox WHERE user_id = $1`, [
    ADMIN_TEMP,
  ])
  ok("sin WhatsApp registrado no se encola ningún espejo", cola.rows[0].n === 0, `${cola.rows[0].n}`)

  console.log("3. Rutas HTTP reales del tenant temporal (sesión de su admin)")
  const cookieTemp = await sesionTemporal(ADMIN_TEMP, TENANT)
  const host = `${slug}.spei.link`
  const lista = await llamar(`${LOCAL}${rutaLista}`, cookieTemp, {}, host)
  const enLista = lista.body?.data?.orders?.find((o) => o.id === ORDEN)
  ok("GET /api/mercadopago/orders/stuck → 200 con la orden", lista.status === 200 && Boolean(enLista), `${lista.status}`)
  ok("la orden llega con regla en_curso y diagnóstico del panel", enLista?.regla === "en_curso" && /«en curso»/.test(enLista?.diagnostico ?? ""), JSON.stringify(enLista?.regla))
  // El scheduler de renovaciones del tenant temporal NO debe tocar la fixture:
  // siguen siendo los 2 «renewal_started» de siembra y ninguno posterior.
  const intentos = await owner.query(
    `SELECT count(*)::int AS n FROM mp_order_events
      WHERE order_id = $1 AND event = 'renewal_started'`,
    [ORDEN]
  )
  ok("el scheduler de renovaciones no intentó la fixture (solo los 2 arranques de siembra)", intentos.rows[0].n === 2, `${intentos.rows[0].n}`)

  const confirmar = await llamar(`${LOCAL}/api/mercadopago/orders/${ORDEN}/stuck`, cookieTemp, {
    method: "POST",
    body: JSON.stringify({ accion: "confirmar" }),
  }, host)
  ok(
    "«confirmar» lee el panel de verdad: usuario inexistente → 503 renewal_unverifiable y la orden sigue paid",
    confirmar.status === 503 && confirmar.body?.error?.code === "renewal_unverifiable",
    `${confirmar.status} ${confirmar.body?.error?.code ?? ""}`
  )
  const accionInvalida = await llamar(`${LOCAL}/api/mercadopago/orders/${ORDEN}/stuck`, cookieTemp, {
    method: "POST",
    body: JSON.stringify({ accion: "otra" }),
  }, host)
  ok("acción inválida → 422", accionInvalida.status === 422, `${accionInvalida.status}`)
  const inexistente = await llamar(`${LOCAL}/api/mercadopago/orders/${randomUUID()}/stuck`, cookieTemp, {
    method: "POST",
    body: JSON.stringify({ accion: "confirmar" }),
  }, host)
  ok("orden inexistente → 404", inexistente.status === 404, `${inexistente.status}`)

  const fallar = await llamar(`${LOCAL}/api/mercadopago/orders/${ORDEN}/stuck`, cookieTemp, {
    method: "POST",
    body: JSON.stringify({ accion: "fallar" }),
  }, host)
  ok("«fallar» → 200 fallida", fallar.status === 200 && fallar.body?.data?.resultado === "fallida", `${fallar.status}`)
  ok("la orden queda renewal_failed sin reintento agendado", fallar.body?.data?.orden?.status === "renewal_failed")
  const trasFallar = await llamar(`${LOCAL}${rutaLista}`, cookieTemp, {}, host)
  ok(
    "la orden sale del listado al dejar de estar varada en pagado",
    trasFallar.status === 200 && !trasFallar.body?.data?.orders?.some((o) => o.id === ORDEN)
  )
  const repetir = await llamar(`${LOCAL}/api/mercadopago/orders/${ORDEN}/stuck`, cookieTemp, {
    method: "POST",
    body: JSON.stringify({ accion: "fallar" }),
  }, host)
  ok("«fallar» dos veces → 409 invalid_order_status", repetir.status === 409 && repetir.body?.error?.code === "invalid_order_status", `${repetir.status}`)

  console.log("4. Propietario del legado (sesión temporal, solo GET)")
  const propietario = await owner.query(
    `SELECT id::text FROM users
      WHERE tenant_id = $1::uuid AND role = 'propietario'
      ORDER BY created_at ASC LIMIT 1`,
    [LEGACY]
  )
  const cookieOwner = await sesionTemporal(propietario.rows[0].id, LEGACY)
  const listaLegado = await llamar(`${BASE}${rutaLista}`, cookieOwner)
  ok("GET /api/mercadopago/orders/stuck del legado → 200 con lista", listaLegado.status === 200 && Array.isArray(listaLegado.body?.data?.orders), `${listaLegado.status}`)
  ok("el legado no ve la orden del tenant temporal (RLS por el ruta real)", !listaLegado.body?.data?.orders?.some((o) => o.id === ORDEN))
  const pagina = await fetch(`${BASE}/clientes`, {
    redirect: "manual",
    headers: { Cookie: cookieOwner },
  })
  const html = await pagina.text()
  ok("GET /clientes → 200", pagina.status === 200, `${pagina.status}`)
  const chunks = [...new Set(html.match(/\/_next\/static\/chunks\/[^"\s]+\.js/g) ?? [])]
  let conSeccion = false
  for (const chunk of chunks) {
    const texto = await fetch(`${BASE}${chunk}`).then((r) => r.text())
    if (texto.includes("Renovaciones atascadas")) {
      conSeccion = true
      break
    }
  }
  ok(`el bundle de /clientes trae la sección «Renovaciones atascadas» (${chunks.length} chunks)`, conSeccion)
} catch (error) {
  failures.push(`excepción: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  console.error(failures[failures.length - 1])
} finally {
  // ── Limpieza total ──────────────────────────────────────────────────────
  try {
    await owner.query("ROLLBACK")
  } catch {
    // sin transacción abierta
  }
  for (const id of sesiones) await owner.query(`DELETE FROM sessions WHERE id = $1`, [id])
  await owner.query(`DELETE FROM notifications WHERE user_id = $1`, [ADMIN_TEMP])
  await owner.query(`DELETE FROM mp_order_events WHERE order_id = $1`, [ORDEN])
  await owner.query(`DELETE FROM mp_orders WHERE id = $1`, [ORDEN])
  await owner.query(`DELETE FROM users WHERE id = $1`, [ADMIN_TEMP])
  await owner.query(`DELETE FROM tenants WHERE id = $1`, [TENANT])
  const resto = await owner.query(
    `SELECT
       (SELECT count(*) FROM mp_orders WHERE id = $1 OR user_name LIKE 'zzverify-stuck-%') AS ordenes,
       (SELECT count(*) FROM mp_order_events WHERE order_id = $1) AS eventos,
       (SELECT count(*) FROM users WHERE id = $2 OR username LIKE 'zzverify-stuck-%') AS usuarios,
       (SELECT count(*) FROM tenants WHERE slug LIKE 'zzverify-stuck-%') AS tenants,
       (SELECT count(*) FROM notifications WHERE user_id = $2) AS avisos,
       (SELECT count(*) FROM wa_outbox WHERE user_id = $2) AS cola,
       (SELECT count(*) FROM sessions WHERE id = ANY($3::uuid[])) AS sesiones`,
    [ORDEN, ADMIN_TEMP, sesiones]
  )
  const r = resto.rows[0]
  if (Object.values(r).some((n) => Number(n) !== 0)) {
    failures.push(`residuos: ${JSON.stringify(r)}`)
    console.error(`  ✗ residuos — ${JSON.stringify(r)}`)
  } else {
    console.log("  ✓ limpieza sin residuos")
  }
  await owner.end()
}

if (failures.length > 0) {
  console.error(`\nsmoke-renewal-stuck: ${failures.length} fallo(s)`)
  process.exit(1)
}
console.log("\nsmoke-renewal-stuck: todo OK")
process.exit(0)
