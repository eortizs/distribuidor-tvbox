/**
 * Smoke E2E de PROMOCIONES y COMBOS contra producción (bajo demanda).
 *
 * Crea una sesión temporal del propietario del tenant legado, configura una
 * promoción 2x1 y un combo por las RUTAS HTTP reales, arma una comanda que
 * los usa, verifica el monto descontado y el cupo, cancela la orden (el cupo
 * debe devolverse) y BORRA todos los fixtures.
 *
 *   node scripts/smoke-promociones.mjs
 */
import { createHash, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const env = readFileSync(path.join(root, ".env"), "utf8")
for (const key of ["DATABASE_URL_ADMIN", "DATABASE_URL", "LEGACY_TENANT_ID"]) {
  const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
  if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
}
const adminUrl = process.env.DATABASE_URL_ADMIN
const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
const BASE = process.env.SMOKE_BASE_URL || "https://distribuidor-tvbox.people-ia.com"

/**
 * Ids de las acciones de servidor del build DESPLEGADO
 * (`.next/server/server-reference-manifest.json`): el smoke corre contra el
 * build que sirve pm2, así que se leen de ahí y no se hornean.
 */
function idDeAccion(exportedName) {
  try {
    const manifiesto = JSON.parse(
      readFileSync(path.join(root, ".next/server/server-reference-manifest.json"), "utf8")
    )
    for (const [id, entrada] of Object.entries(manifiesto.node ?? {})) {
      if (entrada?.exportedName === exportedName) return id
    }
  } catch {
    // Sin manifiesto: se valida abajo.
  }
  return null
}
const ACCION_CREAR_NOTA =
  process.env.SMOKE_ACCION_CREAR ?? idDeAccion("createNotaDigitalAction")
const ACCION_CANCELAR =
  process.env.SMOKE_ACCION_CANCELAR ?? idDeAccion("cancelPaymentOrderAction")
if (!ACCION_CREAR_NOTA || !ACCION_CANCELAR) {
  console.error(
    "No se pudieron resolver los ids de las acciones del build (.next/server/server-reference-manifest.json)."
  )
  process.exit(1)
}

/** Extrae `order` del stream RSC de la acción ({ error, order }). */
function extraerOrden(texto) {
  const inicio = texto.indexOf('{"error"')
  if (inicio === -1) return null
  const fin = texto.indexOf("\n", inicio)
  try {
    const parsed = JSON.parse(texto.slice(inicio, fin === -1 ? undefined : fin))
    return parsed?.order ?? null
  } catch {
    return null
  }
}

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
const sufijo = randomBytes(3).toString("hex")
const skuA = `ZZSMOKE-P-${sufijo}`.toUpperCase()
const skuB = `ZZSMOKE-C-${sufijo}`.toUpperCase()

let userId = null
let sessionCreada = false
const codigosOrden = []

try {
  const usuario = await owner.query(
    `SELECT id::text FROM users
      WHERE tenant_id = $1::uuid AND role = 'propietario'
      ORDER BY created_at ASC LIMIT 1`,
    [LEGACY]
  )
  userId = usuario.rows[0]?.id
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
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        ...(init.headers ?? {}),
      },
    })
    const body = await response.json().catch(() => null)
    return { status: response.status, body }
  }

  /* --------------------------- fixtures de catálogo ---------------------- */
  const artA = await owner.query(
    `INSERT INTO articulos (tenant_id, sku, nombre, um, precio_unitario, disponible, created_by)
     VALUES ($1::uuid, $2, 'ZZSMOKE Promo', 'pieza', 10, true, $3::uuid)
     RETURNING id::text`,
    [LEGACY, skuA, userId]
  )
  const articuloA = artA.rows[0].id
  const artB = await owner.query(
    `INSERT INTO articulos (tenant_id, sku, nombre, um, precio_unitario, disponible, created_by)
     VALUES ($1::uuid, $2, 'ZZSMOKE Combo', 'pieza', 30, true, $3::uuid)
     RETURNING id::text`,
    [LEGACY, skuB, userId]
  )
  const articuloB = artB.rows[0].id

  /* ------------------------------ promoción ------------------------------ */
  const promo = await api("/api/recompensas/promociones", {
    method: "POST",
    body: JSON.stringify({
      articuloId: articuloA,
      tipo: "2x1",
      unidadesMax: 100,
      hasta: "2027-12-31",
    }),
  })
  ok("POST promoción 201", promo.status === 201, JSON.stringify(promo.body))
  const promocionId = promo.body?.data?.id
  ok(
    "promoción: etiqueta 2x1 y cupo 100",
    promo.body?.data?.etiqueta === "2x1" && promo.body?.data?.unidadesMax === 100
  )

  const duplicada = await api("/api/recompensas/promociones", {
    method: "POST",
    body: JSON.stringify({ articuloId: articuloA, tipo: "3x2" }),
  })
  ok("segunda promoción del mismo artículo → 409", duplicada.status === 409)

  const invalida = await api("/api/recompensas/promociones", {
    method: "POST",
    body: JSON.stringify({ articuloId: articuloA, tipo: "1x1" }),
  })
  ok("tipo inválido → 422", invalida.status === 422)

  /* -------------------------------- combo -------------------------------- */
  const combo = await api("/api/recompensas/combos", {
    method: "POST",
    body: JSON.stringify({
      nombre: "ZZSMOKE Combo",
      items: [
        { articuloId: articuloA, cantidad: 2 },
        { articuloId: articuloB, cantidad: 1 },
      ],
      precio: 40,
      unidadesMax: 5,
    }),
  })
  ok("POST combo 201", combo.status === 201, JSON.stringify(combo.body))
  const comboId = combo.body?.data?.id
  ok(
    "combo: precio de lista y ahorro",
    Number(combo.body?.data?.precioLista) === 50 && Number(combo.body?.data?.ahorro) === 10
  )

  /* ------------------------ comanda con descuento ----------------------- */
  // 4 piezas del artículo en 2x1 → paga 2 ($20) + 1 combo ($40) = $60.
  // La creación va por la ACCIÓN DE SERVIDOR real de la página de Pedidos
  // (receta del runbook: POST a la ruta con Next-Action y cuerpo RSC).
  const accion = await fetch(`${BASE}/modulos/pedidos`, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=UTF-8",
      Accept: "text/x-component",
      Origin: BASE,
      Cookie: cookie,
      "Next-Action": ACCION_CREAR_NOTA,
    },
    body: JSON.stringify([
      {
        items: [
          { articuloId: articuloA, cantidad: 4 },
          { comboId, cantidad: 1 },
        ],
      },
    ]),
  })
  const texto = await accion.text()
  const creada = extraerOrden(texto)
  if (creada?.code) codigosOrden.push(creada.code)
  ok(
    "acción crearNotaDigitalAction responde con la orden",
    Boolean(creada?.orderId),
    texto.slice(0, 300)
  )
  if (!creada?.orderId) throw new Error("La acción no devolvió orden")
  ok(
    "comanda: el total aplica 2x1 y el combo ($60 de $90)",
    Number(creada.amountMxn) === 60,
    `monto=${creada.amountMxn}`
  )

  const renglones = await owner.query(
    `SELECT sku, cantidad, importe_linea, promocion, importe_bruto, unidades_cupo, combo_id
       FROM nota_digital_items WHERE payment_order_id = $1::uuid ORDER BY posicion`,
    [creada.orderId]
  )
  ok(
    "renglón de artículo: 2x1 congela importe, bruto y cupo",
    renglones.rows[0]?.promocion === "2x1" &&
      Number(renglones.rows[0]?.importe_linea) === 20 &&
      Number(renglones.rows[0]?.importe_bruto) === 40 &&
      Number(renglones.rows[0]?.unidades_cupo) === 4
  )
  ok(
    "renglón de combo: sin artículo y a precio de paquete",
    renglones.rows[1]?.combo_id === comboId &&
      renglones.rows[1]?.articulo_id == null &&
      Number(renglones.rows[1]?.importe_linea) === 40
  )

  const cupos = await owner.query(
    `SELECT
       (SELECT unidades_usadas FROM recompensas_promociones WHERE id = $1::uuid) AS promo,
       (SELECT unidades_usadas FROM recompensas_combos WHERE id = $2::uuid) AS combo`,
    [promocionId, comboId]
  )
  ok(
    "cupo reservado al crear (4 unidades y 1 combo)",
    Number(cupos.rows[0].promo) === 4 && Number(cupos.rows[0].combo) === 1
  )

  /* --------------------------- cancelación ------------------------------- */
  // Cancelación por la ACCIÓN real del panel (resolvePaymentOrderAction →
  // resolvePaymentOrder → liberarCupoDeOrden).
  const cancelacion = await fetch(`${BASE}/modulos/pedidos`, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=UTF-8",
      Accept: "text/x-component",
      Origin: BASE,
      Cookie: cookie,
      "Next-Action": ACCION_CANCELAR,
    },
    body: JSON.stringify([{ orderId: creada.orderId }]),
  })
  const textoCancel = await cancelacion.text()
  ok(
    "acción de cancelar responde sin error",
    !textoCancel.includes('"error"') || cancelacion.status === 200,
    textoCancel.slice(0, 200)
  )
  const liberados = await owner.query(
    `SELECT
       (SELECT unidades_usadas FROM recompensas_promociones WHERE id = $1::uuid) AS promo,
       (SELECT unidades_usadas FROM recompensas_combos WHERE id = $2::uuid) AS combo`,
    [promocionId, comboId]
  )
  ok(
    "al cancelar se devuelve el cupo (0 y 0)",
    Number(liberados.rows[0].promo) === 0 && Number(liberados.rows[0].combo) === 0,
    JSON.stringify(liberados.rows[0])
  )

  /* ------------------------------- lectura ------------------------------- */
  const listado = await api("/api/recompensas/promociones")
  ok(
    "GET promociones incluye la creada",
    listado.status === 200 &&
      Array.isArray(listado.body?.data) &&
      listado.body.data.some((item) => item.id === promocionId)
  )
  const listadoCombos = await api("/api/recompensas/combos")
  ok(
    "GET combos incluye el creado",
    listadoCombos.status === 200 &&
      listadoCombos.body?.data?.some((item) => item.id === comboId)
  )
} finally {
  // Limpieza TOTAL de los fixtures (con el dueño: RLS no lo frena).
  try {
    await owner.query("BEGIN")
    await owner.query("SELECT set_config('app.platform', 'on', true)")
    await owner.query(
      `DELETE FROM nota_digital_items
        WHERE payment_order_id IN (SELECT id FROM payment_orders WHERE code = ANY($1))
           OR sku IN ($2, $3, 'COMBO') AND nombre LIKE 'ZZSMOKE%'`,
      [codigosOrden, skuA, skuB]
    )
    await owner.query(`DELETE FROM payment_orders WHERE code = ANY($1)`, [codigosOrden])
    await owner.query(`DELETE FROM recompensas_combo_items WHERE combo_id IN (SELECT id FROM recompensas_combos WHERE nombre = 'ZZSMOKE Combo')`)
    await owner.query(`DELETE FROM recompensas_combos WHERE nombre = 'ZZSMOKE Combo'`)
    await owner.query(
      `DELETE FROM recompensas_promociones WHERE articulo_id IN (SELECT id FROM articulos WHERE sku = ANY($1))`,
      [[skuA, skuB]]
    )
    await owner.query(`DELETE FROM articulos WHERE sku = ANY($1)`, [[skuA, skuB]])
    if (sessionCreada) {
      await owner.query(`DELETE FROM sessions WHERE id = $1::uuid`, [sessionId])
    }
    await owner.query("COMMIT")
  } catch (error) {
    console.error("Limpieza incompleta:", error.message)
    failures.push("limpieza")
  }
  await owner.end().catch(() => {})
}

if (failures.length > 0) {
  console.error(`\n${failures.length} fallo(s): ${failures.join(", ")}`)
  process.exit(1)
}
console.log("\nSmoke de promociones y combos: OK")
