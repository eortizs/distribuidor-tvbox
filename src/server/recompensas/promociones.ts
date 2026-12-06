import {
  ahorroDeCombo,
  dentroDeVigencia,
  esUuidPromocion,
  estadoPromocion,
  etiquetaPromocion,
  precioListaDeCombo,
  unidadesRestantes,
  COMBOS_MAX_POR_TENANT,
  PROMOCIONES_MAX_POR_TENANT,
  type Combo,
  type ComboInput,
  type ComboItem,
  type PromocionArticulo,
  type PromocionInput,
} from "@/lib/promociones"
import { hoyIsoCdmx } from "@/lib/inventario"
import { pool, withTransaction, type PoolClientLike } from "@/server/db"
import { AppError } from "@/server/umejson/types"

/*
 * Repositorio de PROMOCIONES (2x1/3x2 por artículo) y COMBOS del módulo
 * Recompensas. Todo corre bajo el contexto del TENANT (pool + RLS): el panel
 * por el guard del módulo, la venta (nota digital) dentro de la transacción
 * que crea la orden y el Asistente por su gate de visibilidad.
 *
 * REGLA del repo (la misma de recompensas/repository.ts): en consultas con
 * el helper p(v) => `$${params.push(v)}` NUNCA hacer params.push() manual, y
 * todo UPDATE cuyo resultado se consume lleva RETURNING.
 *
 * El CUPO (`unidades_usadas`) se RESERVA al crear la nota que lo aplica
 * (bloqueo de fila `FOR UPDATE` → dos ventas simultáneas se serializan) y se
 * DEVUELVE si la orden se cancela o se rechaza (`liberarCupoDeOrden`, que
 * llama `resolvePaymentOrder`). Nunca se sobre-descuento: si el cupo no
 * alcanza, las unidades sobrantes se cobran a precio de lista.
 */

const HOY = () => hoyIsoCdmx()

/* ------------------------------ promociones ------------------------------ */

const PROMOCION_COLUMNS = `p.id, p.articulo_id, p.lleva, p.paga,
  p.unidades_max, p.unidades_usadas,
  to_char(p.desde, 'YYYY-MM-DD') AS desde,
  to_char(p.hasta, 'YYYY-MM-DD') AS hasta,
  p.activa, p.version,
  a.sku, a.nombre, a.precio_unitario, a.status AS articulo_status`

function mapPromocion(row: Record<string, unknown>): PromocionArticulo {
  const lleva = Number(row.lleva ?? 2)
  const paga = Number(row.paga ?? 1)
  return {
    id: String(row.id),
    articuloId: String(row.articulo_id),
    sku: String(row.sku ?? ""),
    nombre: String(row.nombre ?? ""),
    precioUnitario: Number(row.precio_unitario ?? 0),
    articuloActivo: row.articulo_status === "active",
    lleva,
    paga,
    etiqueta: etiquetaPromocion(lleva, paga),
    unidadesMax: row.unidades_max == null ? null : Number(row.unidades_max),
    unidadesUsadas: Number(row.unidades_usadas ?? 0),
    desde: typeof row.desde === "string" && row.desde !== "" ? row.desde : null,
    hasta: typeof row.hasta === "string" && row.hasta !== "" ? row.hasta : null,
    activa: row.activa === true,
    version: Number(row.version) || 1,
  }
}

/** Promociones del tenant con el artículo resuelto (panel y Asistente). */
export async function listarPromociones(): Promise<{
  items: PromocionArticulo[]
  hoyIso: string
}> {
  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT ${PROMOCION_COLUMNS}
       FROM recompensas_promociones p
       JOIN articulos a ON a.id = p.articulo_id
      ORDER BY a.nombre ASC, p.id ASC
      LIMIT $1`,
    [PROMOCIONES_MAX_POR_TENANT]
  )
  return { items: rows.map(mapPromocion), hoyIso: HOY() }
}

function promocionNoEncontrada(): AppError {
  return new AppError(404, "promocion_no_encontrada", "La promoción no existe.")
}

function articuloNoEncontrado(): AppError {
  return new AppError(
    404,
    "articulo_no_encontrado",
    "El artículo no existe en el catálogo."
  )
}

function conflictoVersionPromocion(vigente: PromocionArticulo): AppError {
  return new AppError(
    409,
    "version_conflict",
    "La promoción cambió en otro dispositivo o pestaña. Recarga para ver la versión actual.",
    { promocion: vigente }
  )
}

async function promocionPorIdEnTx(
  client: PoolClientLike,
  id: string
): Promise<PromocionArticulo> {
  const { rows } = await client.query(
    `SELECT ${PROMOCION_COLUMNS}
       FROM recompensas_promociones p
       JOIN articulos a ON a.id = p.articulo_id
      WHERE p.id = $1::uuid`,
    [id]
  )
  if (rows.length === 0) throw promocionNoEncontrada()
  return mapPromocion(rows[0])
}

/** Advisory lock por tenant: serializa escrituras del mismo tenant. */
async function lockPorTenant(client: PoolClientLike): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended(COALESCE(current_setting('app.tenant_id', true), ''), 0)
     )`
  )
}

/**
 * Alta de promoción: UNA por artículo (UNIQUE tenant+articulo → 409
 * `articulo_ya_promocion`), artículo ACTIVO y tope por tenant con advisory
 * lock + count en la misma transacción.
 */
export async function crearPromocion(
  input: PromocionInput,
  userId: string
): Promise<PromocionArticulo> {
  const creada = await withTransaction(async (client) => {
    await lockPorTenant(client)

    const articulo = await client.query(
      `SELECT status FROM articulos WHERE id = $1::uuid`,
      [input.articuloId]
    )
    if (articulo.rows.length === 0) throw articuloNoEncontrado()
    if (articulo.rows[0].status !== "active") {
      throw new AppError(
        422,
        "articulo_archivado",
        "El artículo está archivado en el catálogo: restáuralo para poder promocionarlo."
      )
    }

    const count = await client.query(
      `SELECT count(*)::int AS count FROM recompensas_promociones`
    )
    if (Number(count.rows[0]?.count ?? 0) >= PROMOCIONES_MAX_POR_TENANT) {
      throw new AppError(
        422,
        "limite_promociones",
        `Llegaste al tope de ${PROMOCIONES_MAX_POR_TENANT} promociones. Pausa o quita alguna para crear otra.`,
        { limit: PROMOCIONES_MAX_POR_TENANT }
      )
    }

    const { rows } = await client.query(
      `INSERT INTO recompensas_promociones
         (articulo_id, lleva, paga, unidades_max, desde, hasta, activa,
          created_by, updated_by)
       VALUES ($1::uuid, $2, $3, $4, $5::date, $6::date, $7, $8::uuid, $8::uuid)
       ON CONFLICT (tenant_id, articulo_id) DO NOTHING
       RETURNING id`,
      [
        input.articuloId,
        input.lleva,
        input.paga,
        input.unidadesMax,
        input.desde,
        input.hasta,
        input.activa,
        userId,
      ]
    )
    if (rows.length === 0) {
      throw new AppError(
        409,
        "articulo_ya_promocion",
        "Ese artículo ya tiene una promoción: edítala en lugar de crear otra."
      )
    }
    return promocionPorIdEnTx(client, String(rows[0].id))
  })
  notificarCambio()
  return creada
}

/**
 * Edición completa de una promoción bajo compare-and-swap por `version`
 * (409 con la fila vigente si cambió). El cupo consumido NO se toca: es
 * historia de las ventas, no configuración.
 */
export async function actualizarPromocion(
  id: string,
  input: PromocionInput,
  versionEsperada: number,
  userId: string
): Promise<PromocionArticulo> {
  if (!esUuidPromocion(id)) throw promocionNoEncontrada()
  const actualizada = await withTransaction(async (client) => {
    await lockPorTenant(client)
    const vigente = await promocionPorIdEnTx(client, id)
    if (vigente.version !== versionEsperada) {
      throw conflictoVersionPromocion(vigente)
    }
    if (vigente.articuloId !== input.articuloId) {
      const articulo = await client.query(
        `SELECT status FROM articulos WHERE id = $1::uuid`,
        [input.articuloId]
      )
      if (articulo.rows.length === 0) throw articuloNoEncontrado()
      if (articulo.rows[0].status !== "active") {
        throw new AppError(
          422,
          "articulo_archivado",
          "El artículo nuevo está archivado en el catálogo."
        )
      }
      const duplicado = await client.query(
        `SELECT id FROM recompensas_promociones
          WHERE articulo_id = $1::uuid AND id <> $2::uuid`,
        [input.articuloId, id]
      )
      if (duplicado.rows.length > 0) {
        throw new AppError(
          409,
          "articulo_ya_promocion",
          "Ese artículo ya tiene una promoción."
        )
      }
    }
    const { rows } = await client.query(
      `UPDATE recompensas_promociones
          SET articulo_id = $2::uuid, lleva = $3, paga = $4,
              unidades_max = $5, desde = $6::date, hasta = $7::date, activa = $8,
              version = version + 1, updated_by = $9::uuid, updated_at = now()
        WHERE id = $1::uuid AND version = $10
        RETURNING id`,
      [
        id,
        input.articuloId,
        input.lleva,
        input.paga,
        input.unidadesMax,
        input.desde,
        input.hasta,
        input.activa,
        userId,
        versionEsperada,
      ]
    )
    if (rows.length === 0) {
      throw conflictoVersionPromocion(await promocionPorIdEnTx(client, id))
    }
    return promocionPorIdEnTx(client, id)
  })
  notificarCambio()
  return actualizada
}

/* --------------------------------- combos -------------------------------- */

const COMBO_COLUMNS = `c.id, c.nombre, c.descripcion, c.precio,
  c.unidades_max, c.unidades_usadas,
  to_char(c.desde, 'YYYY-MM-DD') AS desde,
  to_char(c.hasta, 'YYYY-MM-DD') AS hasta,
  c.activo, c.version`

const COMBO_ITEM_COLUMNS = `i.combo_id, i.articulo_id, i.cantidad, i.posicion,
  a.sku, a.nombre, a.um, a.precio_unitario, a.status AS articulo_status`

function mapComboItem(row: Record<string, unknown>): ComboItem {
  return {
    articuloId: String(row.articulo_id),
    sku: String(row.sku ?? ""),
    nombre: String(row.nombre ?? ""),
    um: String(row.um ?? ""),
    precioUnitario: Number(row.precio_unitario ?? 0),
    cantidad: Number(row.cantidad ?? 0),
    articuloActivo: row.articulo_status === "active",
  }
}

function mapCombo(
  row: Record<string, unknown>,
  items: ComboItem[]
): Combo {
  const precio = Number(row.precio ?? 0)
  const precioLista = precioListaDeCombo(items)
  return {
    id: String(row.id),
    nombre: String(row.nombre ?? ""),
    descripcion: row.descripcion == null ? null : String(row.descripcion),
    items,
    precio,
    precioLista,
    ahorro: ahorroDeCombo(precioLista, precio),
    unidadesMax: row.unidades_max == null ? null : Number(row.unidades_max),
    unidadesUsadas: Number(row.unidades_usadas ?? 0),
    desde: typeof row.desde === "string" && row.desde !== "" ? row.desde : null,
    hasta: typeof row.hasta === "string" && row.hasta !== "" ? row.hasta : null,
    activo: row.activo === true,
    version: Number(row.version) || 1,
  }
}

/** Combos del tenant con sus renglones y el ahorro frente a la lista. */
export async function listarCombos(): Promise<{ items: Combo[]; hoyIso: string }> {
  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT ${COMBO_COLUMNS}
       FROM recompensas_combos c
      ORDER BY c.nombre ASC, c.id ASC
      LIMIT $1`,
    [COMBOS_MAX_POR_TENANT]
  )
  if (rows.length === 0) return { items: [], hoyIso: HOY() }
  const ids = rows.map((row) => String(row.id))
  const items = await pool.query<Record<string, unknown>>(
    `SELECT ${COMBO_ITEM_COLUMNS}
       FROM recompensas_combo_items i
       JOIN articulos a ON a.id = i.articulo_id
      WHERE i.combo_id = ANY($1::uuid[])
      ORDER BY i.combo_id, i.posicion ASC`,
    [ids]
  )
  const porCombo = new Map<string, ComboItem[]>()
  for (const row of items.rows) {
    const comboId = String(row.combo_id)
    const lista = porCombo.get(comboId) ?? []
    lista.push(mapComboItem(row))
    porCombo.set(comboId, lista)
  }
  return {
    items: rows.map((row) =>
      mapCombo(row, porCombo.get(String(row.id)) ?? [])
    ),
    hoyIso: HOY(),
  }
}

function comboNoEncontrado(): AppError {
  return new AppError(404, "combo_no_encontrado", "El combo no existe.")
}

function conflictoVersionCombo(vigente: Combo): AppError {
  return new AppError(
    409,
    "version_conflict",
    "El combo cambió en otro dispositivo o pestaña. Recarga para ver la versión actual.",
    { combo: vigente }
  )
}

async function comboPorIdEnTx(
  client: PoolClientLike,
  id: string
): Promise<Combo> {
  const { rows } = await client.query(
    `SELECT ${COMBO_COLUMNS} FROM recompensas_combos c WHERE c.id = $1::uuid`,
    [id]
  )
  if (rows.length === 0) throw comboNoEncontrado()
  const items = await client.query(
    `SELECT ${COMBO_ITEM_COLUMNS}
       FROM recompensas_combo_items i
       JOIN articulos a ON a.id = i.articulo_id
      WHERE i.combo_id = $1::uuid
      ORDER BY i.posicion ASC`,
    [id]
  )
  return mapCombo(rows[0], items.rows.map(mapComboItem))
}

/** Todos los artículos del combo deben existir y estar ACTIVOS. */
async function validarArticulosDeComboEnTx(
  client: PoolClientLike,
  items: { articuloId: string }[]
): Promise<void> {
  const ids = items.map((item) => item.articuloId)
  const { rows } = await client.query(
    `SELECT id::text, status FROM articulos WHERE id = ANY($1::uuid[])`,
    [ids]
  )
  const porId = new Map(rows.map((row) => [String(row.id), String(row.status)]))
  for (const id of ids) {
    if (!porId.has(id)) throw articuloNoEncontrado()
  }
  const archivados = ids.filter((id) => porId.get(id) !== "active")
  if (archivados.length > 0) {
    throw new AppError(
      422,
      "articulo_archivado",
      "Uno de los artículos del combo está archivado en el catálogo: restáuralo o quítalo del combo."
    )
  }
}

async function insertarItemsDeComboEnTx(
  client: PoolClientLike,
  comboId: string,
  items: { articuloId: string; cantidad: number }[]
): Promise<void> {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    await client.query(
      `INSERT INTO recompensas_combo_items (combo_id, articulo_id, cantidad, posicion)
       VALUES ($1::uuid, $2::uuid, $3, $4)`,
      [comboId, item.articuloId, item.cantidad, index]
    )
  }
}

/** Alta de combo: artículos activos, tope por tenant y renglones en la misma transacción. */
export async function crearCombo(
  input: ComboInput,
  userId: string
): Promise<Combo> {
  const creado = await withTransaction(async (client) => {
    await lockPorTenant(client)
    await validarArticulosDeComboEnTx(client, input.items)

    const count = await client.query(
      `SELECT count(*)::int AS count FROM recompensas_combos`
    )
    if (Number(count.rows[0]?.count ?? 0) >= COMBOS_MAX_POR_TENANT) {
      throw new AppError(
        422,
        "limite_combos",
        `Llegaste al tope de ${COMBOS_MAX_POR_TENANT} combos. Pausa o quita alguno para crear otro.`,
        { limit: COMBOS_MAX_POR_TENANT }
      )
    }

    const { rows } = await client.query(
      `INSERT INTO recompensas_combos
         (nombre, descripcion, precio, unidades_max, desde, hasta, activo,
          created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, $8::uuid, $8::uuid)
       RETURNING id`,
      [
        input.nombre,
        input.descripcion,
        input.precio,
        input.unidadesMax,
        input.desde,
        input.hasta,
        input.activo,
        userId,
      ]
    )
    const id = String(rows[0].id)
    await insertarItemsDeComboEnTx(client, id, input.items)
    return comboPorIdEnTx(client, id)
  })
  notificarCambio()
  return creado
}

/**
 * Edición completa de un combo bajo compare-and-swap por `version`; los
 * renglones se REEMPLAZAN (borrar + insertar) en la misma transacción.
 */
export async function actualizarCombo(
  id: string,
  input: ComboInput,
  versionEsperada: number,
  userId: string
): Promise<Combo> {
  if (!esUuidPromocion(id)) throw comboNoEncontrado()
  const actualizado = await withTransaction(async (client) => {
    await lockPorTenant(client)
    const vigente = await comboPorIdEnTx(client, id)
    if (vigente.version !== versionEsperada) {
      throw conflictoVersionCombo(vigente)
    }
    await validarArticulosDeComboEnTx(client, input.items)
    const { rows } = await client.query(
      `UPDATE recompensas_combos
          SET nombre = $2, descripcion = $3, precio = $4, unidades_max = $5,
              desde = $6::date, hasta = $7::date, activo = $8,
              version = version + 1, updated_by = $9::uuid, updated_at = now()
        WHERE id = $1::uuid AND version = $10
        RETURNING id`,
      [
        id,
        input.nombre,
        input.descripcion,
        input.precio,
        input.unidadesMax,
        input.desde,
        input.hasta,
        input.activo,
        userId,
        versionEsperada,
      ]
    )
    if (rows.length === 0) {
      throw conflictoVersionCombo(await comboPorIdEnTx(client, id))
    }
    await client.query(`DELETE FROM recompensas_combo_items WHERE combo_id = $1::uuid`, [
      id,
    ])
    await insertarItemsDeComboEnTx(client, id, input.items)
    return comboPorIdEnTx(client, id)
  })
  notificarCambio()
  return actualizado
}

/* ------------------------- venta: lectura y cupos ------------------------- */

/** Promoción aplicable a un artículo en una venta (ya con el cupo restante). */
export interface PromocionVigente {
  id: string
  lleva: number
  paga: number
  unidadesRestantes: number | null
}

/**
 * Promociones APLICABLES de los artículos de una comanda, con las filas
 * BLOQUEADAS (`FOR UPDATE`) para que dos ventas simultáneas sobre el mismo
 * cupo se serialicen. Solo devuelve las que están activas, dentro de su
 * vigencia y con cupo disponible; el resto simplemente no aplica.
 */
export async function promocionesAplicablesEnTx(
  client: PoolClientLike,
  articuloIds: string[]
): Promise<Map<string, PromocionVigente>> {
  const mapa = new Map<string, PromocionVigente>()
  if (articuloIds.length === 0) return mapa
  const { rows } = await client.query(
    `SELECT p.id, p.articulo_id, p.lleva, p.paga, p.unidades_max, p.unidades_usadas,
            to_char(p.desde, 'YYYY-MM-DD') AS desde,
            to_char(p.hasta, 'YYYY-MM-DD') AS hasta,
            p.activa
       FROM recompensas_promociones p
      WHERE p.articulo_id = ANY($1::uuid[]) AND p.activa
      FOR UPDATE OF p`,
    [articuloIds]
  )
  const hoy = HOY()
  for (const row of rows) {
    const promo = {
      activa: row.activa === true,
      desde: typeof row.desde === "string" && row.desde !== "" ? row.desde : null,
      hasta: typeof row.hasta === "string" && row.hasta !== "" ? row.hasta : null,
      unidadesMax: row.unidades_max == null ? null : Number(row.unidades_max),
      unidadesUsadas: Number(row.unidades_usadas ?? 0),
    }
    if (!dentroDeVigencia(promo, hoy)) continue
    const restantes = unidadesRestantes(promo)
    if (restantes !== null && restantes <= 0) continue
    mapa.set(String(row.articulo_id), {
      id: String(row.id),
      lleva: Number(row.lleva),
      paga: Number(row.paga),
      unidadesRestantes: restantes,
    })
  }
  return mapa
}

/** Combo listo para venderse (fila bloqueada y renglones resueltos). */
export interface ComboVigente {
  id: string
  nombre: string
  precio: number
  unidadesRestantes: number | null
  items: ComboItem[]
}

/**
 * Combo APLICABLE en una venta, con la fila BLOQUEADA. Lanza 422 si el combo
 * no existe, está pausado, fuera de vigencia, sin cupo o con un artículo
 * archivado: un combo no tiene «precio de lista» al que caer, así que la
 * venta se detiene con un mensaje claro en vez de inventar un importe.
 */
export async function comboAplicableEnTx(
  client: PoolClientLike,
  comboId: string,
  cantidad: number
): Promise<ComboVigente> {
  const { rows } = await client.query(
    `SELECT ${COMBO_COLUMNS}
       FROM recompensas_combos c
      WHERE c.id = $1::uuid
      FOR UPDATE OF c`,
    [comboId]
  )
  if (rows.length === 0) throw comboNoEncontrado()
  const items = await client.query(
    `SELECT ${COMBO_ITEM_COLUMNS}
       FROM recompensas_combo_items i
       JOIN articulos a ON a.id = i.articulo_id
      WHERE i.combo_id = $1::uuid
      ORDER BY i.posicion ASC`,
    [comboId]
  )
  const combo = mapCombo(rows[0], items.rows.map(mapComboItem))
  const estado = estadoPromocion(
    {
      activa: combo.activo,
      desde: combo.desde,
      hasta: combo.hasta,
      unidadesMax: combo.unidadesMax,
      unidadesUsadas: combo.unidadesUsadas,
    },
    { hoyIso: HOY(), articuloActivo: combo.items.every((item) => item.articuloActivo) }
  )
  if (!estado.disponible) {
    throw new AppError(
      422,
      estado.motivo === "cupo_agotado" ? "combo_sin_cupo" : "combo_no_disponible",
      estado.motivo === "cupo_agotado"
        ? `El combo «${combo.nombre}» ya agotó su cupo de unidades.`
        : estado.motivo === "pausada"
          ? `El combo «${combo.nombre}» está pausado.`
          : estado.motivo === "fuera_de_vigencia"
            ? `El combo «${combo.nombre}» está fuera de su vigencia.`
            : `El combo «${combo.nombre}» tiene un artículo archivado en el catálogo.`
    )
  }
  if (
    estado.unidadesRestantes !== null &&
    cantidad > estado.unidadesRestantes + 1e-9
  ) {
    throw new AppError(
      422,
      "combo_sin_cupo",
      `Solo quedan ${estado.unidadesRestantes} unidades del combo «${combo.nombre}».`,
      { disponibles: estado.unidadesRestantes }
    )
  }
  return {
    id: combo.id,
    nombre: combo.nombre,
    precio: combo.precio,
    unidadesRestantes: estado.unidadesRestantes,
    items: combo.items,
  }
}

/** Consume cupo de una promoción (dentro de la transacción de la venta). */
export async function consumirCupoPromocionEnTx(
  client: PoolClientLike,
  promocionId: string,
  unidades: number
): Promise<void> {
  if (!(unidades > 0)) return
  await client.query(
    `UPDATE recompensas_promociones
        SET unidades_usadas = unidades_usadas + $2
      WHERE id = $1::uuid
      RETURNING id`,
    [promocionId, unidades]
  )
}

/** Consume cupo de un combo (dentro de la transacción de la venta). */
export async function consumirCupoComboEnTx(
  client: PoolClientLike,
  comboId: string,
  unidades: number
): Promise<void> {
  if (!(unidades > 0)) return
  await client.query(
    `UPDATE recompensas_combos
        SET unidades_usadas = unidades_usadas + $2
      WHERE id = $1::uuid
      RETURNING id`,
    [comboId, unidades]
  )
}

/**
 * DEVUELVE al cupo las unidades que reservó una orden que se canceló o se
 * rechazó. La llama `resolvePaymentOrder` (el claim atómico de la orden
 * garantiza que corre UNA sola vez por orden) y es idempotente frente a
 * carreras: el `GREATEST(0, …)` nunca deja el cupo negativo.
 */
export async function liberarCupoDeOrden(orderId: string): Promise<void> {
  if (!esUuidPromocion(orderId)) return
  await withTransaction(async (client) => {
    await client.query(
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
        RETURNING p.id`,
      [orderId]
    )
    await client.query(
      `UPDATE recompensas_combos c
          SET unidades_usadas = GREATEST(0, c.unidades_usadas - x.unidades)
         FROM (
           SELECT combo_id, SUM(unidades_cupo) AS unidades
             FROM nota_digital_items
            WHERE payment_order_id = $1::uuid
              AND combo_id IS NOT NULL
              AND unidades_cupo > 0
            GROUP BY combo_id
         ) x
        WHERE c.id = x.combo_id
        RETURNING c.id`,
      [orderId]
    )
  })
  notificarCambio()
}

/* -------------------------------- helpers -------------------------------- */

/** Tiempo real: otras pestañas/dispositivos refrescan el módulo en vivo. */
function notificarCambio(): void {
  import("@/server/realtime/bus")
    .then(({ publishRealtimeDetached }) =>
      publishRealtimeDetached({ kind: "recompensas" })
    )
    .catch(() => undefined)
}
