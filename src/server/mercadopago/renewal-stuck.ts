import { pool, withTransaction } from "@/server/db"
import { runWithTenant } from "@/server/tenant/context"
import { publishRealtimeDetached } from "@/server/realtime/bus"
import {
  createRenewalNotification,
  createRenewalStuckAdminNotification,
} from "@/server/notifications/service"
import { readFlujoLicenseExpiration } from "@/server/flujotv/service"
import { formatFlujoDate } from "@/lib/flujotv"
import {
  REAVISO_CADA_MS,
  ROTACION_MANUAL_MAXIMA,
  ROTACION_MANUAL_MINIMA_MS,
  clasificarAtasco,
  diagnosticoAtasco,
  etiquetaUltimoEvento,
  textoAvisoAtasco,
  type DiagnosticoAtasco,
  type ReglaAtasco,
  type SenalRenovacion,
} from "@/lib/renewal-stuck"
import {
  newTransactionId,
  recordOrderEventDetached,
} from "@/server/telemetry/order-events"
import { MercadoPagoError } from "./errors"
import { paramsSenalesAtasco, SQL_SENALES_ATASCO } from "./renewal-stuck-sql"
import {
  attemptOrderRenewal,
  getMpOrder,
  notifyClientRenewalDetached,
  toMpOrderPublic,
  type MpOrderPublic,
  type MpOrderRow,
} from "./service"

/**
 * Renovaciones ATASCADAS: detección, aviso al admin y resolución.
 *
 * Una orden `paid` cuya renovación no llega a un terminal es un limbo
 * silencioso —el comprador ya pagó y el ciclo «sigue intentando» sin que nadie
 * se entera (caso real c4ef2ec1, 9-dic-2026: 502 del panel, candado de
 * idempotencia colgado y 48 reintentos cada 30 s durante 24 min). El fallo
 * DEFINITIVO (`renewal_failed`) ya avisaba al admin; este módulo cubre el
 * limbo:
 *
 *  - `renewalStuckTick`: el scheduler de renovaciones lo corre en cada tick
 *    (throttle propio de 60 s, independiente de lo que tarden los intentos).
 *    Lee las señales de las órdenes `paid` (renewal-stuck-sql.ts), aplica la
 *    regla pura `clasificarAtasco` y, por cada atasco, reclama el aviso en la
 *    columna `renewal_stuck_alerted_at` (un aviso por episodio + reaviso cada
 *    24 h mientras siga atascada) y avisa a los admins por campana y WhatsApp.
 *  - `listarRenovacionesAtascadas`: las órdenes avisadas que siguen `paid`,
 *    para la sección del admin en /clientes.
 *  - `resolverRenovacionAtascada`: las tres salidas del admin — confirmar una
 *    renovación aplicada a mano en el panel (verificando el vencimiento real),
 *    reintentar con una clave de idempotencia NUEVA o dar la orden por fallida
 *    (queda reembolsable/reintentable por los cauces existentes).
 *
 * El COMPRADOR no recibe el aviso de atasco: desde su perspectiva la
 * renovación sigue en curso y solo se le muestran fallos confirmados.
 */

const TICK_ATASCO_MS = 60_000
const MAX_AVISOS_POR_TICK = 10
const MAX_LISTADO_ADMIN = 50
/** Presupuesto de la lectura del vencimiento en el panel (misma que la verificación). */
const PRESUPUESTO_LECTURA_MS = 60_000

const ERROR_ORDEN_FALLIDA =
  "El administrador dio por fallida esta renovación: el cobro quedó registrado pero la renovación no se aplicó en el panel. Puedes reembolsarla desde Reembolsos o reintentarla."

function log(event: string, fields: Record<string, unknown>): void {
  console.info(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }))
}

function logError(context: string, error: unknown): void {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      error: `mercadopago: renewal_stuck: ${context}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    })
  )
}

/* -------------------------------------------------------------------------- */
/*                               Señales de la BD                              */
/* -------------------------------------------------------------------------- */

/** Señales de una orden `paid` más lo que el aviso y la sección necesitan. */
interface SenalConOrden extends SenalRenovacion {
  id: string
  user_name: string
  months: number
  bonus_months: number
  amount: number
  currency: string
  method: string
  buyer_username: string | null
  renewal_stuck_alerted_at: string | null
  created_at: string
  error: string | null
  /** Id de otra orden del mismo cliente renovada después de crearse esta. */
  otra_orden_renovada_id: string | null
}

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function parseSenal(row: Record<string, unknown>): SenalConOrden {
  return {
    id: String(row.id),
    user_name: String(row.user_name),
    months: Number(row.months),
    bonus_months: Number(row.bonus_months ?? 0),
    amount: Number(row.amount),
    currency: String(row.currency),
    method: String(row.method),
    buyer_username:
      row.buyer_username === null || row.buyer_username === undefined
        ? null
        : String(row.buyer_username),
    renewal_stuck_alerted_at: isoOrNull(row.renewal_stuck_alerted_at),
    created_at: isoOrNull(row.created_at) ?? new Date(0).toISOString(),
    error: row.error === null ? null : String(row.error),
    otra_orden_renovada_id:
      row.otra_orden_renovada_id === null || row.otra_orden_renovada_id === undefined
        ? null
        : String(row.otra_orden_renovada_id),
    primer_intento_at: isoOrNull(row.primer_intento_at),
    ultimo_evento:
      row.ultimo_evento === null || row.ultimo_evento === undefined
        ? null
        : String(row.ultimo_evento),
    ultimo_evento_at: isoOrNull(row.ultimo_evento_at),
    en_curso_desde: isoOrNull(row.en_curso_desde),
    // count(*) llega como bigint en texto.
    intentos_en_curso: Number(row.intentos_en_curso ?? 0),
    renewal_retry_count: Number(row.renewal_retry_count ?? 0),
    renewal_next_retry_at: isoOrNull(row.renewal_next_retry_at),
    updated_at: isoOrNull(row.updated_at) ?? new Date(0).toISOString(),
  }
}

async function leerSenales(input: {
  reavisoSegundos: number
  soloAvisadas: boolean
  limite: number
}): Promise<SenalConOrden[]> {
  const result = await pool.query<Record<string, unknown>>(
    SQL_SENALES_ATASCO,
    paramsSenalesAtasco(input)
  )
  return result.rows.map(parseSenal)
}

/* -------------------------------------------------------------------------- */
/*                          Detector (tick del scheduler)                      */
/* -------------------------------------------------------------------------- */

const ultimoChequeoPorTenant = new Map<string, number>()
let chequeando = false

/**
 * Revisa las órdenes `paid` del tenant y avisa de las atascadas. Devuelve
 * cuántos avisos nuevos emitió. Throttle por tenant de `TICK_ATASCO_MS` y
 * guarda propia: corre en su propio paso del intervalo, ANTES de los intentos
 * del scheduler, para no quedar detrás de una tanda lenta.
 */
export async function renewalStuckTick(tenantId: string): Promise<number> {
  const ahora = Date.now()
  const anterior = ultimoChequeoPorTenant.get(tenantId) ?? 0
  if (chequeando || ahora - anterior < TICK_ATASCO_MS) return 0
  ultimoChequeoPorTenant.set(tenantId, ahora)
  if (ultimoChequeoPorTenant.size > 100) {
    for (const [key, at] of ultimoChequeoPorTenant) {
      if (ahora - at > TICK_ATASCO_MS) ultimoChequeoPorTenant.delete(key)
    }
  }
  chequeando = true
  try {
    const senales = await leerSenales({
      reavisoSegundos: REAVISO_CADA_MS / 1000,
      soloAvisadas: false,
      limite: MAX_AVISOS_POR_TICK,
    })
    let avisadas = 0
    for (const senal of senales) {
      const diagnostico = clasificarAtasco(senal, ahora)
      if (!diagnostico) continue
      if (await avisarAtasco(senal, diagnostico)) avisadas += 1
    }
    return avisadas
  } catch (error) {
    logError("tick", error)
    return 0
  } finally {
    chequeando = false
  }
}

async function avisarAtasco(
  senal: SenalConOrden,
  diagnostico: DiagnosticoAtasco
): Promise<boolean> {
  // Reclamo del aviso, ATÓMICO: revalida la ventana de reaviso en el mismo
  // UPDATE (NULL o ≤ now() − REAVISO_CADA_MS), así un solo emisor gana por
  // episodio/ventana aunque dos ticks (o dos procesos solapados por un
  // reload) crucen la misma orden; rowCount 0 = otro emisor ganó.
  const claim = await pool.query(
    `UPDATE mp_orders
        SET renewal_stuck_alerted_at = now()
      WHERE id = $1::uuid
        AND status = 'paid'
        AND (renewal_stuck_alerted_at IS NULL
             OR renewal_stuck_alerted_at <= now()
                  - ($2::double precision * interval '1 second'))`,
    [senal.id, REAVISO_CADA_MS / 1000]
  )
  if ((claim.rowCount ?? 0) === 0) return false

  const texto = textoAvisoAtasco({
    userName: senal.user_name,
    months: senal.months,
    bonusMonths: senal.bonus_months,
    diagnostico,
    intentosEnCurso: senal.intentos_en_curso,
    ultimoEvento: senal.ultimo_evento,
    orderId: senal.id,
    otraOrderId: senal.otra_orden_renovada_id,
  })
  createRenewalStuckAdminNotification({
    orderId: senal.id,
    userName: senal.user_name,
    ...texto,
  })
  recordOrderEventDetached({
    orderId: senal.id,
    transactionId: newTransactionId(),
    event: "renewal_stuck_alerted",
    outcome: diagnostico.regla,
    detail: {
      minutos: diagnostico.minutos,
      intentos_en_curso: senal.intentos_en_curso,
      ultimo_evento: senal.ultimo_evento,
      reaviso: senal.renewal_stuck_alerted_at !== null,
      otra_orden_renovada_id: senal.otra_orden_renovada_id,
    },
  })
  log("mercadopago.renewal_stuck_alerted", {
    order_id: senal.id,
    user_name: senal.user_name,
    regla: diagnostico.regla,
    minutos: diagnostico.minutos,
    intentos_en_curso: senal.intentos_en_curso,
    ultimo_evento: senal.ultimo_evento,
    reaviso: senal.renewal_stuck_alerted_at !== null,
  })
  return true
}

/* -------------------------------------------------------------------------- */
/*                            Listado de la sección                           */
/* -------------------------------------------------------------------------- */

export interface RenovacionAtascadaView {
  id: string
  user_name: string
  months: number
  bonus_months: number
  amount: number
  currency: string
  method: string
  buyer_username: string | null
  created_at: string
  renewal_stuck_alerted_at: string | null
  /** Regla vigente, o null si en este momento el ciclo está en un estado sano. */
  regla: ReglaAtasco | null
  /** Cuándo comenzó el atasco (ISO), cuando la regla aplica. */
  desde: string | null
  minutos: number
  intentos_en_curso: number
  otra_orden_renovada_id: string | null
  /** Línea legible con el motivo (o el último resultado del ciclo). */
  diagnostico: string
  error: string | null
}

/**
 * Órdenes avisadas que siguen `paid`. No filtra por la regla: una orden
 * atascada puede atravesar momentos sanos (un reintento agendado, un intento
 * en vuelo) y el admin debe seguir viéndola hasta que salga de `paid`.
 */
export async function listarRenovacionesAtascadas(): Promise<
  RenovacionAtascadaView[]
> {
  const senales = await leerSenales({
    reavisoSegundos: 0,
    soloAvisadas: true,
    limite: MAX_LISTADO_ADMIN,
  })
  const ahora = Date.now()
  return senales.map((senal) => {
    const diagnostico = clasificarAtasco(senal, ahora)
    return {
      id: senal.id,
      user_name: senal.user_name,
      months: senal.months,
      bonus_months: senal.bonus_months,
      amount: senal.amount,
      currency: senal.currency,
      method: senal.method,
      buyer_username: senal.buyer_username,
      created_at: senal.created_at,
      renewal_stuck_alerted_at: senal.renewal_stuck_alerted_at,
      regla: diagnostico?.regla ?? null,
      desde: diagnostico ? new Date(diagnostico.desdeMs).toISOString() : null,
      minutos: diagnostico?.minutos ?? 0,
      intentos_en_curso: senal.intentos_en_curso,
      otra_orden_renovada_id: senal.otra_orden_renovada_id,
      diagnostico: diagnostico
        ? diagnosticoAtasco({
            userName: senal.user_name,
            months: senal.months,
            bonusMonths: senal.bonus_months,
            diagnostico,
            intentosEnCurso: senal.intentos_en_curso,
            ultimoEvento: senal.ultimo_evento,
            orderId: senal.id,
            otraOrderId: senal.otra_orden_renovada_id,
          })
        : `Último resultado: ${etiquetaUltimoEvento(senal.ultimo_evento)}.`,
      error: senal.error,
    }
  })
}

/* -------------------------------------------------------------------------- */
/*                          Resolución por el administrador                    */
/* -------------------------------------------------------------------------- */

export type AccionAtasco = "confirmar" | "reintentar" | "fallar"

export const ACCIONES_ATASCO: readonly AccionAtasco[] = [
  "confirmar",
  "reintentar",
  "fallar",
]

export interface ResultadoResolucionAtasco {
  accion: AccionAtasco
  /** `renovada` (cerrada con el vencimiento verificado), `en_curso` (reintento lanzado) o `fallida`. */
  resultado: "renovada" | "en_curso" | "fallida"
  orden: MpOrderPublic
  /** Vencimiento verificado en el panel cuando la orden quedó renovada. */
  vencimiento_verificado: string | null
  transaction_id: string | null
  nota: string | null
}

/** Dependencias inyectables: el verificador las sustituye para no tocar el panel. */
export interface DepsResolucionAtasco {
  leerVencimiento(
    userName: string
  ): Promise<{ raw: string | null; ts: number | null }>
  lanzarRenovacion(
    order: MpOrderRow,
    tenantId: string | null,
    transactionId: string
  ): Promise<unknown>
}

const depsPorDefecto: DepsResolucionAtasco = {
  leerVencimiento: (userName) =>
    readFlujoLicenseExpiration(userName, { timeoutMs: PRESUPUESTO_LECTURA_MS }),
  lanzarRenovacion: (order, tenantId, transactionId) => {
    const correr = () =>
      attemptOrderRenewal(
        order,
        order.payment_id === null ? null : String(order.payment_id),
        undefined,
        // admin_retry = decisión humana: cruza la guardia anti-doble.
        { trigger: "admin_retry", transactionId }
      )
    // La continuación es desacoplada (la respuesta ya se fue): el contexto
    // de tenant se fija explícito porque tras la respuesta no hay ALS ni
    // headers fiables.
    return tenantId === null ? correr() : runWithTenant(tenantId, correr)
  },
}

interface PisoVencimiento {
  ts: number
  raw: string
  origen: "linea_base" | "otra_orden"
  otra_orden_id: string | null
}

function parseFecha(value: string | null): number | null {
  if (value === null) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/**
 * Vencimiento que el panel ya explica SIN esta orden: la línea base congelada
 * al primer intento y, si otra orden del mismo cliente renovó después de
 * crearse esta, el vencimiento verificado de esa otra. Una renovación manual
 * solo cuenta si el vencimiento del panel lo REBASA: si el comprador pagó dos
 * veces y la segunda orden sí renovó, el vencimiento movido no acredita esta.
 */
async function pisoVencimiento(order: MpOrderRow): Promise<PisoVencimiento> {
  let baseRaw = order.renewal_baseline_expires_at
  let baseTs = parseFecha(baseRaw)
  if (baseTs === null) {
    // Respaldo: la línea base que el primer intento dejó en la bitácora.
    const primer = await pool.query<{ detail: unknown }>(
      `SELECT detail FROM mp_order_events
        WHERE order_id = $1::uuid AND event = 'renewal_started'
        ORDER BY id ASC LIMIT 1`,
      [order.id]
    )
    const detail = primer.rows[0]?.detail
    const guardada =
      typeof detail === "object" && detail !== null
        ? (detail as Record<string, unknown>).baseline
        : null
    if (typeof guardada === "string") {
      baseRaw = guardada
      baseTs = parseFecha(guardada)
    }
  }
  if (baseTs === null) {
    throw new MercadoPagoError(
      409,
      "baseline_unavailable",
      "Esta orden no tiene guardado el vencimiento original de la licencia, así que no se puede verificar una renovación manual. Reinténtala desde Clientes o revísala en el panel."
    )
  }

  let piso: PisoVencimiento = {
    ts: baseTs,
    raw: baseRaw ?? "",
    origen: "linea_base",
    otra_orden_id: null,
  }
  const otras = await pool.query<Record<string, unknown>>(
    `SELECT id, renewal_verified_expires_at
       FROM mp_orders
      WHERE user_name = $1
        AND id <> $2::uuid
        AND status = 'renewed'
        AND renewed_at >= $3::timestamptz
      ORDER BY renewed_at DESC
      LIMIT 10`,
    [order.user_name, order.id, order.created_at]
  )
  for (const otra of otras.rows) {
    const raw =
      typeof otra.renewal_verified_expires_at === "string"
        ? otra.renewal_verified_expires_at
        : null
    const ts = parseFecha(raw)
    if (raw !== null && ts !== null && ts > piso.ts) {
      piso = { ts, raw, origen: "otra_orden", otra_orden_id: String(otra.id) }
    }
  }
  return piso
}

/**
 * Cierra la orden como `renewed` con el vencimiento VERIFICADO en el panel y
 * dispara los mismos avisos que un éxito del ciclo (campana del comprador,
 * copia a admins, WhatsApp al cliente de órdenes `wa_cliente`).
 */
async function sellarRenovada(
  order: MpOrderRow,
  verifiedAt: string,
  piso: PisoVencimiento,
  actor: { id: string },
  trigger: "admin_confirm_manual" | "admin_retry_already_applied"
): Promise<MpOrderRow> {
  const transactionId = newTransactionId()
  const claim = await pool.query(
    `UPDATE mp_orders
        SET status = 'renewed', renewed_at = now(),
            renewal_verified_expires_at = $2,
            renewal_next_retry_at = NULL,
            error = NULL, updated_at = now()
      WHERE id = $1::uuid AND status IN ('paid', 'renewal_failed')`,
    [order.id, verifiedAt]
  )
  if ((claim.rowCount ?? 0) === 0) {
    throw new MercadoPagoError(
      409,
      "invalid_order_status",
      "La orden cambió de estado mientras se verificaba. Recarga y vuelve a revisarla."
    )
  }
  publishRealtimeDetached({
    kind: "mp_order",
    entityId: order.id,
    userName: order.user_name,
    status: "renewed",
  })
  createRenewalNotification({
    buyerUserId: order.buyer_user_id,
    kind: "renewal_success",
    userName: order.user_name,
    months: order.months,
    bonusMonths: order.bonus_months,
    verifiedExpiresAt: verifiedAt,
    orderId: order.id,
  })
  notifyClientRenewalDetached(
    order,
    `Tu licencia ${order.user_name} fue renovada hasta ${formatFlujoDate(verifiedAt)}. ¡Gracias por tu pago!`
  )
  recordOrderEventDetached({
    orderId: order.id,
    transactionId,
    event: "renewal_renewed",
    outcome: "renewed",
    detail: {
      trigger,
      actor_user_id: actor.id,
      verified_expires_at: verifiedAt,
      months: order.months,
      bonus_months: order.bonus_months,
      piso_origen: piso.origen,
      piso_otra_orden_id: piso.otra_orden_id,
    },
  })
  log("mercadopago.renewal_stuck_resolved", {
    transaction_id: transactionId,
    order_id: order.id,
    user_name: order.user_name,
    outcome: "renewed",
    trigger,
    verified_expires_at: verifiedAt,
  })
  return (await getMpOrder(order.id)) ?? order
}

/**
 * Resuelve una orden atascada. `confirmar` exige que el panel ya muestre un
 * vencimiento posterior al piso (nunca compra); `reintentar` verifica lo
 * mismo ANTES de rotar la clave —si el panel ya muestra la renovación, cierra
 * la orden en vez de comprar un mes extra— y lanza la compra desacoplada con
 * una clave nueva; `fallar` saca la orden del limbo `paid` hacia
 * `renewal_failed` (reembolsable y reintentable por los cauces existentes).
 */
export async function resolverRenovacionAtascada(
  orderId: string,
  accion: AccionAtasco,
  actor: { id: string; tenantId: string | null },
  deps: DepsResolucionAtasco = depsPorDefecto
): Promise<ResultadoResolucionAtasco> {
  const order = await getMpOrder(orderId)
  if (!order) {
    throw new MercadoPagoError(404, "not_found", "La orden no existe.")
  }
  if (order.months === 0) {
    throw new MercadoPagoError(
      409,
      "invalid_order_status",
      "Los abonos de saldo no se resuelven aquí."
    )
  }

  if (accion === "fallar") {
    if (order.status !== "paid") {
      throw new MercadoPagoError(
        409,
        "invalid_order_status",
        `Solo se puede dar por fallida una orden varada en pagado (estado actual: ${order.status}).`
      )
    }
    const transactionId = newTransactionId()
    const claim = await pool.query(
      `UPDATE mp_orders
          SET status = 'renewal_failed', error = $2,
              renewal_next_retry_at = NULL, updated_at = now()
        WHERE id = $1::uuid AND status = 'paid'`,
      [order.id, ERROR_ORDEN_FALLIDA]
    )
    if ((claim.rowCount ?? 0) === 0) {
      throw new MercadoPagoError(
        409,
        "invalid_order_status",
        "La orden cambió de estado. Recarga y vuelve a revisarla."
      )
    }
    publishRealtimeDetached({
      kind: "mp_order",
      entityId: order.id,
      userName: order.user_name,
      status: "renewal_failed",
    })
    recordOrderEventDetached({
      orderId: order.id,
      transactionId,
      event: "renewal_admin_failed",
      outcome: "renewal_failed",
      detail: {
        trigger: "admin_stuck_fail",
        actor_user_id: actor.id,
        previous_error: order.error?.slice(0, 300) ?? null,
      },
    })
    log("mercadopago.renewal_stuck_resolved", {
      transaction_id: transactionId,
      order_id: order.id,
      user_name: order.user_name,
      outcome: "renewal_failed",
      trigger: "admin_stuck_fail",
    })
    const fresh = (await getMpOrder(order.id)) ?? order
    return {
      accion,
      resultado: "fallida",
      orden: toMpOrderPublic(fresh),
      vencimiento_verificado: null,
      transaction_id: null,
      nota: null,
    }
  }

  if (order.status !== "paid" && order.status !== "renewal_failed") {
    throw new MercadoPagoError(
      409,
      "invalid_order_status",
      `Solo se pueden resolver órdenes varadas en pagado o con renovación fallida (estado actual: ${order.status}).`
    )
  }

  const piso = await pisoVencimiento(order)
  const vivo = await deps.leerVencimiento(order.user_name)
  if (vivo.raw === null || vivo.ts === null) {
    throw new MercadoPagoError(
      503,
      "renewal_unverifiable",
      `No se pudo leer el vencimiento actual de '${order.user_name}' en el panel de licencias. Vuelve a intentarlo en un momento.`
    )
  }

  if (accion === "confirmar") {
    if (vivo.ts <= piso.ts) {
      throw new MercadoPagoError(
        409,
        "renewal_not_applied",
        `El panel todavía muestra el vencimiento ${formatFlujoDate(vivo.raw)} para '${order.user_name}': la renovación de esta orden no se ve aplicada. Si ya la hiciste a mano en el panel, espera unos segundos y vuelve a verificar.`,
        { details: { panel_expires_at: vivo.raw } }
      )
    }
    const sellada = await sellarRenovada(order, vivo.raw, piso, actor, "admin_confirm_manual")
    return {
      accion,
      resultado: "renovada",
      orden: toMpOrderPublic(sellada),
      vencimiento_verificado: vivo.raw,
      transaction_id: null,
      nota: null,
    }
  }

  // accion === "reintentar": el panel ya muestra la renovación aplicada (por
  // la compra colgada o a mano) → cerrar, jamás comprar un mes extra.
  if (vivo.ts > piso.ts) {
    const sellada = await sellarRenovada(
      order,
      vivo.raw,
      piso,
      actor,
      "admin_retry_already_applied"
    )
    return {
      accion,
      resultado: "renovada",
      orden: toMpOrderPublic(sellada),
      vencimiento_verificado: vivo.raw,
      transaction_id: null,
      nota: "El panel ya mostraba la renovación aplicada: la orden se cerró como renovada sin comprar de nuevo."
    }
  }

  // Una clave nueva cada ROTACION_MANUAL_MINIMA_MS como máximo: si la compra
  // anterior (misma orden, clave previa) sigue en vuelo en el panel, otra
  // clave ejecutaría una segunda compra. El tope evita quemar claves.
  const ultima = await pool.query<{ created_at: Date }>(
    `SELECT created_at FROM mp_order_events
      WHERE order_id = $1::uuid AND event = 'renewal_key_rotated'
      ORDER BY id DESC LIMIT 1`,
    [order.id]
  )
  const ultimaRotacion = ultima.rows[0]
    ? new Date(ultima.rows[0].created_at).getTime()
    : null
  if (
    ultimaRotacion !== null &&
    Date.now() - ultimaRotacion < ROTACION_MANUAL_MINIMA_MS
  ) {
    throw new MercadoPagoError(
      409,
      "clave_rotada_reciente",
      "Ya se generó una clave nueva para esta orden hace menos de 10 minutos. Espera a que el panel termine esa compra (o verifica el panel) antes de generar otra."
    )
  }
  if (order.renewal_key_attempts >= ROTACION_MANUAL_MAXIMA) {
    throw new MercadoPagoError(
      409,
      "clave_agotada",
      "Esta orden ya usó todas las claves de reintento manuales. Revisa la licencia en el panel y resuélvela desde allí o reembólsala."
    )
  }

  const transactionId = newTransactionId()
  await withTransaction(async (tx) => {
    // Rotación compare-and-swap sobre el nº de clave leído: dos clics
    // simultáneos no generan dos claves.
    const rotacion = await tx.query(
      `UPDATE mp_orders
          SET renewal_key_attempts = renewal_key_attempts + 1,
              renewal_retry_count = 0,
              renewal_next_retry_at = now(),
              updated_at = now()
        WHERE id = $1::uuid
          AND status IN ('paid', 'renewal_failed')
          AND renewal_key_attempts = $2::integer`,
      [order.id, order.renewal_key_attempts]
    )
    if ((rotacion.rowCount ?? 0) === 0) {
      throw new MercadoPagoError(
        409,
        "orden_cambiada",
        "La orden cambió mientras se generaba la clave. Recarga y vuelve a intentarlo."
      )
    }
    // `renewal_next_retry_at = now()`: si el lanzamiento directo de abajo
    // rebota en el cerrojo de la orden (otro intento en vuelo), el scheduler
    // toma la clave nueva en su siguiente tick en lugar de dentro de 10 min.
    // El evento va en la MISMA transacción: es el que fija el ritmo máximo de
    // rotaciones, así que no puede ser best-effort.
    await tx.query(
      `INSERT INTO mp_order_events
         (order_id, transaction_id, event, outcome, detail)
       VALUES ($1::uuid, $2, 'renewal_key_rotated', 'rotated', $3::jsonb)`,
      [
        order.id,
        transactionId,
        JSON.stringify({
          trigger: "admin_stuck_retry",
          actor_user_id: actor.id,
          from_key_attempts: order.renewal_key_attempts,
          to_key_attempts: order.renewal_key_attempts + 1,
        }),
      ]
    )
  })
  const fresh = (await getMpOrder(order.id)) ?? order
  log("mercadopago.renewal_key_rotated", {
    transaction_id: transactionId,
    order_id: order.id,
    user_name: order.user_name,
    key_attempts: fresh.renewal_key_attempts,
  })

  // Compra DESACOPLADA de la respuesta (una sesión lenta del panel excede el
  // presupuesto de Cloudflare): el resultado llega por campana / tiempo real.
  void Promise.resolve()
    .then(() => deps.lanzarRenovacion(fresh, actor.tenantId, transactionId))
    .then((outcome) =>
      log("mercadopago.renewal_stuck_resolved", {
        transaction_id: transactionId,
        order_id: order.id,
        user_name: order.user_name,
        outcome: String(outcome),
        trigger: "admin_stuck_retry",
      })
    )
    .catch((error: unknown) => logError("retry_detached", error))

  return {
    accion,
    resultado: "en_curso",
    orden: toMpOrderPublic(fresh),
    vencimiento_verificado: null,
    transaction_id: transactionId,
    nota: null,
  }
}
