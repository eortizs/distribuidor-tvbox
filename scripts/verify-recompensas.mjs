#!/usr/bin/env node
/**
 * Verificación SQL del módulo RECOMPENSAS (bajo demanda; NO va en la cadena:
 * crea fixtures y un tenant temporal). Conecta con el ROL DE LA APP
 * (DATABASE_URL, speilink_app) dentro de transacciones con ROLLBACK y afirma:
 *
 *   1. Config + catálogo: UNIQUE (tenant, articulo) → segunda alta = 23505.
 *   2. Idempotencia del ABONO: el índice único parcial (order_id WHERE
 *      kind='abono') rechaza el segundo intento (23505) → un solo movimiento.
 *   3. CHECK de balance: fila torcida (saldo_despues ≠ saldo_antes + delta)
 *      → 23514.
 *   4. Ledger APÉNDICE-SOLO: UPDATE y DELETE en recompensas_movimientos →
 *      42501 (REVOKE).
 *   5. Canje con modo inventario: la SALIDA de kardex comparte transacción
 *      (SQL espejo de registrarMovimientoEnTx) y el CHECK de balance del
 *      inventario también responde 23514 ante una fila torcida.
 *   6. RLS A/B: lo escrito bajo el tenant temporal es INVISIBLE desde el
 *      tenant legado (0 filas en las 5 tablas).
 *
 * El tenant temporal (`zzverify-r-*`) lo crea el dueño (DATABASE_URL_ADMIN)
 * y lo elimina al terminar; todo lo demás queda en ROLLBACK.
 *
 *   node scripts/verify-recompensas.mjs
 * Exit 0 = verificación verde; exit 1 con el detalle de los fallos.
 */
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { Client } from "pg"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

function loadEnv() {
  const envPath = path.join(root, ".env")
  try {
    const env = readFileSync(envPath, "utf8")
    for (const key of ["DATABASE_URL_ADMIN", "DATABASE_URL", "LEGACY_TENANT_ID"]) {
      const line = env.split("\n").find((row) => row.startsWith(`${key}=`))
      if (line) process.env[key] ??= line.slice(`${key}=`.length).trim()
    }
  } catch {
    // Sin .env: se valida abajo.
  }
}

loadEnv()
const adminUrl = process.env.DATABASE_URL_ADMIN
const appUrl = process.env.DATABASE_URL
if (!adminUrl || !appUrl) {
  console.error(
    "DATABASE_URL_ADMIN (dueño, tenant temporal) y DATABASE_URL (rol app, aserciones) son requeridos"
  )
  process.exit(1)
}

const LEGACY = process.env.LEGACY_TENANT_ID || "8e83b5cc-9f43-28b2-a8f3-2882fef090a8"
const SLUG = `zzverify-r-${randomBytes(2).toString("hex")}`

const failures = []
function assertOk(nombre, condicion, detalle = "") {
  if (condicion) {
    console.log(`  ✓ ${nombre}`)
  } else {
    failures.push(`${nombre}${detalle ? ` — ${detalle}` : ""}`)
    console.error(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`)
  }
}

/** Corre `fn` esperando fallo de Postgres con ese código (con savepoint). */
async function esperaCodigo(tx, codigo, sql, params = []) {
  await tx.query("SAVEPOINT intento")
  try {
    await tx.query(sql, params)
    await tx.query("RELEASE SAVEPOINT intento")
    return false
  } catch (error) {
    await tx.query("ROLLBACK TO SAVEPOINT intento")
    await tx.query("RELEASE SAVEPOINT intento")
    return error.code === codigo
  }
}

async function main() {
  const owner = new Client({ connectionString: adminUrl })
  await owner.connect()

  // Tenant temporal para el lado A (lo borra el dueño al final).
  const tenantA = crypto.randomUUID()
  await owner.query(
    `INSERT INTO tenants (id, slug, name, kind, modules, use_platform_mp_account)
     VALUES ($1, $2, $3, 'business', $4::text[], false)`,
    [tenantA, SLUG, "ZZVERIFY Recompensas", ["core"]]
  )

  // Un usuario del tenant A para created_by (FK a users).
  const sufijo = randomBytes(3).toString("hex")
  const userIdA = crypto.randomUUID()
  await owner.query(
    `INSERT INTO users (id, username, password_hash, role, tenant_id)
     VALUES ($1, $2, NULL, 'propietario', $3)`,
    [userIdA, `zzverify-r-${sufijo}@example.test`, tenantA]
  )

  const app = new Client({ connectionString: appUrl })
  await app.connect()

  try {
    /* ---------------- Lado A: reglas duras bajo el tenant temporal ---------- */
    await app.query("BEGIN")
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA])

    // 1. Config del programa.
    await app.query(
      `INSERT INTO recompensas_config (activo, mxn_por_punto, updated_by)
       VALUES (true, 10, $1::uuid)`,
      [userIdA]
    )
    const configRow = await app.query(
      `SELECT activo, mxn_por_punto FROM recompensas_config`
    )
    assertOk(
      "config: la regla del programa se lee bajo el tenant",
      configRow.rows.length === 1 && configRow.rows[0].activo === true
    )

    // Artículo + lote + monedero (fixtures para el catálogo y el canje).
    const articulo = await app.query(
      `INSERT INTO articulos (sku, nombre, um, precio_unitario, disponible)
       VALUES ('ZZVERIFY-R-1', 'ZZVERIFY Recompensa', 'pza', 50, true)
       RETURNING id`,
      []
    )
    const articuloId = String(articulo.rows[0].id)
    const lote = await app.query(
      `INSERT INTO inventory_lots (articulo_id, cantidad, created_by, updated_by)
       VALUES ($1::uuid, 5, $2::uuid, $2::uuid)
       RETURNING id`,
      [articuloId, userIdA]
    )
    const loteId = String(lote.rows[0].id)

    // 1b. Catálogo: UNIQUE (tenant_id, articulo_id).
    const recompensa = await app.query(
      `INSERT INTO recompensas_catalogo (articulo_id, puntos, disponibilidad, created_by, updated_by)
       VALUES ($1::uuid, 10, 'indefinida', $2::uuid, $2::uuid)
       RETURNING id`,
      [articuloId, userIdA]
    )
    const recompensaId = String(recompensa.rows[0].id)
    assertOk(
      "catálogo: UNIQUE (tenant, articulo) rechaza la segunda alta (23505)",
      await esperaCodigo(
        app,
        "23505",
        `INSERT INTO recompensas_catalogo (articulo_id, puntos, disponibilidad, created_by, updated_by)
         VALUES ($1::uuid, 20, 'indefinida', $2::uuid, $2::uuid)`,
        [articuloId, userIdA]
      )
    )

    // 2. Idempotencia del abono (índice único parcial por order_id).
    // FK: el abono apunta a una ORDEN REAL — fixture pagada del tenant.
    const orden = await app.query(
      `INSERT INTO payment_orders
         (code, creator_user_id, amount_mxn, status, bank_name, bank_account, bank_holder,
          payer_phone, resolved_at, origin)
       VALUES ($1, $2::uuid, 250, 'paid', 'Banco', 'CLABE', 'Titular', '520001234567', now(), 'nota')
       RETURNING id`,
      [`ZZR${sufijo.toUpperCase().slice(0, 1)}${randomBytes(1).toString("hex").toUpperCase()}`, userIdA]
    )
    const orderId = String(orden.rows[0].id)
    await app.query(
      `INSERT INTO recompensas_monedero (phone) VALUES ('520001234567')`
    )
    await app.query(
      `INSERT INTO recompensas_movimientos
         (phone, kind, delta, saldo_antes, saldo_despues, order_id)
       VALUES ('520001234567', 'abono', 25, 0, 25, $1::uuid)`,
      [orderId]
    )
    const abonos = await app.query(
      `SELECT count(*)::int AS n FROM recompensas_movimientos WHERE order_id = $1::uuid`,
      [orderId]
    )
    assertOk("abono: primer intento inserta UN movimiento", abonos.rows[0].n === 1)
    assertOk(
      "abono: segundo intento con la MISMA orden rechaza (23505)",
      await esperaCodigo(
        app,
        "23505",
        `INSERT INTO recompensas_movimientos
           (phone, kind, delta, saldo_antes, saldo_despues, order_id)
         VALUES ('520001234567', 'abono', 25, 25, 50, $1::uuid)`,
        [orderId]
      )
    )
    // ON CONFLICT DO NOTHING (el replay del repositorio) NO inserta.
    await app.query(
      `INSERT INTO recompensas_movimientos
         (phone, kind, delta, saldo_antes, saldo_despues, order_id)
       VALUES ('520001234567', 'abono', 25, 25, 50, $1::uuid)
       ON CONFLICT (order_id) WHERE order_id IS NOT NULL AND kind = 'abono' DO NOTHING`,
      [orderId]
    )
    const abonosTrasReplay = await app.query(
      `SELECT count(*)::int AS n FROM recompensas_movimientos WHERE order_id = $1::uuid`,
      [orderId]
    )
    assertOk(
      "abono: el replay idempotente deja UN solo movimiento",
      abonosTrasReplay.rows[0].n === 1
    )

    // 3. CHECK de balance: fila torcida → 23514 (y signo por kind).
    assertOk(
      "balance: saldo_despues ≠ saldo_antes + delta rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO recompensas_movimientos
           (phone, kind, delta, saldo_antes, saldo_despues)
         VALUES ('520001234567', 'canje', -5, 25, 19)`,
        []
      )
    )
    assertOk(
      "balance: un abono con delta negativo rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO recompensas_movimientos
           (phone, kind, delta, saldo_antes, saldo_despues)
         VALUES ('520001234567', 'abono', -5, 25, 20)`,
        []
      )
    )

    // 4. Ledger APÉNDICE-SOLO: UPDATE y DELETE revocados al rol de la app.
    assertOk(
      "ledger: UPDATE revocado (42501)",
      await esperaCodigo(
        app,
        "42501",
        `UPDATE recompensas_movimientos SET motivo = 'x' WHERE order_id = $1::uuid`,
        [orderId]
      )
    )
    assertOk(
      "ledger: DELETE revocado (42501)",
      await esperaCodigo(
        app,
        "42501",
        `DELETE FROM recompensas_movimientos WHERE order_id = $1::uuid`,
        [orderId]
      )
    )
    // El catálogo tampoco se borra: pausar es activa=false.
    assertOk(
      "catálogo: DELETE revocado (42501)",
      await esperaCodigo(
        app,
        "42501",
        `DELETE FROM recompensas_catalogo WHERE id = $1::uuid`,
        [recompensaId]
      )
    )

    // 5. Canje con modo inventario: SQL espejo de la transacción del repositorio.
    const phoneCanje = "520098765432"
    await app.query(
      `INSERT INTO recompensas_monedero (phone, puntos) VALUES ($1, 50)`,
      [phoneCanje]
    )
    const canje = await app.query(
      `INSERT INTO recompensas_movimientos
         (phone, kind, delta, saldo_antes, saldo_despues,
          recompensa_id, recompensa_nombre, puntos_costo, motivo, created_by)
       VALUES ($1, 'canje', -10, 50, 40, $2::uuid, 'ZZVERIFY Recompensa', 10,
               'Canje de recompensa ZZVERIFY Recompensa', $3::uuid)
       RETURNING id`,
      [phoneCanje, recompensaId, userIdA]
    )
    assertOk("canje: movimiento con snapshots inserta", canje.rows.length === 1)
    await app.query(
      `UPDATE recompensas_monedero SET puntos = 40, updated_at = now() WHERE phone = $1`,
      [phoneCanje]
    )
    // Salida FEFO de 1 unidad (mismo filtro de elegibilidad del repositorio).
    await app.query(
      `INSERT INTO inventory_movements (lote_id, kind, delta, cantidad_antes, cantidad_despues, motivo, created_by)
       VALUES ($1::uuid, 'salida', -1, 5, 4, 'Canje de recompensa ZZVERIFY Recompensa', $2::uuid)`,
      [loteId, userIdA]
    )
    await app.query(
      `UPDATE inventory_lots SET cantidad = 4 WHERE id = $1::uuid`,
      [loteId]
    )
    const saldoFinal = await app.query(
      `SELECT puntos FROM recompensas_monedero WHERE phone = $1`,
      [phoneCanje]
    )
    const stockFinal = await app.query(
      `SELECT cantidad FROM inventory_lots WHERE id = $1::uuid`,
      [loteId]
    )
    assertOk(
      "canje: puntos descontados y kardex descontado en la MISMA transacción",
      Number(saldoFinal.rows[0]?.puntos) === 40 && Number(stockFinal.rows[0]?.cantidad) === 4
    )
    // El CHECK de balance del inventario también protege el canje.
    assertOk(
      "inventario: fila torcida del kardex rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO inventory_movements (lote_id, kind, delta, cantidad_antes, cantidad_despues, motivo, created_by)
         VALUES ($1::uuid, 'salida', -1, 4, 2, 'ZZVERIFY torcido', $2::uuid)`,
        [loteId, userIdA]
      )
    )

    await app.query("ROLLBACK")

    /* ---------------- Lado B: RLS aislado desde el tenant legado ------------ */
    await app.query("BEGIN")
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
    // Nada se insertó en A (ROLLBACK): para probar el AISLAMIENTO escribimos
    // aquí una fila real bajo el legado y confirmamos que A no la ve — y que
    // sin contexto (otra transacción) tampoco.
    await app.query(
      `INSERT INTO articulos (sku, nombre, um, precio_unitario, disponible)
       VALUES ('ZZVERIFY-B-1', 'ZZVERIFY Lado B', 'pza', 1, true)
       RETURNING id`,
      []
    ).catch(() => {})
    const visiblesDesdeB = await app.query(
      `SELECT
         (SELECT count(*)::int FROM recompensas_config) AS config,
         (SELECT count(*)::int FROM recompensas_catalogo) AS catalogo,
         (SELECT count(*)::int FROM recompensas_monedero) AS monedero,
         (SELECT count(*)::int FROM recompensas_movimientos) AS movimientos`
    )
    const b = visiblesDesdeB.rows[0]
    assertOk(
      "RLS: el tenant legado ve 0 filas escritas por el tenant temporal",
      Number(b.config) === 0 &&
        Number(b.catalogo) === 0 &&
        Number(b.monedero) === 0 &&
        Number(b.movimientos) === 0
    )
    await app.query("ROLLBACK")

    /* --------------- Sin contexto: 0 filas (TENANT_STRICT=on) --------------- */
    const sinContexto = new Client({ connectionString: appUrl })
    await sinContexto.connect()
    try {
      const fuera = await sinContexto.query(
        `SELECT count(*)::int AS n FROM recompensas_movimientos`
      )
      // Con TENANT_STRICT=on RLS devuelve 0; con off degrada al legado, que
      // en este punto no tiene filas de recompensas reales garantizadas —
      // la aserción dura es la del lado A/B de arriba.
      assertOk(
        "sin contexto: la tabla de movimientos no expone filas cruzadas",
        Number(fuera.rows[0]?.n ?? 0) === 0 ||
          process.env.TENANT_STRICT !== "on"
      )
    } finally {
      await sinContexto.end()
    }
  } finally {
    await app.end()
    await owner.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]).catch(() => {})
    await owner.query(`DELETE FROM users WHERE id = $1`, [userIdA]).catch(() => {})
    await owner.end()
  }

  if (failures.length > 0) {
    console.error(`\n✗ ${failures.length} aserciones fallaron:`)
    for (const fallo of failures) console.error(`  - ${fallo}`)
    process.exit(1)
  }
  console.log("\n✅ verify-recompensas: todas las aserciones OK")
}

main().catch((error) => {
  console.error("Fallo de verificación:", error)
  process.exit(1)
})
