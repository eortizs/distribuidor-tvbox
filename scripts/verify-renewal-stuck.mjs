#!/usr/bin/env node
/**
 * Verificación con BD REAL del detector de RENOVACIONES ATASCADAS: señales
 * SQL, regla pura, tick de detección + aviso al admin, listado y las tres
 * acciones de resolución. Bajo demanda, SOLO en staging (crea fixtures):
 *
 *   node --env-file=<.env de staging> scripts/verify-renewal-stuck.mjs
 *
 * Requiere DATABASE_URL_ADMIN (dueño: fixtures y limpieza) y DATABASE_URL
 * (rol de la app, RLS efectivo) apuntando a una BD cuyo nombre termina en
 * `_staging`; con `--permitir-cualquier-bd` se salta la salvaguarda.
 *
 * Todo ocurre en un TENANT TEMPORAL (`zzverify-stuck-*`, módulos core+general
 * para que el scheduler de staging no lo toque) con un propietario SIN
 * WhatsApp: los avisos de campana no generan espejo de WhatsApp y ningún
 * usuario real recibe nada. Las acciones que leen el panel o compran reciben
 * dependencias inyectadas: no se consulta ni se compra nada en FlujoTV.
 * Exit 0 = contrato efectivo; exit 1 con el detalle. Limpia siempre.
 */
import { register } from "node:module"
import { randomUUID } from "node:crypto"
import { Client } from "pg"

register("./lib/ts-resolver.mjs", import.meta.url)

const { SQL_SENALES_ATASCO, paramsSenalesAtasco } = await import(
  "../src/server/mercadopago/renewal-stuck-sql.ts"
)
const { clasificarAtasco } = await import("../src/lib/renewal-stuck.ts")
const {
  listarRenovacionesAtascadas,
  renewalStuckTick,
  resolverRenovacionAtascada,
} = await import("../src/server/mercadopago/renewal-stuck.ts")
const { runWithTenant } = await import("../src/server/tenant/context.ts")

const adminUrl = process.env.DATABASE_URL_ADMIN
const appUrl = process.env.DATABASE_URL
if (!adminUrl || !appUrl) {
  console.error(
    "DATABASE_URL_ADMIN (dueño) y DATABASE_URL (rol app) son requeridos"
  )
  process.exit(1)
}

const failures = []
function fail(what) {
  failures.push(what)
  console.error(`FAIL ${what}`)
}
function ok(what) {
  console.log(`ok - ${what}`)
}
function expectEqual(actual, expected, what) {
  if (actual !== expected) fail(`${what} (actual ${JSON.stringify(actual)}, esperado ${JSON.stringify(expected)})`)
  else ok(what)
}

const owner = new Client({ connectionString: adminUrl })
const app = new Client({ connectionString: appUrl })

const MIN = 60_000
const BASE = "2026-12-11 20:45:44"
const BASE_MAS_1 = "2027-01-11 20:45:44"
const BASE_MAS_2 = "2027-02-11 20:45:44"
const ts = (raw) => Date.parse(raw)

// Fixtures con sufijo de tiempo: un resto se identifica por el prefijo.
const stamp = `${Date.now()}`
const slug = `zzverify-stuck-${stamp.slice(-10)}`
const TENANT = randomUUID()
const OWNER_USER = randomUUID()
const ids = {
  a: randomUUID(), // «en curso» persistente, sin aviso → R1
  b: randomUUID(), // backoff sano → sin atasco
  c: randomUUID(), // bucle de cerrojo ocupado → R2
  d: randomUUID(), // intento en vuelo → sin atasco
  e: randomUUID(), // abono de saldo (months = 0) → fuera de alcance
  f: randomUUID(), // igual que A pero ya avisada hace 1 h → sin reaviso
  g: randomUUID(), // cliente con OTRA orden renovada después → piso
  h: randomUUID(), // la otra orden (renewed)
}
const TODOS = Object.values(ids)
const user = (n) => `zzverify-stuck-${n}-${stamp.slice(-6)}`

try {
  await owner.connect()
  await app.connect()

  // ── Salvaguarda: solo staging ───────────────────────────────────────────
  const db = await owner.query("SELECT current_database() AS name")
  if (
    !String(db.rows[0].name).endsWith("_staging") &&
    !process.argv.includes("--permitir-cualquier-bd")
  ) {
    console.error(
      `Esta verificación crea fixtures: rechazada sobre «${db.rows[0].name}» (se espera una BD *_staging).`
    )
    process.exit(1)
  }

  // ── Fixtures (dueño, contexto del tenant temporal) ──────────────────────
  await owner.query("BEGIN")
  await owner.query("SELECT set_config('app.tenant_id', $1, false)", [TENANT])
  await owner.query(
    `INSERT INTO tenants (id, slug, name, kind, modules)
     VALUES ($1, $2, 'ZZVERIFY Stuck', 'business', '{core,general}')`,
    [TENANT, slug]
  )
  await owner.query(
    `INSERT INTO users (id, username, role, tenant_id)
     VALUES ($1, $2, 'propietario', $3)`,
    [OWNER_USER, `${slug}@example.invalid`, TENANT]
  )

  const insertarOrden = async (id, nombre, meses, extra = {}) => {
    await owner.query(
      `INSERT INTO mp_orders
         (id, status, user_name, months, amount, method, buyer_user_id,
          external_reference, created_at, updated_at,
          renewal_retry_count, renewal_next_retry_at,
          renewal_stuck_alerted_at, renewal_baseline_expires_at)
       VALUES ($1, $2, $3, $4, 100.00, 'cupon', NULL, $11, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        extra.status ?? "paid",
        user(nombre),
        meses,
        extra.created_at,
        extra.updated_at,
        extra.retry_count ?? 0,
        extra.next_retry ?? null,
        extra.alerted_at ?? null,
        extra.baseline ?? null,
        id,
      ]
    )
  }
  const hace = (min) => new Date(Date.now() - min * MIN)
  const en = (min) => new Date(Date.now() + min * MIN)
  const evento = async (orderId, event, at, outcome = null, detail = null) => {
    await owner.query(
      `INSERT INTO mp_order_events
         (order_id, transaction_id, event, outcome, attempt, detail, created_at)
       VALUES ($1, $2, $3, $4, 1, $5::jsonb, $6)`,
      [orderId, `txn-${randomUUID().slice(0, 8)}`, event, outcome, detail, at]
    )
  }

  // A: 502 del panel y después racha de «en curso» desde hace 37.5 min.
  await insertarOrden(ids.a, "a", 1, {
    created_at: hace(40),
    updated_at: hace(39),
    retry_count: 1,
    next_retry: hace(39),
    baseline: BASE,
  })
  await evento(ids.a, "coupon_renewal_detached", hace(40), "pending")
  await evento(ids.a, "renewal_started", hace(39.5), null, { baseline: BASE })
  await evento(ids.a, "renewal_retry_scheduled", hace(39), "retry_scheduled", {
    reason: "502 Bad Gateway",
  })
  for (const [ini, cur] of [[38, 37.5], [37, 36.5], [36, 35.5]]) {
    await evento(ids.a, "renewal_started", hace(ini))
    await evento(ids.a, "renewal_in_progress", hace(cur), "in_process")
  }

  // B: esperando en backoff con presupuesto.
  await insertarOrden(ids.b, "b", 1, {
    created_at: hace(5),
    updated_at: hace(4),
    retry_count: 1,
    next_retry: en(2),
  })
  await evento(ids.b, "renewal_started", hace(5))
  await evento(ids.b, "renewal_retry_scheduled", hace(4), "retry_scheduled")

  // C: bucle de «otra renovación de la misma orden sigue en curso».
  await insertarOrden(ids.c, "c", 3, {
    created_at: hace(35),
    updated_at: hace(35),
    baseline: BASE,
  })
  await evento(ids.c, "renewal_started", hace(35), null, { baseline: BASE })
  for (const m of [34, 20, 0.5]) {
    await evento(ids.c, "renewal_skipped_busy", hace(m), "in_process")
  }

  // D: intento en vuelo (iniciado hace 2 min) en un episodio de 20 min.
  await insertarOrden(ids.d, "d", 1, {
    created_at: hace(20),
    updated_at: hace(19),
    retry_count: 1,
    next_retry: hace(1),
  })
  await evento(ids.d, "renewal_started", hace(20))
  await evento(ids.d, "renewal_retry_scheduled", hace(19), "retry_scheduled")
  await evento(ids.d, "renewal_started", hace(2))

  // E: abono de saldo varado.
  await insertarOrden(ids.e, "e", 0, { created_at: hace(40), updated_at: hace(40) })

  // F: igual que A, ya avisada hace 1 h.
  await insertarOrden(ids.f, "f", 1, {
    created_at: hace(90),
    updated_at: hace(89),
    retry_count: 1,
    next_retry: hace(89),
    alerted_at: hace(60),
    baseline: BASE,
  })
  await evento(ids.f, "coupon_renewal_detached", hace(90), "pending")
  await evento(ids.f, "renewal_started", hace(89.5), null, { baseline: BASE })
  await evento(ids.f, "renewal_retry_scheduled", hace(89), "retry_scheduled")
  await evento(ids.f, "renewal_started", hace(88))
  await evento(ids.f, "renewal_in_progress", hace(87.5), "in_process")

  // G + H: G (avisada, «en curso») y H renovó al MISMO cliente después de G.
  await insertarOrden(ids.g, "piso", 1, {
    created_at: hace(30),
    updated_at: hace(29),
    retry_count: 1,
    next_retry: hace(29),
    alerted_at: hace(20),
    baseline: BASE,
  })
  await evento(ids.g, "renewal_started", hace(29.5), null, { baseline: BASE })
  await evento(ids.g, "renewal_started", hace(28))
  await evento(ids.g, "renewal_in_progress", hace(27.5), "in_process")
  await insertarOrden(ids.h, "piso", 1, {
    status: "renewed",
    created_at: hace(29),
    updated_at: hace(28),
    baseline: BASE,
  })
  await owner.query(
    `UPDATE mp_orders
        SET renewed_at = $2, renewal_verified_expires_at = $3
      WHERE id = $1`,
    [ids.h, hace(28), BASE_MAS_1]
  )
  await owner.query("COMMIT")

  // ── 1. Esquema ──────────────────────────────────────────────────────────
  const columna = await owner.query(
    `SELECT data_type FROM information_schema.columns
      WHERE table_name = 'mp_orders' AND column_name = 'renewal_stuck_alerted_at'`
  )
  expectEqual(columna.rows[0]?.data_type, "timestamp with time zone", "existe mp_orders.renewal_stuck_alerted_at")

  // ── 2. Señales SQL + regla pura (rol app, contexto del tenant) ──────────
  const senalesDe = async (soloAvisadas) => {
    const result = await app.query(
      SQL_SENALES_ATASCO,
      paramsSenalesAtasco({ reavisoSegundos: 86400, soloAvisadas, limite: 50 })
    )
    return result.rows
  }
  const isoOrNull = (v) => (v === null ? null : new Date(v).toISOString())

  await app.query("SELECT set_config('app.tenant_id', $1, false)", [TENANT])
  const detector = await senalesDe(false)
  const idsDetector = detector.map((r) => r.id).sort()
  expectEqual(
    JSON.stringify(idsDetector),
    JSON.stringify([ids.a, ids.b, ids.c, ids.d].sort()),
    "el detector solo considera paid con months>0 sin aviso (A,B,C,D)"
  )
  const porId = Object.fromEntries(detector.map((r) => [r.id, r]))
  /** Regla pura sobre un renglón de la consulta (fechas normalizadas a ISO). */
  const reglaDe = (row) =>
    clasificarAtasco({
      primer_intento_at: isoOrNull(row.primer_intento_at),
      ultimo_evento: row.ultimo_evento,
      ultimo_evento_at: isoOrNull(row.ultimo_evento_at),
      en_curso_desde: isoOrNull(row.en_curso_desde),
      intentos_en_curso: Number(row.intentos_en_curso),
      renewal_retry_count: Number(row.renewal_retry_count),
      renewal_next_retry_at: isoOrNull(row.renewal_next_retry_at),
      updated_at: isoOrNull(row.updated_at),
    })
  const a = reglaDe(porId[ids.a])
  expectEqual(a?.regla, "en_curso", "A (502 + «en curso» 37.5 min) → regla en_curso")
  expectEqual(a?.minutos, 37, "A reporta 37 min de racha")
  expectEqual(Number(porId[ids.a].intentos_en_curso), 3, "A cuenta 3 «en curso» de la racha actual")
  const c = reglaDe(porId[ids.c])
  expectEqual(c?.regla, "sin_resolver", "C (cerrojo ocupado 35 min) → regla sin_resolver")
  expectEqual(reglaDe(porId[ids.b]), null, "B (backoff sano) no es atasco")
  expectEqual(reglaDe(porId[ids.d]), null, "D (intento en vuelo) no es atasco")

  // ── 3. RLS: un tenant ajeno no ve las fixtures ──────────────────────────
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [
    "11111111-1111-4111-8111-111111111111",
  ])
  const ajeno = await app.query(
    `SELECT count(*)::int AS n FROM mp_orders WHERE id = ANY($1::uuid[])`,
    [TODOS]
  )
  expectEqual(ajeno.rows[0].n, 0, "un tenant ajeno no ve las órdenes de prueba")
  await app.query("SELECT set_config('app.tenant_id', '', false)")
  const sinContexto = await app.query(
    `SELECT count(*)::int AS n FROM mp_orders WHERE id = ANY($1::uuid[])`,
    [TODOS]
  )
  expectEqual(sinContexto.rows[0].n, 0, "sin contexto el rol de la app no ve filas")
  await app.query("SELECT set_config('app.tenant_id', $1, false)", [TENANT])

  // ── 4. Tick de detección + aviso al admin ───────────────────────────────
  const actor = { id: OWNER_USER, tenantId: TENANT }
  const avisos = await runWithTenant(TENANT, () => renewalStuckTick(TENANT))
  expectEqual(avisos, 2, "el tick avisa exactamente A y C")

  const esperar = async (query, params, condicion, que, intentos = 40) => {
    for (let i = 0; i < intentos; i += 1) {
      const r = await app.query(query, params)
      if (condicion(r)) return r
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    fail(`${que} (no ocurrió a tiempo)`)
    return null
  }
  await esperar(
    `SELECT count(*)::int AS n FROM notifications
      WHERE user_id = $1 AND kind = 'renewal_stuck' AND order_id = ANY($2::uuid[])`,
    [OWNER_USER, [ids.a, ids.c]],
    (r) => r.rows[0].n === 2,
    "el admin recibe 2 avisos renewal_stuck (A y C)"
  )
  ok("el CHECK de kinds acepta renewal_stuck y el aviso se escribe para el propietario")
  await esperar(
    `SELECT count(*)::int AS n FROM mp_order_events
      WHERE event = 'renewal_stuck_alerted' AND order_id = ANY($1::uuid[])`,
    [[ids.a, ids.c]],
    (r) => r.rows[0].n === 2,
    "la bitácora registra renewal_stuck_alerted para A y C"
  )
  const marcadas = await app.query(
    `SELECT id, renewal_stuck_alerted_at FROM mp_orders WHERE id = ANY($1::uuid[])`,
    [TODOS]
  )
  const alertada = Object.fromEntries(
    marcadas.rows.map((r) => [r.id, r.renewal_stuck_alerted_at !== null])
  )
  expectEqual(
    JSON.stringify(Object.entries(alertada).filter(([, v]) => v).map(([k]) => k).sort()),
    JSON.stringify([ids.a, ids.c, ids.f, ids.g].sort()),
    "quedan marcadas A y C (nuevas) y F y G (ya venían avisadas); B, D y E no"
  )
  const cuerpo = await app.query(
    `SELECT title, body FROM notifications WHERE user_id = $1 AND order_id = $2`,
    [OWNER_USER, ids.a]
  )
  if (/no se ha aplicado/.test(cuerpo.rows[0]?.body ?? "") && /Renovaciones atascadas/.test(cuerpo.rows[0]?.body ?? "")) {
    ok("el aviso explica el cobro registrado y dónde resolver")
  } else {
    fail(`el cuerpo del aviso no es el esperado: ${cuerpo.rows[0]?.body}`)
  }

  // ── 5. Deduplicación: nada nuevo mientras dure la ventana de reaviso ────
  // Otra clave de throttle (mismo tenant) para forzar una segunda pasada.
  const repetido = await runWithTenant(TENANT, () =>
    renewalStuckTick(`${TENANT}:segunda`)
  )
  expectEqual(repetido, 0, "una segunda pasada no repite avisos (ventana de 24 h)")
  const nAvisos = await app.query(
    `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'renewal_stuck'`,
    [OWNER_USER]
  )
  expectEqual(nAvisos.rows[0].n, 2, "siguen exactamente 2 avisos en la campana")

  // ── 6. Listado de la sección del admin ──────────────────────────────────
  const listado = await runWithTenant(TENANT, () => listarRenovacionesAtascadas())
  const enLista = Object.fromEntries(listado.map((o) => [o.id, o]))
  expectEqual(
    JSON.stringify(listado.map((o) => o.id).sort()),
    JSON.stringify([ids.a, ids.c, ids.f, ids.g].sort()),
    "la sección lista las avisadas que siguen paid (A, C, F, G)"
  )
  expectEqual(enLista[ids.a]?.regla, "en_curso", "A sigue clasificando en_curso aunque su bitácora ya traiga el aviso")
  expectEqual(
    /reportando la compra «en curso»/.test(enLista[ids.a]?.diagnostico ?? ""),
    true,
    "el diagnóstico de A en la sección es el de «en curso»"
  )
  expectEqual(enLista[ids.c]?.regla, "sin_resolver", "C se lista como sin_resolver")
  expectEqual(enLista[ids.g]?.otra_orden_renovada_id, ids.h, "G señala la otra orden (H) que renovó al cliente")
  expectEqual(enLista[ids.a]?.otra_orden_renovada_id, null, "A no tiene otra orden")

  // ── 7. Acción «fallar» ──────────────────────────────────────────────────
  const fallida = await runWithTenant(TENANT, () =>
    resolverRenovacionAtascada(ids.c, "fallar", actor)
  )
  expectEqual(fallida.resultado, "fallida", "fallar devuelve fallida")
  expectEqual(fallida.orden.status, "renewal_failed", "C queda renewal_failed")
  const cAgenda = await app.query(
    `SELECT renewal_next_retry_at IS NULL AS libre FROM mp_orders WHERE id = $1`,
    [ids.c]
  )
  expectEqual(cAgenda.rows[0].libre, true, "C sale del scheduler (sin reintento agendado)")

  // ── 8 y 9. Acción «confirmar» ───────────────────────────────────────────
  const resolverCon = (id, accion, rawVivo, lanzadas) =>
    runWithTenant(TENANT, () =>
      resolverRenovacionAtascada(id, accion, actor, {
        leerVencimiento: async () => ({ raw: rawVivo, ts: ts(rawVivo) }),
        lanzarRenovacion: async (order, tenantId, transactionId) => {
          lanzadas.push({ id: order.id, status: order.status, key: order.renewal_key_attempts, tenantId, transactionId })
          return "spy"
        },
      })
    )
  const codigoDe = async (promesa) => {
    try {
      await promesa
      return "sin_error"
    } catch (error) {
      return error?.code ?? `error:${error?.message}`
    }
  }
  const lanzadas = []

  expectEqual(
    await codigoDe(resolverCon(ids.a, "confirmar", BASE, lanzadas)),
    "renewal_not_applied",
    "confirmar con el panel sin cambios → 409 renewal_not_applied"
  )
  const aTrasRechazo = await app.query(`SELECT status FROM mp_orders WHERE id = $1`, [ids.a])
  expectEqual(aTrasRechazo.rows[0].status, "paid", "tras el rechazo A sigue paid (no se tocó nada)")

  const confirmada = await resolverCon(ids.a, "confirmar", BASE_MAS_1, lanzadas)
  expectEqual(confirmada.resultado, "renovada", "confirmar con el vencimiento avanzado → renovada")
  expectEqual(confirmada.vencimiento_verificado, BASE_MAS_1, "la orden guarda el vencimiento verificado")
  const aFinal = await app.query(
    `SELECT status, renewal_verified_expires_at, error FROM mp_orders WHERE id = $1`,
    [ids.a]
  )
  expectEqual(aFinal.rows[0].status, "renewed", "A queda renewed")
  expectEqual(aFinal.rows[0].renewal_verified_expires_at, BASE_MAS_1, "A guarda renewal_verified_expires_at del panel")
  expectEqual(aFinal.rows[0].error, null, "A queda sin error")

  // ── 10. «reintentar» cuando el panel ya la muestra aplicada ─────────────
  const yaAplicada = await resolverCon(ids.f, "reintentar", BASE_MAS_1, lanzadas)
  expectEqual(yaAplicada.resultado, "renovada", "reintentar con el panel ya renovado cierra la orden")
  expectEqual(lanzadas.length, 0, "reintentar NO compra cuando el panel ya aplicó la renovación")

  // ── 11. «reintentar» de verdad: clave nueva + lanzamiento desacoplado ───
  const reintento = await resolverCon(ids.c, "reintentar", BASE, lanzadas)
  expectEqual(reintento.resultado, "en_curso", "reintentar devuelve en_curso")
  const cTras = await app.query(
    `SELECT status, renewal_key_attempts, renewal_next_retry_at > now() - interval '1 minute' AS reciente
       FROM mp_orders WHERE id = $1`,
    [ids.c]
  )
  expectEqual(Number(cTras.rows[0].renewal_key_attempts), 2, "la clave de C rota (1 → 2)")
  expectEqual(cTras.rows[0].status, "renewal_failed", "C conserva su estado mientras corre el reintento")
  expectEqual(cTras.rows[0].reciente, true, "C queda elegible de inmediato por el scheduler")
  await new Promise((resolve) => setTimeout(resolve, 300))
  expectEqual(lanzadas.length, 1, "se lanzó exactamente una renovación con la clave nueva")
  expectEqual(lanzadas[0]?.id, ids.c, "la renovación lanzada es la de C")
  expectEqual(lanzadas[0]?.tenantId, TENANT, "el lanzamiento desacoplado recibe el tenant del actor")
  expectEqual(typeof lanzadas[0]?.transactionId, "string", "el lanzamiento viaja con transaction_id")
  const rotados = await app.query(
    `SELECT count(*)::int AS n FROM mp_order_events WHERE event = 'renewal_key_rotated' AND order_id = $1`,
    [ids.c]
  )
  expectEqual(rotados.rows[0].n, 1, "la rotación queda en la bitácora")

  // ── 12. Ritmo máximo de rotación ────────────────────────────────────────
  expectEqual(
    await codigoDe(resolverCon(ids.c, "reintentar", BASE, lanzadas)),
    "clave_rotada_reciente",
    "una segunda clave inmediata → 409 clave_rotada_reciente"
  )

  // ── 13. Piso por otra orden del mismo cliente ───────────────────────────
  expectEqual(
    await codigoDe(resolverCon(ids.g, "confirmar", BASE_MAS_1, lanzadas)),
    "renewal_not_applied",
    "confirmar G con el vencimiento que ya explica H → 409"
  )
  const gCerrada = await resolverCon(ids.g, "confirmar", BASE_MAS_2, lanzadas)
  expectEqual(gCerrada.resultado, "renovada", "confirmar G con el vencimiento por encima de H → renovada")
  const pisoG = await esperar(
    `SELECT detail->>'piso_origen' AS origen FROM mp_order_events
      WHERE order_id = $1 AND event = 'renewal_renewed' ORDER BY id DESC LIMIT 1`,
    [ids.g],
    (r) => r.rows.length === 1,
    "la bitácora de G registra el cierre"
  )
  expectEqual(pisoG?.rows[0]?.origen, "otra_orden", "la bitácora de G cita el piso de la otra orden")

  // ── 14 y 15. Guardias ───────────────────────────────────────────────────
  expectEqual(
    await codigoDe(resolverCon(ids.e, "confirmar", BASE_MAS_1, lanzadas)),
    "invalid_order_status",
    "un abono de saldo (months = 0) no se resuelve aquí"
  )
  expectEqual(
    await codigoDe(resolverCon(randomUUID(), "confirmar", BASE_MAS_1, lanzadas)),
    "not_found",
    "una orden inexistente → 404"
  )
} catch (error) {
  fail(`excepción: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  // ── Limpieza total (dueño) ──────────────────────────────────────────────
  try {
    await owner.query("ROLLBACK")
  } catch {
    // sin transacción abierta
  }
  await owner.query(`DELETE FROM notifications WHERE user_id = $1`, [OWNER_USER])
  await owner.query(
    `DELETE FROM mp_order_events WHERE order_id = ANY($1::uuid[])`,
    [TODOS]
  )
  await owner.query(`DELETE FROM mp_orders WHERE id = ANY($1::uuid[])`, [TODOS])
  await owner.query(`DELETE FROM users WHERE id = $1`, [OWNER_USER])
  await owner.query(`DELETE FROM tenants WHERE id = $1`, [TENANT])
  const resto = await owner.query(
    `SELECT
       (SELECT count(*) FROM mp_orders WHERE user_name LIKE 'zzverify-stuck-%') AS ordenes,
       (SELECT count(*) FROM mp_orders WHERE id = ANY($1::uuid[])) AS fixtures,
       (SELECT count(*) FROM mp_order_events WHERE order_id = ANY($1::uuid[])) AS eventos,
       (SELECT count(*) FROM users WHERE id = $2) AS usuarios,
       (SELECT count(*) FROM tenants WHERE slug = $3) AS tenants,
       (SELECT count(*) FROM notifications WHERE user_id = $2) AS avisos,
       (SELECT count(*) FROM wa_outbox WHERE user_id = $2) AS cola`,
    [TODOS, OWNER_USER, slug]
  )
  const r = resto.rows[0]
  if (Object.values(r).some((n) => Number(n) !== 0)) {
    fail(`fixtures residuales: ${JSON.stringify(r)}`)
  } else {
    ok("limpieza sin residuos")
  }
  await app.end()
  await owner.end()
}

if (failures.length > 0) {
  console.error(`\nverify-renewal-stuck: ${failures.length} fallo(s)`)
  process.exit(1)
}
console.log("\nverify-renewal-stuck: todo OK")
process.exit(0)
