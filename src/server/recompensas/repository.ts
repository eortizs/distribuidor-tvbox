import {
  calcularPuntos,
  baseAcreditacion,
  esUuidRecompensa,
  normalizarTelefonoMonedero,
  estadoDisponibilidad,
  RECOMPENSAS_MAX_CATALOGO,
  RECOMPENSAS_SALDO_MAX,
  type AjusteInput,
  type ConfigInput,
  type RecompensaCatalogo,
  type RecompensasConfig,
  type RecompensaInput,
  type DisponibilidadRecompensa,
} from "@/lib/recompensas"
import { hoyIsoCdmx } from "@/lib/inventario"
import { patronBusqueda } from "@/lib/articulos"
import { canonicalWhatsAppDigits } from "@/server/whatsapp/config"
import { pool, withTransaction, type PoolClientLike } from "@/server/db"
import { AppError } from "@/server/umejson/types"
import { registrarMovimientoEnTx } from "@/server/inventario/repository"
import type { PaymentOrder } from "@/server/links-pago/repository"

/*
 * Repositorio de RECOMPENSAS (puntos del negocio ligados a Pedidos). Todo
 * corre bajo el contexto del TENANT (pool + RLS): el disparo de acreditación
 * llega bajo runWithTenant del tenant de la orden, el interceptor del socket
 * bajo el tenant de su sesión y las rutas del panel bajo el guard del
 * módulo. Un teléfono ajeno de otro tenant es invisible, igual que en
 * lealtad.
 *
 * REGLA del repo: en consultas con el helper p(v) => `$${params.push(v)}`
 * NUNCA hacer params.push() manual — un parámetro sin placeholder falla en
 * BD y un `.catch(() => null)` lo disfraza de lista vacía (bug real de
 * listNotaOrders). El ledger de movimientos es APÉNDICE-SOLO (REVOKE
 * UPDATE/DELETE): toda corrección es un movimiento `ajuste`.
 */

/* ------------------------------- config ----------------------------------- */

function mapConfig(row: Record<string, unknown>): RecompensasConfig {
  return {
    activo: row.activo === true,
    mxnPorPunto: Number(row.mxn_por_punto ?? 10),
    version: Number(row.version) || 1,
    updatedAt:
      row.updated_at == null ? null : new Date(row.updated_at as string).toISOString(),
  }
}

/** Regla del programa (null = SIN fila = apagado; sin retroactividad). */
export async function obtenerConfig(): Promise<RecompensasConfig | null> {
  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT activo, mxn_por_punto, version, updated_at
       FROM recompensas_config`
  )
  return rows[0] ? mapConfig(rows[0]) : null
}

/** Config vigente o null, para respuestas 409 del compare-and-swap. */
async function configVigenteEnTx(
  client: PoolClientLike
): Promise<RecompensasConfig | null> {
  const { rows } = await client.query(
    `SELECT activo, mxn_por_punto, version, updated_at
       FROM recompensas_config
      FOR UPDATE`
  )
  return rows[0] ? mapConfig(rows[0]) : null
}

/**
 * Guarda la regla del programa bajo compare-and-swap por `version` (la
 * conocida del panel; null = primera creación). La fila ausente se crea con
 * el mismo lock por tenant que serializa a los escritores del tenant.
 */
export async function guardarConfig(
  input: ConfigInput,
  userId: string,
  versionEsperada: number | null
): Promise<RecompensasConfig> {
  return withTransaction(async (client) => {
    await lockPorTenant(client)
    const vigente = await configVigenteEnTx(client)
    if (!vigente) {
      const { rows } = await client.query(
        `INSERT INTO recompensas_config (activo, mxn_por_punto, updated_by)
         VALUES ($1, $2, $3::uuid)
         RETURNING activo, mxn_por_punto, version, updated_at`,
        [input.activo, input.mxnPorPunto, userId]
      )
      return mapConfig(rows[0])
    }
    if (versionEsperada === null || vigente.version !== versionEsperada) {
      throw conflictoVersionConfig(vigente)
    }
    const { rows } = await client.query(
      `UPDATE recompensas_config
          SET activo = $1, mxn_por_punto = $2, version = version + 1,
              updated_by = $3::uuid, updated_at = now()
        RETURNING activo, mxn_por_punto, version, updated_at`,
      [input.activo, input.mxnPorPunto, userId]
    )
    return mapConfig(rows[0])
  })
}

function conflictoVersionConfig(vigente: RecompensasConfig): AppError {
  return new AppError(
    409,
    "version_conflict",
    "La regla del programa cambió en otro dispositivo o pestaña. Recarga para ver la versión actual.",
    { config: vigente }
  )
}

/* ----------------------------- exclusiones -------------------------------- */

export interface ExclusionLista {
  articuloId: string
  sku: string
  nombre: string
  createdAt: string
}

/** Artículos que NO acumulan (con sku/nombre para la lista del panel). */
export async function listarExclusiones(): Promise<ExclusionLista[]> {
  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT e.articulo_id, a.sku, a.nombre, e.created_at
       FROM recompensas_exclusiones e
       JOIN articulos a ON a.id = e.articulo_id
      ORDER BY a.nombre ASC`
  )
  return rows.map((row) => ({
    articuloId: String(row.articulo_id),
    sku: String(row.sku ?? ""),
    nombre: String(row.nombre ?? ""),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at ?? ""),
  }))
}

/** Excluye un artículo (deja de acumular). Idempotente. */
export async function agregarExclusion(
  articuloId: string,
  userId: string
): Promise<void> {
  if (!esUuidRecompensa(articuloId)) throw articuloNoEncontrado()
  await withTransaction(async (client) => {
    const articulo = await client.query(
      `SELECT id FROM articulos WHERE id = $1::uuid`,
      [articuloId]
    )
    if (articulo.rows.length === 0) throw articuloNoEncontrado()
    await client.query(
      `INSERT INTO recompensas_exclusiones (articulo_id, created_by)
       VALUES ($1::uuid, $2::uuid)
       ON CONFLICT (tenant_id, articulo_id) DO NOTHING`,
      [articuloId, userId]
    )
  })
  notificarCambio()
}

/** Vuelve a incluir un artículo (acumula de nuevo). El borrado ES la operación. */
export async function quitarExclusion(articuloId: string): Promise<void> {
  if (!esUuidRecompensa(articuloId)) throw articuloNoEncontrado()
  await pool.query(
    `DELETE FROM recompensas_exclusiones WHERE articulo_id = $1::uuid`,
    [articuloId]
  )
  notificarCambio()
}

/* ------------------------------- catálogo --------------------------------- */

const RECOMPENSA_COLUMNS = `c.id, c.articulo_id, c.puntos, c.disponibilidad,
  to_char(c.desde, 'YYYY-MM-DD') AS desde,
  to_char(c.hasta, 'YYYY-MM-DD') AS hasta,
  c.activa, c.version, c.created_at, c.updated_at,
  a.sku, a.nombre, a.precio_unitario, a.status AS articulo_status`

/**
 * Stock ELEGIBLE por artículo (la misma regla del canje y del estado de
 * disponibilidad): lotes con cantidad > 0, sin dañados y sin vencidos a hoy
 * (CDMX). Solo artículos ACTIVOS del catálogo aportan stock.
 */
const STOCK_ELEGIBLE_JOIN = `LEFT JOIN (
    SELECT l.articulo_id, SUM(l.cantidad) AS stock
      FROM inventory_lots l
      JOIN articulos sa ON sa.id = l.articulo_id
     WHERE l.cantidad > 0
       AND l.condicion <> 'danado'
       AND (l.caducidad IS NULL OR l.caducidad >= $1::date)
       AND sa.status = 'active'
     GROUP BY l.articulo_id
   ) s ON s.articulo_id = c.articulo_id`

function mapRecompensa(row: Record<string, unknown>): RecompensaCatalogo {
  return {
    id: String(row.id),
    articuloId: String(row.articulo_id),
    sku: String(row.sku ?? ""),
    nombre: String(row.nombre ?? ""),
    precioUnitario: Number(row.precio_unitario ?? 0),
    articuloActivo: row.articulo_status === "active",
    puntos: Number(row.puntos ?? 0),
    disponibilidad: String(row.disponibilidad) as DisponibilidadRecompensa,
    desde: typeof row.desde === "string" && row.desde !== "" ? row.desde : null,
    hasta: typeof row.hasta === "string" && row.hasta !== "" ? row.hasta : null,
    activa: row.activa === true,
    version: Number(row.version) || 1,
    stock: row.stock == null ? 0 : Number(row.stock),
  }
}

/**
 * Catálogo del tenant con stock elegible resuelto EN LA CONSULTA. `q`
 * filtra por nombre/SKU del artículo (2+ caracteres, ILIKE escapado).
 */
export async function listarCatalogo(filtros: { q?: string } = {}): Promise<{
  items: RecompensaCatalogo[]
  hoyIso: string
}> {
  const hoy = hoyIsoCdmx()
  const condiciones: string[] = []
  const params: unknown[] = [hoy]
  const p = (valor: unknown): string => `$${params.push(valor)}`

  const termino = typeof filtros.q === "string" ? filtros.q.trim() : ""
  if (termino.length >= 2) {
    const patron = p(patronBusqueda(termino))
    condiciones.push(`(a.nombre ILIKE ${patron} OR a.sku ILIKE ${patron})`)
  }

  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT ${RECOMPENSA_COLUMNS}, COALESCE(s.stock, 0) AS stock
       FROM recompensas_catalogo c
       JOIN articulos a ON a.id = c.articulo_id
       ${STOCK_ELEGIBLE_JOIN}
      ${condiciones.length > 0 ? `WHERE ${condiciones.join(" AND ")}` : ""}
      ORDER BY a.nombre ASC, c.id ASC
      LIMIT ${p(RECOMPENSAS_MAX_CATALOGO)}`,
    params
  )
  return { items: rows.map(mapRecompensa), hoyIso: hoy }
}

function recompensaNoEncontrada(): AppError {
  return new AppError(404, "recompensa_no_encontrada", "La recompensa no existe.")
}

function articuloNoEncontrado(): AppError {
  return new AppError(
    404,
    "articulo_no_encontrado",
    "El artículo no existe en el catálogo."
  )
}

function conflictoVersionRecompensa(vigente: RecompensaCatalogo): AppError {
  return new AppError(
    409,
    "version_conflict",
    "La recompensa cambió en otro dispositivo o pestaña. Recarga para ver la versión actual.",
    { recompensa: vigente }
  )
}

/**
 * Alta de recompensa: UNA por artículo (UNIQUE tenant+articulo → 409
 * `articulo_ya_canjeable`), artículo ACTIVO y tope de catálogo con advisory
 * lock + count en la misma transacción.
 */
export async function crearRecompensa(
  input: RecompensaInput,
  userId: string
): Promise<RecompensaCatalogo> {
  const creado = await withTransaction(async (client) => {
    await lockPorTenant(client)

    const articulo = await client.query(
      `SELECT id, sku, nombre, precio_unitario, status FROM articulos WHERE id = $1::uuid`,
      [input.articuloId]
    )
    if (articulo.rows.length === 0) throw articuloNoEncontrado()
    if (articulo.rows[0].status !== "active") {
      throw new AppError(
        422,
        "articulo_archivado",
        "El artículo está archivado en el catálogo: restáuralo para poder canjearlo."
      )
    }

    const count = await client.query(
      `SELECT count(*)::int AS count FROM recompensas_catalogo`
    )
    if (Number(count.rows[0]?.count ?? 0) >= RECOMPENSAS_MAX_CATALOGO) {
      throw new AppError(
        422,
        "limite_catalogo",
        `Llegaste al tope de ${RECOMPENSAS_MAX_CATALOGO} recompensas del catálogo. Pausa o elimina alguna para crear otra.`,
        { limit: RECOMPENSAS_MAX_CATALOGO }
      )
    }

    const { rows } = await client.query(
      `INSERT INTO recompensas_catalogo
         (articulo_id, puntos, disponibilidad, desde, hasta, activa, created_by, updated_by)
       VALUES ($1::uuid, $2, $3, $4::date, $5::date, $6, $7::uuid, $7::uuid)
       ON CONFLICT (tenant_id, articulo_id) DO NOTHING
       RETURNING id`,
      [
        input.articuloId,
        input.puntos,
        input.disponibilidad,
        input.desde,
        input.hasta,
        input.activa,
        userId,
      ]
    )
    if (rows.length === 0) {
      throw new AppError(
        409,
        "articulo_ya_canjeable",
        "Ese artículo ya tiene una recompensa en el catálogo: edítala en lugar de crear otra."
      )
    }
    return recompensaPorIdEnTx(client, String(rows[0].id))
  })
  notificarCambio()
  return creado
}

async function recompensaPorIdEnTx(
  client: PoolClientLike,
  id: string
): Promise<RecompensaCatalogo> {
  const { rows } = await client.query(
    `SELECT ${RECOMPENSA_COLUMNS}, COALESCE(s.stock, 0) AS stock
       FROM recompensas_catalogo c
       JOIN articulos a ON a.id = c.articulo_id
       ${STOCK_ELEGIBLE_JOIN}
      WHERE c.id = $2::uuid`,
    [hoyIsoCdmx(), id]
  )
  if (rows.length === 0) throw recompensaNoEncontrada()
  return mapRecompensa(rows[0])
}

/**
 * Edición completa de una recompensa bajo compare-and-swap por `version`
 * (409 con la fila vigente si cambió). La fila debe existir (404 sin
 * oráculo para ids ajenos: RLS los vuelve invisibles).
 */
export async function actualizarRecompensa(
  id: string,
  input: RecompensaInput,
  versionEsperada: number,
  userId: string
): Promise<RecompensaCatalogo> {
  if (!esUuidRecompensa(id)) throw recompensaNoEncontrada()
  const actualizado = await withTransaction(async (client) => {
    await lockPorTenant(client)
    const vigente = await recompensaPorIdEnTx(client, id)
    if (vigente.version !== versionEsperada) {
      throw conflictoVersionRecompensa(vigente)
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
        `SELECT id FROM recompensas_catalogo WHERE articulo_id = $1::uuid AND id <> $2::uuid`,
        [input.articuloId, id]
      )
      if (duplicado.rows.length > 0) {
        throw new AppError(
          409,
          "articulo_ya_canjeable",
          "Ese artículo ya tiene una recompensa en el catálogo."
        )
      }
    }
    const { rows } = await client.query(
      `UPDATE recompensas_catalogo
          SET articulo_id = $2::uuid, puntos = $3, disponibilidad = $4,
              desde = $5::date, hasta = $6::date, activa = $7,
              version = version + 1, updated_by = $8::uuid, updated_at = now()
        WHERE id = $1::uuid AND version = $9
        RETURNING id`,
      [
        id,
        input.articuloId,
        input.puntos,
        input.disponibilidad,
        input.desde,
        input.hasta,
        input.activa,
        userId,
        versionEsperada,
      ]
    )
    if (rows.length === 0) {
      const nuevo = await recompensaPorIdEnTx(client, id)
      throw conflictoVersionRecompensa(nuevo)
    }
    return recompensaPorIdEnTx(client, id)
  })
  notificarCambio()
  return actualizado
}

/* ------------------------------ acreditación ------------------------------- */

export interface AcreditacionResultado {
  puntos: number
  saldo: number
}

/**
 * Abono de puntos por una NOTA pagada. NUNCA lanza (el llamador es el
 * camino del ticket): fallo de programa apagado → null; fallo de
 * infraestructura → null tras loguear (el servicio lo envuelve).
 *
 * Idempotencia DURA: el índice único parcial `(order_id) WHERE
 * kind='abono'` + ON CONFLICT DO NOTHING + re-lectura — las tres vías de
 * confirmación y cualquier reintento producen UN solo abono.
 */
export async function acreditarPuntosDeOrden(
  order: Pick<PaymentOrder, "id" | "code" | "payerPhone" | "amountMxn">
): Promise<AcreditacionResultado | null> {
  const config = await obtenerConfig()
  if (!config || !config.activo) return null
  if (!order.payerPhone) return null
  const phone = normalizarTelefonoMonedero(order.payerPhone)
  if (!phone) return null

  // Replay barato: la orden ya abonó (tres vías de confirmación + reintentos).
  const existente = await abonoDeOrdenEnTx(pool, order.id)
  if (existente) return existente

  // Base: renglones NO excluidos, tope al monto depositado; sin renglones → monto.
  const { rows: baseRows } = await pool.query<{ base: string }>(
    `SELECT COALESCE(SUM(i.importe_linea), 0) AS base
       FROM nota_digital_items i
      WHERE i.payment_order_id = $1::uuid
        AND NOT EXISTS (SELECT 1 FROM recompensas_exclusiones e
                         WHERE e.articulo_id = i.articulo_id)`,
    [order.id]
  )
  const base = baseAcreditacion(Number(baseRows[0]?.base ?? 0), order.amountMxn)
  const puntos = calcularPuntos(base, config.mxnPorPunto)
  const saldoActual = await saldoDeTelefono(pool, phone)
  if (puntos <= 0) return { puntos: 0, saldo: saldoActual }

  return withTransaction(async (client) => {
    await lockMonedero(client, phone)
    // Monedero: crear si falta y bloquear (el lock serializa abono/canje/ajuste).
    await client.query(
      `INSERT INTO recompensas_monedero (phone) VALUES ($1)
       ON CONFLICT (tenant_id, phone) DO NOTHING`,
      [phone]
    )
    const { rows: walletRows } = await client.query(
      `SELECT puntos FROM recompensas_monedero WHERE phone = $1 FOR UPDATE`,
      [phone]
    )
    const saldoAntes = Number(walletRows[0]?.puntos ?? 0)
    const saldoDespues = saldoAntes + puntos
    if (saldoDespues > RECOMPENSAS_SALDO_MAX) {
      throw new AppError(
        422,
        "saldo_limite",
        "El monedero superaría el tope de puntos."
      )
    }
    const insertado = await client.query(
      `INSERT INTO recompensas_movimientos
         (phone, kind, delta, saldo_antes, saldo_despues, order_id, motivo)
       VALUES ($1, 'abono', $2, $3, $4, $5::uuid, $6)
       ON CONFLICT (order_id) WHERE order_id IS NOT NULL AND kind = 'abono' DO NOTHING
       RETURNING id, saldo_despues`,
      [
        phone,
        puntos,
        saldoAntes,
        saldoDespues,
        order.id,
        `Compra ${order.code}`,
      ]
    )
    if (insertado.rows.length === 0) {
      // Carrera: otra vía confirmó primero — el abono ya existe.
      const replay = await abonoDeOrdenEnTx(client, order.id)
      if (replay) return replay
      throw new AppError(409, "abono_en_conflicto", "El abono quedó en conflicto.")
    }
    await client.query(
      `UPDATE recompensas_monedero
          SET puntos = $2, updated_at = now()
        WHERE phone = $1`,
      [phone, Number(insertado.rows[0].saldo_despues)]
    )
    return { puntos, saldo: Number(insertado.rows[0].saldo_despues) }
  })
}

/** Abono ya registrado para una orden (replay de idempotencia). */
async function abonoDeOrdenEnTx(
  client: PoolClientLike | typeof pool,
  orderId: string
): Promise<AcreditacionResultado | null> {
  const { rows } = await client.query(
    `SELECT delta, saldo_despues
       FROM recompensas_movimientos
      WHERE order_id = $1::uuid AND kind = 'abono'
      LIMIT 1`,
    [orderId]
  )
  if (rows.length === 0) return null
  return { puntos: Number(rows[0].delta), saldo: Number(rows[0].saldo_despues) }
}

/** Abono del ledger de una orden (para el ticket y el panel). */
export async function abonoDeOrden(
  orderId: string
): Promise<AcreditacionResultado | null> {
  return abonoDeOrdenEnTx(pool, orderId)
}

/* -------------------------------- saldos ---------------------------------- */

interface MonederoFila {
  phone: string
  puntos: number
  updatedAt: string | null
}

async function saldoDeTelefono(
  client: PoolClientLike | typeof pool,
  phone: string
): Promise<number> {
  const { rows } = await client.query(
    `SELECT puntos FROM recompensas_monedero WHERE phone = $1`,
    [phone]
  )
  return Number(rows[0]?.puntos ?? 0)
}

function mapMonedero(row: Record<string, unknown>): MonederoFila {
  return {
    phone: String(row.phone),
    puntos: Number(row.puntos ?? 0),
    updatedAt:
      row.updated_at == null ? null : new Date(row.updated_at as string).toISOString(),
  }
}

export interface SaldoRecompensas {
  phone: string
  puntos: number
  updatedAt: string | null
  ultimoMovimiento: {
    kind: string
    delta: number
    saldoDespues: number
    motivo: string | null
    recompensaNombre: string | null
    createdAt: string
  } | null
}

/** Saldo + último movimiento de un teléfono (null = sin monedero). */
export async function consultarSaldo(
  phoneRaw: string
): Promise<SaldoRecompensas | null> {
  const phone = normalizarTelefonoMonedero(phoneRaw)
  if (!phone) return null
  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT phone, puntos, updated_at
       FROM recompensas_monedero
      WHERE phone = $1`,
    [phone]
  )
  if (rows.length === 0) return null
  const wallet = mapMonedero(rows[0])
  const { rows: movRows } = await pool.query<Record<string, unknown>>(
    `SELECT kind, delta, saldo_despues, motivo, recompensa_nombre, created_at
       FROM recompensas_movimientos
      WHERE phone = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [phone]
  )
  const ultimo = movRows[0]
  return {
    phone: wallet.phone,
    puntos: wallet.puntos,
    updatedAt: wallet.updatedAt,
    ultimoMovimiento: ultimo
      ? {
          kind: String(ultimo.kind),
          delta: Number(ultimo.delta),
          saldoDespues: Number(ultimo.saldo_despues),
          motivo: ultimo.motivo == null ? null : String(ultimo.motivo),
          recompensaNombre:
            ultimo.recompensa_nombre == null ? null : String(ultimo.recompensa_nombre),
          createdAt:
            ultimo.created_at instanceof Date
              ? ultimo.created_at.toISOString()
              : String(ultimo.created_at ?? ""),
        }
      : null,
  }
}

/** ¿El teléfono es miembro del Plan de Lealtad (para el filtro del canal)? */
async function esMiembroLealtad(phone: string): Promise<boolean> {
  const canonical = canonicalWhatsAppDigits(phone)
  const { rows } = await pool.query(
    `SELECT 1 FROM loyalty_members WHERE phone = ANY($1) LIMIT 1`,
    [canonical === phone ? [phone] : [phone, canonical]]
  )
  return rows.length > 0
}

/* ------------------------- listado de clientes ----------------------------- */

export interface ClienteRecompensas {
  phone: string
  puntos: number
  nombre: string | null
  lealtadStatus: string | null
  updatedAt: string | null
}

export interface ListadoClientes {
  clientes: ClienteRecompensas[]
  total: number
  page: number
  pageSize: number
}

export const CLIENTES_PAGE_SIZE_DEFAULT = 30
export const CLIENTES_PAGE_SIZE_MAX = 200

/**
 * Monederos del tenant con nombre y estado resueltos en TS:
 * `loyalty_members.name` → `payer_name` de la última orden pagada del
 * teléfono → null. La búsqueda compara contra variantes canónicas del
 * teléfono (el mismo criterio que phoneVariants de lealtad) y contra el
 * nombre resuelto: como el nombre se resuelve en TS, el filtro con `q`
 * corre sobre el padrón completo (tope) y pagina en memoria.
 */
export async function listarClientes(
  filtros: { q?: string; page?: number; pageSize?: number } = {}
): Promise<ListadoClientes> {
  const page = Math.max(1, Math.floor(Number(filtros.page) || 1))
  const pageSize = Math.min(
    CLIENTES_PAGE_SIZE_MAX,
    Math.max(1, Math.floor(Number(filtros.pageSize) || CLIENTES_PAGE_SIZE_DEFAULT))
  )
  const termino = typeof filtros.q === "string" ? filtros.q.trim() : ""
  const conBusqueda = termino.length >= 2

  const params: unknown[] = []
  const p = (valor: unknown): string => `$${params.push(valor)}`
  const padron = conBusqueda ? CLIENTES_PADRON_MAX : pageSize

  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT m.phone, m.puntos, m.updated_at${conBusqueda ? "" : ", count(*) OVER() AS total"}
       FROM recompensas_monedero m
      ORDER BY m.updated_at DESC, m.phone ASC
      LIMIT ${p(padron)}${conBusqueda ? "" : ` OFFSET ${p((page - 1) * pageSize)}`}`,
    params
  )
  const totalSql = Number(rows[0]?.total ?? 0)
  const clientes = rows.map((row) => ({
    phone: String(row.phone),
    puntos: Number(row.puntos ?? 0),
    nombre: null as string | null,
    lealtadStatus: null as string | null,
    updatedAt:
      row.updated_at == null ? null : new Date(row.updated_at as string).toISOString(),
  }))

  if (clientes.length === 0) {
    return { clientes: [], total: totalSql, page, pageSize }
  }

  await resolverIdentidades(clientes)

  if (!conBusqueda) {
    return { clientes, total: totalSql, page, pageSize }
  }

  let filtrados = clientes
  if (conBusqueda) {
    const digitos = termino.replace(/[^\d]/g, "")
    const canonical = canonicalWhatsAppDigits(digitos)
    const telefonoEn = (cliente: ClienteRecompensas): boolean =>
      cliente.phone.includes(digitos) ||
      (canonical !== "" && cliente.phone.includes(canonical))
    const aguja = termino
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
    filtrados = clientes.filter(
      (cliente) =>
        telefonoEn(cliente) ||
        (cliente.nombre ?? "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .includes(aguja)
    )
  }

  const total = filtrados.length
  const inicio = (page - 1) * pageSize
  return {
    clientes: filtrados.slice(inicio, inicio + pageSize),
    total,
    page,
    pageSize,
  }
}

/**
 * Tope del padrón en memoria: los monederos crecen con clientes reales y el
 * listado/búsqueda no necesita más (con búsqueda se resuelven nombres sobre
 * este recorte).
 */
const CLIENTES_PADRON_MAX = 2000

/** Nombres (lealtad → payer_name) y estados de lealtad, en lote. */
async function resolverIdentidades(
  clientes: ClienteRecompensas[]
): Promise<void> {
  const phones = clientes.map((cliente) => cliente.phone)
  const [lealtad, pagadas] = await Promise.all([
    pool
      .query<Record<string, unknown>>(
        `SELECT phone, name, status
           FROM loyalty_members
          WHERE phone = ANY($1)`,
        [phones]
      )
      .catch(() => ({ rows: [] as Record<string, unknown>[] })),
    pool
      .query<Record<string, unknown>>(
        `SELECT DISTINCT ON (payer_phone)
                payer_phone, payer_name
           FROM payment_orders
          WHERE payer_phone = ANY($1) AND status = 'paid' AND payer_name IS NOT NULL
          ORDER BY payer_phone, resolved_at DESC NULLS LAST, created_at DESC`,
        [phones]
      )
      .catch(() => ({ rows: [] as Record<string, unknown>[] })),
  ])
  const lealtadPorTelefono = new Map(
    lealtad.rows.map((row) => [String(row.phone), row])
  )
  const nombrePorTelefono = new Map(
    pagadas.rows.map((row) => [String(row.payer_phone), String(row.payer_name)])
  )
  for (const cliente of clientes) {
    const member = lealtadPorTelefono.get(cliente.phone)
    if (member) {
      cliente.lealtadStatus = String(member.status)
      const nombre = member.name == null ? null : String(member.name).trim()
      if (nombre) cliente.nombre = nombre
    }
    if (!cliente.nombre) {
      const payerName = nombrePorTelefono.get(cliente.phone)
      if (payerName && payerName.trim()) cliente.nombre = payerName.trim()
    }
  }
}

/* ------------------------------ movimientos -------------------------------- */

export interface MovimientoRecompensas {
  id: string
  phone: string
  kind: string
  delta: number
  saldoAntes: number
  saldoDespues: number
  orderId: string | null
  recompensaNombre: string | null
  puntosCosto: number | null
  motivo: string | null
  createdAt: string
}

const MOVIMIENTOS_PAGE_SIZE_DEFAULT = 30
const MOVIMIENTOS_PAGE_SIZE_MAX = 200

/** Kardex de puntos de un teléfono (o de todo el tenant), paginado. */
export async function listarMovimientos(
  filtros: { phone?: string; page?: number; pageSize?: number } = {}
): Promise<{ movimientos: MovimientoRecompensas[]; total: number }> {
  const condiciones: string[] = []
  const params: unknown[] = []
  const p = (valor: unknown): string => `$${params.push(valor)}`

  if (filtros.phone !== undefined) {
    const phone = normalizarTelefonoMonedero(filtros.phone)
    if (!phone) return { movimientos: [], total: 0 }
    condiciones.push(`m.phone = ${p(phone)}`)
  }

  const page = Math.max(1, Math.floor(Number(filtros.page) || 1))
  const pageSize = Math.min(
    MOVIMIENTOS_PAGE_SIZE_MAX,
    Math.max(1, Math.floor(Number(filtros.pageSize) || MOVIMIENTOS_PAGE_SIZE_DEFAULT))
  )

  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT m.id, m.phone, m.kind, m.delta, m.saldo_antes, m.saldo_despues,
            m.order_id, m.recompensa_nombre, m.puntos_costo, m.motivo, m.created_at,
            count(*) OVER() AS total
       FROM recompensas_movimientos m
      ${condiciones.length > 0 ? `WHERE ${condiciones.join(" AND ")}` : ""}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ${p(pageSize)} OFFSET ${p((page - 1) * pageSize)}`,
    params
  )
  return {
    movimientos: rows.map(mapMovimiento),
    total: Number(rows[0]?.total ?? 0),
  }
}

function mapMovimiento(row: Record<string, unknown>): MovimientoRecompensas {
  return {
    id: String(row.id),
    phone: String(row.phone),
    kind: String(row.kind),
    delta: Number(row.delta),
    saldoAntes: Number(row.saldo_antes),
    saldoDespues: Number(row.saldo_despues),
    orderId: row.order_id == null ? null : String(row.order_id),
    recompensaNombre:
      row.recompensa_nombre == null ? null : String(row.recompensa_nombre),
    puntosCosto:
      row.puntos_costo == null ? null : Number(row.puntos_costo),
    motivo: row.motivo == null ? null : String(row.motivo),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at ?? ""),
  }
}

/* --------------------------------- canje ----------------------------------- */

export interface CanjeResultado {
  movimiento: MovimientoRecompensas
  saldo: number
}

/**
 * Canje EN MOSTRADOR de una recompensa por 1 unidad, en UNA transacción:
 * lock del monedero → recompensa vigente (activa, artículo activo,
 * disponibilidad) → saldo suficiente → movimiento `canje` con snapshots →
 * monedero → si el modo es `inventario`, SALIDA FEFO de 1 unidad vía el
 * núcleo compartido del kardex (registrarMovimientoEnTx); sin stock → 422
 * y ROLLBACK total (jamás puntos sin kardex ni al revés).
 */
export async function canjearRecompensa(input: {
  phone: string
  recompensaId: string
  userId: string
}): Promise<CanjeResultado> {
  const phone = normalizarTelefonoMonedero(input.phone)
  if (!phone) {
    throw new AppError(422, "telefono_invalido", "El teléfono del cliente no tiene una forma válida.")
  }
  if (!esUuidRecompensa(input.recompensaId)) throw recompensaNoEncontrada()

  const resultado = await withTransaction(async (client) => {
    await lockMonedero(client, phone)
    await client.query(
      `INSERT INTO recompensas_monedero (phone) VALUES ($1)
       ON CONFLICT (tenant_id, phone) DO NOTHING`,
      [phone]
    )
    const { rows: walletRows } = await client.query(
      `SELECT puntos FROM recompensas_monedero WHERE phone = $1 FOR UPDATE`,
      [phone]
    )
    const saldoAntes = Number(walletRows[0]?.puntos ?? 0)

    const { rows: recRows } = await client.query(
      `SELECT c.id, c.articulo_id, c.puntos, c.disponibilidad,
              to_char(c.desde, 'YYYY-MM-DD') AS desde,
              to_char(c.hasta, 'YYYY-MM-DD') AS hasta,
              c.activa, c.version,
              a.nombre, a.status AS articulo_status,
              COALESCE(s.stock, 0) AS stock
         FROM recompensas_catalogo c
         JOIN articulos a ON a.id = c.articulo_id
         LEFT JOIN (
           SELECT l.articulo_id, SUM(l.cantidad) AS stock
             FROM inventory_lots l
             JOIN articulos sa ON sa.id = l.articulo_id
            WHERE l.cantidad > 0 AND l.condicion <> 'danado'
              AND (l.caducidad IS NULL OR l.caducidad >= $2::date)
              AND sa.status = 'active'
            GROUP BY l.articulo_id
         ) s ON s.articulo_id = c.articulo_id
        WHERE c.id = $1::uuid
        FOR UPDATE OF c`,
      [input.recompensaId, hoyIsoCdmx()]
    )
    if (recRows.length === 0) throw recompensaNoEncontrada()
    const recompensa = {
      id: String(recRows[0].id),
      articuloId: String(recRows[0].articulo_id),
      nombre: String(recRows[0].nombre ?? ""),
      puntos: Number(recRows[0].puntos ?? 0),
      disponibilidad: String(recRows[0].disponibilidad) as DisponibilidadRecompensa,
      desde: typeof recRows[0].desde === "string" && recRows[0].desde !== "" ? recRows[0].desde : null,
      hasta: typeof recRows[0].hasta === "string" && recRows[0].hasta !== "" ? recRows[0].hasta : null,
      activa: recRows[0].activa === true,
      version: Number(recRows[0].version) || 1,
    }
    const estado = estadoDisponibilidad(recompensa, {
      hoyIso: hoyIsoCdmx(),
      stock: Number(recRows[0].stock ?? 0),
      articuloActivo: recRows[0].articulo_status === "active",
    })
    if (!estado.disponible) {
      throw new AppError(
        422,
        estado.motivo === "sin_stock" ? "sin_stock" : "no_disponible",
        textoMotivoCanje(estado.motivo)
      )
    }
    if (saldoAntes < recompensa.puntos) {
      throw new AppError(
        422,
        "saldo_insuficiente",
        `El cliente tiene ${saldoAntes.toLocaleString("es-MX")} puntos y la recompensa cuesta ${recompensa.puntos.toLocaleString("es-MX")}.`,
        { saldo: saldoAntes, puntos: recompensa.puntos }
      )
    }

    const saldoDespues = saldoAntes - recompensa.puntos
    const { rows: movRows } = await client.query(
      `INSERT INTO recompensas_movimientos
         (phone, kind, delta, saldo_antes, saldo_despues,
          recompensa_id, recompensa_nombre, puntos_costo, motivo, created_by)
       VALUES ($1, 'canje', $2, $3, $4, $5::uuid, $6, $2, $7, $8::uuid)
       RETURNING id, saldo_despues`,
      [
        phone,
        -recompensa.puntos,
        saldoAntes,
        saldoDespues,
        recompensa.id,
        recompensa.nombre,
        `Canje de recompensa ${recompensa.nombre}`,
        input.userId,
      ]
    )
    const movId = String(movRows[0].id)
    const saldoFinal = Number(movRows[0].saldo_despues)
    await client.query(
      `UPDATE recompensas_monedero
          SET puntos = $2, updated_at = now()
        WHERE phone = $1`,
      [phone, saldoFinal]
    )

    // Modo inventario: SALIDA FEFO de 1 unidad (caducidad más próxima
    // primero, sin dañados ni vencidos). Sin lote elegible → 422 y rollback:
    // el canje entero (puntos + kardex) se revierte.
    if (recompensa.disponibilidad === "inventario") {
      const lote = await client.query(
        `SELECT l.id
           FROM inventory_lots l
          WHERE l.articulo_id = $1::uuid
            AND l.cantidad > 0
            AND l.condicion <> 'danado'
            AND (l.caducidad IS NULL OR l.caducidad >= $2::date)
          ORDER BY l.caducidad ASC NULLS LAST, l.created_at ASC
          LIMIT 1
          FOR UPDATE OF l`,
        [recompensa.articuloId, hoyIsoCdmx()]
      )
      if (lote.rows.length === 0) {
        throw new AppError(
          422,
          "sin_stock",
          "Ya no hay unidades elegibles en inventario para esta recompensa."
        )
      }
      await registrarMovimientoEnTx(
        client,
        String(lote.rows[0].id),
        { kind: "salida", cantidad: 1, motivo: `Canje de recompensa ${recompensa.nombre}` },
        input.userId
      )
    }

    const { rows: refrescadas } = await client.query(
      `SELECT m.id, m.phone, m.kind, m.delta, m.saldo_antes, m.saldo_despues,
              m.order_id, m.recompensa_nombre, m.puntos_costo, m.motivo, m.created_at
         FROM recompensas_movimientos m
        WHERE m.id = $1::uuid`,
      [movId]
    )
    return { movimiento: mapMovimiento(refrescadas[0]), saldo: saldoFinal }
  })
  notificarCambio()
  return resultado
}

/** Texto visible del motivo por el que un canje no procede. */
function textoMotivoCanje(motivo: string): string {
  switch (motivo) {
    case "pausada":
      return "La recompensa está pausada."
    case "articulo_archivado":
      return "El artículo de la recompensa está archivado en el catálogo."
    case "sin_stock":
      return "La recompensa está agotada."
    case "fuera_de_fecha":
      return "La recompensa está fuera de su vigencia."
    default:
      return "La recompensa no está disponible."
  }
}

/* ------------------------------ ajuste manual ------------------------------ */

/**
 * Ajuste manual de puntos (solo propietario en la API): delta ± con motivo
 * obligatorio, movimiento `ajuste` + monedero en UNA transacción. El CHECK
 * de saldo no negativo de la tabla es la red final (422 si el débito baja de 0).
 */
export async function ajustarPuntos(
  input: AjusteInput,
  userId: string
): Promise<CanjeResultado> {
  const resultado = await withTransaction(async (client) => {
    await lockMonedero(client, input.phone)
    await client.query(
      `INSERT INTO recompensas_monedero (phone) VALUES ($1)
       ON CONFLICT (tenant_id, phone) DO NOTHING`,
      [input.phone]
    )
    const { rows: walletRows } = await client.query(
      `SELECT puntos FROM recompensas_monedero WHERE phone = $1 FOR UPDATE`,
      [input.phone]
    )
    const saldoAntes = Number(walletRows[0]?.puntos ?? 0)
    const saldoDespues = saldoAntes + input.delta
    if (saldoDespues < 0 || saldoDespues > RECOMPENSAS_SALDO_MAX) {
      throw new AppError(
        422,
        "saldo_limite",
        saldoDespues < 0
          ? `El ajuste dejaría el saldo en ${saldoDespues}: no puede ser negativo.`
          : "El ajuste superaría el tope de puntos del monedero.",
        { saldo: saldoAntes }
      )
    }
    const { rows: movRows } = await client.query(
      `INSERT INTO recompensas_movimientos
         (phone, kind, delta, saldo_antes, saldo_despues, motivo, created_by)
       VALUES ($1, 'ajuste', $2, $3, $4, $5, $6::uuid)
       RETURNING id, saldo_despues`,
      [input.phone, input.delta, saldoAntes, saldoDespues, input.motivo, userId]
    )
    const movId = String(movRows[0].id)
    const saldoFinal = Number(movRows[0].saldo_despues)
    await client.query(
      `UPDATE recompensas_monedero
          SET puntos = $2, updated_at = now()
        WHERE phone = $1`,
      [input.phone, saldoFinal]
    )
    const { rows: refrescadas } = await client.query(
      `SELECT m.id, m.phone, m.kind, m.delta, m.saldo_antes, m.saldo_despues,
              m.order_id, m.recompensa_nombre, m.puntos_costo, m.motivo, m.created_at
         FROM recompensas_movimientos m
        WHERE m.id = $1::uuid`,
      [movId]
    )
    return { movimiento: mapMovimiento(refrescadas[0]), saldo: saldoFinal }
  })
  notificarCambio()
  return resultado
}

/* -------------------------------- helpers ---------------------------------- */

/** Advisory lock por tenant: serializa escrituras del mismo tenant. */
async function lockPorTenant(client: PoolClientLike): Promise<void> {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended(COALESCE(current_setting('app.tenant_id', true), ''), 0)
     )`
  )
}

/** Advisory lock por (tenant, teléfono): serializa abono/canje/ajuste. */
async function lockMonedero(client: PoolClientLike, phone: string): Promise<void> {
  const tenant = await client.query(
    `SELECT current_setting('app.tenant_id', true) AS tenant`
  )
  const tenantId = tenant.rows[0]?.tenant ?? ""
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
    [`${tenantId}:${phone}`]
  )
}

/** Tiempo real: otras pestañas/dispositivos refrescan el módulo en vivo. */
function notificarCambio(): void {
  import("@/server/realtime/bus")
    .then(({ publishRealtimeDetached }) =>
      publishRealtimeDetached({ kind: "recompensas" })
    )
    .catch(() => undefined)
}

export { esMiembroLealtad }
