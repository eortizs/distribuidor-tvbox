#!/usr/bin/env node
/**
 * Verificación SQL de PROMOCIONES y COMBOS (bajo demanda; NO va en la cadena:
 * crea fixtures y un tenant temporal). Conecta con el ROL DE LA APP
 * (DATABASE_URL, speilink_app) dentro de transacciones con ROLLBACK y afirma:
 *
 *   1. UNA promoción por artículo (UNIQUE tenant+articulo) → 23505.
 *   2. CHECKs del par NxM, del cupo y de la vigencia → 23514.
 *   3. Combo: PK (combo_id, articulo_id) rechaza el artículo repetido (23505)
 *      y el renglón se puede REEMPLAZAR (DELETE concedido) mientras que la
 *      promoción y el combo NO se pueden borrar (42501).
 *   4. nota_digital_items: renglón con artículo XOR combo (23514), etiqueta
 *      de promoción con forma válida y su importe bruto (23514), y columnas
 *      nuevas presentes.
 *   5. RLS A/B: lo escrito bajo el tenant temporal es INVISIBLE desde el
 *      tenant legado (0 filas en las tres tablas nuevas).
 *
 * El tenant temporal (`zzverify-p-*`) lo crea el dueño (DATABASE_URL_ADMIN)
 * y lo elimina al terminar; todo lo demás queda en ROLLBACK.
 *
 *   node scripts/verify-promociones.mjs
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
const SLUG = `zzverify-p-${randomBytes(2).toString("hex")}`

const failures = []
function assertOk(nombre, condicion, detalle = "") {
  if (condicion) {
    console.log(`  ✓ ${nombre}`)
  } else {
    failures.push(`${nombre}${detalle ? ` — ${detalle}` : ""}`)
    console.error(`  ✗ ${nombre}${detalle ? ` — ${detalle}` : ""}`)
  }
}

/** Corre `sql` esperando fallo de Postgres con ese código (con savepoint). */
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

  const tenantA = crypto.randomUUID()
  await owner.query(
    `INSERT INTO tenants (id, slug, name, kind, modules, use_platform_mp_account)
     VALUES ($1, $2, $3, 'business', $4::text[], false)`,
    [tenantA, SLUG, "ZZVERIFY Promociones", ["core"]]
  )

  const sufijo = randomBytes(3).toString("hex")
  const userIdA = crypto.randomUUID()
  await owner.query(
    `INSERT INTO users (id, username, password_hash, role, tenant_id)
     VALUES ($1, $2, NULL, 'propietario', $3)`,
    [userIdA, `zzverify-p-${sufijo}@example.test`, tenantA]
  )

  const app = new Client({ connectionString: appUrl })
  await app.connect()

  try {
    await app.query("BEGIN")
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA])

    const articulo = await app.query(
      `INSERT INTO articulos (sku, nombre, um, precio_unitario, disponible)
       VALUES ('ZZVERIFY-P-1', 'ZZVERIFY Promocion', 'pza', 20, true)
       RETURNING id`
    )
    const articuloId = String(articulo.rows[0].id)
    const articulo2 = await app.query(
      `INSERT INTO articulos (sku, nombre, um, precio_unitario, disponible)
       VALUES ('ZZVERIFY-P-2', 'ZZVERIFY Combo', 'pza', 30, true)
       RETURNING id`
    )
    const articulo2Id = String(articulo2.rows[0].id)

    /* --------------------------- promociones ---------------------------- */
    const promo = await app.query(
      `INSERT INTO recompensas_promociones
         (articulo_id, lleva, paga, unidades_max, hasta, created_by, updated_by)
       VALUES ($1::uuid, 2, 1, 100, '2026-12-31', $2::uuid, $2::uuid)
       RETURNING id, unidades_usadas, version`,
      [articuloId, userIdA]
    )
    const promocionId = String(promo.rows[0].id)
    assertOk(
      "promoción: se crea con cupo y vigencia",
      Number(promo.rows[0].unidades_usadas) === 0 && Number(promo.rows[0].version) === 1
    )

    assertOk(
      "promoción: UNIQUE (tenant, articulo) rechaza la segunda (23505)",
      await esperaCodigo(
        app,
        "23505",
        `INSERT INTO recompensas_promociones (articulo_id, lleva, paga, created_by, updated_by)
         VALUES ($1::uuid, 3, 2, $2::uuid, $2::uuid)`,
        [articuloId, userIdA]
      )
    )

    assertOk(
      "promoción: paga >= lleva rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO recompensas_promociones (articulo_id, lleva, paga, created_by, updated_by)
         VALUES ($1::uuid, 2, 2, $2::uuid, $2::uuid)`,
        [articulo2Id, userIdA]
      )
    )

    assertOk(
      "promoción: cupo <= 0 rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO recompensas_promociones (articulo_id, lleva, paga, unidades_max, created_by, updated_by)
         VALUES ($1::uuid, 2, 1, 0, $2::uuid, $2::uuid)`,
        [articulo2Id, userIdA]
      )
    )

    assertOk(
      "promoción: vigencia invertida rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO recompensas_promociones
           (articulo_id, lleva, paga, desde, hasta, created_by, updated_by)
         VALUES ($1::uuid, 2, 1, '2026-12-31', '2026-12-01', $2::uuid, $2::uuid)`,
        [articulo2Id, userIdA]
      )
    )

    // El cupo se consume (UPDATE) y la fila NO se puede borrar.
    const consumo = await app.query(
      `UPDATE recompensas_promociones
          SET unidades_usadas = unidades_usadas + 6
        WHERE id = $1::uuid
        RETURNING unidades_usadas`,
      [promocionId]
    )
    assertOk(
      "promoción: el cupo se consume con UPDATE",
      Number(consumo.rows[0].unidades_usadas) === 6
    )
    assertOk(
      "promoción: DELETE revocado (42501)",
      await esperaCodigo(
        app,
        "42501",
        `DELETE FROM recompensas_promociones WHERE id = $1::uuid`,
        [promocionId]
      )
    )

    /* ------------------------------ combos ------------------------------ */
    const combo = await app.query(
      `INSERT INTO recompensas_combos (nombre, precio, unidades_max, created_by, updated_by)
       VALUES ('ZZVERIFY Combo', 45, 10, $1::uuid, $1::uuid)
       RETURNING id`,
      [userIdA]
    )
    const comboId = String(combo.rows[0].id)
    await app.query(
      `INSERT INTO recompensas_combo_items (combo_id, articulo_id, cantidad, posicion)
       VALUES ($1::uuid, $2::uuid, 2, 0)`,
      [comboId, articuloId]
    )
    assertOk(
      "combo: el artículo repetido rechaza (23505)",
      await esperaCodigo(
        app,
        "23505",
        `INSERT INTO recompensas_combo_items (combo_id, articulo_id, cantidad, posicion)
         VALUES ($1::uuid, $2::uuid, 1, 1)`,
        [comboId, articuloId]
      )
    )
    assertOk(
      "combo: cantidad <= 0 rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO recompensas_combo_items (combo_id, articulo_id, cantidad, posicion)
         VALUES ($1::uuid, $2::uuid, 0, 1)`,
        [comboId, articulo2Id]
      )
    )
    // Reemplazo de renglones (borrar + insertar): el DELETE SÍ está concedido.
    const borrado = await app.query(
      `DELETE FROM recompensas_combo_items WHERE combo_id = $1::uuid`,
      [comboId]
    )
    assertOk("combo: los renglones se reemplazan (DELETE)", (borrado.rowCount ?? 0) === 1)
    await app.query(
      `INSERT INTO recompensas_combo_items (combo_id, articulo_id, cantidad, posicion)
       VALUES ($1::uuid, $2::uuid, 1, 0)`,
      [comboId, articulo2Id]
    )
    assertOk(
      "combo: DELETE del combo revocado (42501)",
      await esperaCodigo(app, "42501", `DELETE FROM recompensas_combos WHERE id = $1::uuid`, [
        comboId,
      ])
    )

    /* ------------------------ nota_digital_items ------------------------ */
    const orden = await app.query(
      `INSERT INTO payment_orders
         (code, creator_user_id, amount_mxn, status, bank_name, bank_account, bank_holder, origin)
       VALUES ($1, $2::uuid, 20, 'pending', 'Banco', 'CLABE', 'Titular', 'nota')
       RETURNING id`,
      [`ZZP${sufijo.toUpperCase().slice(0, 2)}`, userIdA]
    )
    const orderId = String(orden.rows[0].id)

    const linea = await app.query(
      `INSERT INTO nota_digital_items
         (payment_order_id, articulo_id, sku, nombre, um, precio_unitario,
          cantidad, importe_linea, posicion, promocion, importe_bruto,
          unidades_bonificadas, unidades_cupo, promocion_id)
       VALUES ($1::uuid, $2::uuid, 'ZZVERIFY-P-1', 'ZZVERIFY Promocion', 'pza',
               20, 2, 20, 0, '2x1', 40, 1, 2, $3::uuid)
       RETURNING promocion, unidades_cupo`,
      [orderId, articuloId, promocionId]
    )
    assertOk(
      "nota: el renglón congela la promoción y el cupo consumido",
      linea.rows[0].promocion === "2x1" && Number(linea.rows[0].unidades_cupo) === 2
    )

    const lineaCombo = await app.query(
      `INSERT INTO nota_digital_items
         (payment_order_id, combo_id, sku, nombre, um, precio_unitario,
          cantidad, importe_linea, posicion, unidades_cupo)
       VALUES ($1::uuid, $2::uuid, 'COMBO', 'ZZVERIFY Combo', 'paquete',
               45, 1, 45, 1, 1)
       RETURNING id`,
      [orderId, comboId]
    )
    assertOk("nota: el renglón de combo se inserta sin artículo", Boolean(lineaCombo.rows[0]))

    assertOk(
      "nota: un renglón sin artículo NI combo rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO nota_digital_items
           (payment_order_id, sku, nombre, um, precio_unitario, cantidad, importe_linea, posicion)
         VALUES ($1::uuid, 'X', 'X', 'pza', 10, 1, 10, 2)`,
        [orderId]
      )
    )
    assertOk(
      "nota: un renglón con artículo Y combo rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO nota_digital_items
           (payment_order_id, articulo_id, combo_id, sku, nombre, um, precio_unitario,
            cantidad, importe_linea, posicion)
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'X', 'X', 'pza', 10, 1, 10, 2)`,
        [orderId, articuloId, comboId]
      )
    )
    assertOk(
      "nota: promoción sin importe bruto rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO nota_digital_items
           (payment_order_id, articulo_id, sku, nombre, um, precio_unitario,
            cantidad, importe_linea, posicion, promocion)
         VALUES ($1::uuid, $2::uuid, 'X', 'X', 'pza', 10, 1, 10, 2, '2x1')`,
        [orderId, articuloId]
      )
    )
    assertOk(
      "nota: etiqueta de promoción con forma inválida rechaza (23514)",
      await esperaCodigo(
        app,
        "23514",
        `INSERT INTO nota_digital_items
           (payment_order_id, articulo_id, sku, nombre, um, precio_unitario,
            cantidad, importe_linea, posicion, promocion, importe_bruto)
         VALUES ($1::uuid, $2::uuid, 'X', 'X', 'pza', 10, 1, 10, 2, 'dos por uno', 20)`,
        [orderId, articuloId]
      )
    )

    // Devolución de cupo (mismo SQL de liberarCupoDeOrden).
    const liberadas = await app.query(
      `UPDATE recompensas_promociones p
          SET unidades_usadas = GREATEST(0, p.unidades_usadas - x.unidades)
         FROM (
           SELECT promocion_id, SUM(unidades_cupo) AS unidades
             FROM nota_digital_items
            WHERE payment_order_id = $1::uuid
              AND promocion_id IS NOT NULL
              AND unidades_cupo > 0
            GROUP BY promocion_id
         ) x
        WHERE p.id = x.promocion_id
        RETURNING p.unidades_usadas`,
      [orderId]
    )
    assertOk(
      "nota: al cancelar se devuelve el cupo de la promoción",
      Number(liberadas.rows[0]?.unidades_usadas) === 4
    )

    /* ------------------------------ RLS A/B ----------------------------- */
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [LEGACY])
    const visibles = await app.query(
      `SELECT
         (SELECT count(*)::int FROM recompensas_promociones WHERE id = $1::uuid) AS promos,
         (SELECT count(*)::int FROM recompensas_combos WHERE id = $2::uuid) AS combos,
         (SELECT count(*)::int FROM recompensas_combo_items WHERE combo_id = $2::uuid) AS items`,
      [promocionId, comboId]
    )
    assertOk(
      "RLS: desde el tenant legado las filas del tenant temporal son invisibles",
      visibles.rows[0].promos === 0 &&
        visibles.rows[0].combos === 0 &&
        visibles.rows[0].items === 0
    )

    await app.query("ROLLBACK")
  } finally {
    await app.end().catch(() => {})
    await owner.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]).catch(() => {})
    await owner.end().catch(() => {})
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} verificación(es) fallaron:`)
    for (const fallo of failures) console.error(`  - ${fallo}`)
    process.exit(1)
  }
  console.log("\nVerificación de promociones y combos: OK")
}

main().catch((error) => {
  console.error("Error en verify-promociones:", error.message)
  process.exit(1)
})
