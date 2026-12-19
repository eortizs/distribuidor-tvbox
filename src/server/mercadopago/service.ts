import { randomUUID } from "node:crypto"

import { pool, type PoolClientLike, setTenantContextInTx } from "@/server/db"
import { publishRealtimeDetached } from "@/server/realtime/bus"
import {
  createClientRenewalNotice,
  createRenewalNotification,
} from "@/server/notifications/service"
import { isMpDepositClaimed } from "@/server/links-pago/repository"
import { tryConfirmDepositPayment } from "@/server/links-pago/deposit-check"
import { notifyDepositConfirmed } from "@/server/links-pago/notify"
import { isDepositLikePayment } from "@/lib/links-pago"
import { readFlujoLicenseExpiration, renewFlujoLicense } from "@/server/flujotv/service"
import { FlujoApiError } from "@/server/flujotv/errors"
import { consumeTransferConceptByOrder } from "@/server/transferencias/concepto"
import { isRenewalMonths, type RenewalMonths, formatFlujoDate } from "@/lib/flujotv"
import { SONDEO_ATASCO_SEGUNDOS, RENEWAL_RETRY_DELAYS_MS } from "@/lib/renewal-stuck"
import { PAQUETE_COUPON_CODE } from "@/lib/paquetes"
import { mpTotalMxn } from "@/lib/mp-pricing"
import { applySaldoCredit } from "@/server/saldo/service"
import {
  clientLicensePriceMxnOrNull,
  getClientWhatsappPhone,
} from "@/server/clientes/metadata"
import { enqueueWhatsAppForPhone, WHATSAPP_KIND_CLIENT_RENEWAL } from "@/server/whatsapp/service"
import { entregarTicketRenovacion } from "@/server/tickets/renovacion"
import {
  newTransactionId,
  recordOrderEventDetached,
} from "@/server/telemetry/order-events"

import {
  resolveMercadoPagoConfig,
  isCouponQaEnabled,
  couponQaDailyLimit,
  couponQaMonthlyLimit,
  licensePriceMxnOrNull,
} from "./config"
import { mercadoPagoRequest, type MercadoPagoResponse } from "./client"
import { MercadoPagoError } from "./errors"

/* -------------------------------------------------------------------------- */
/*                                  Tipos                                     */
/* -------------------------------------------------------------------------- */

export type MpOrderStatus =
  | "pending"
  /**
   * Comprobante validado por el escaneo, esperando la ACREDITACIÓN real del
   * depósito en la cuenta del vendedor (misma fuente que el reporte SPEI).
   * Solo transferencias: el verificador en background la confirma hacia
   * `paid` cuando el depósito aparece, o la devuelve a `pending` (revisión
   * manual) tras 24 h sin hallazgo.
   */
  | "verifying"
  | "paid"
  | "renewed"
  /** Abono de saldo aplicado a la cuenta (módulo «Abonar saldo»). */
  | "applied"
  | "renewal_failed"
  | "rejected"
  | "cancelled"
  | "refunding"
  | "refunded"

export type MpOrderMethod = "mercadopago" | "transferencia" | "cupon"

/**
 * Origen de las órdenes del flujo de renovación de CLIENTES por WhatsApp:
 * `wa_cliente` = cliente de un distribuidor (buyer = distribuidor; al aprobar
 * se debita su saldo en cupones) y `wa_cliente_admin` = cliente del admin
 * (buyer = admin; cuenta receptora del env, sin débito). NULL = cualquier
 * flujo existente.
 */
export const ORDER_ORIGIN_WA_CLIENTE = "wa_cliente"
export const ORDER_ORIGIN_WA_CLIENTE_ADMIN = "wa_cliente_admin"

function isClientOrderOrigin(origin: string | null): boolean {
  return origin === ORDER_ORIGIN_WA_CLIENTE || origin === ORDER_ORIGIN_WA_CLIENTE_ADMIN
}

/**
 * Vía que disparó un intento de renovación: viaja en cada evento de la
 * bitácora (`mp_order_events`) y en el log JSON para reconstruir la cadena
 * completa de una transacción al seguir un caso.
 */
export type RenewalTrigger =
  | "webhook"
  | "coupon"
  | "scheduler"
  | "reconcile"
  /** Reintento de un ADMIN: decisión humana, cruza la guardia anti-doble. */
  | "admin_retry"
  /** Reintento del propio COMPRADOR: sigue sujeto a la guardia anti-doble. */
  | "buyer_retry"
  | "transfer"

export interface MpOrderRow {
  id: string
  status: MpOrderStatus
  method: MpOrderMethod
  user_name: string
  months: number
  /** Meses gratis del paquete (0 en renovaciones individuales). */
  bonus_months: number
  amount: number
  currency: string
  buyer_user_id: string | null
  preference_id: string | null
  payment_id: number | null
  payment_status: string | null
    ticket_file_id: string | null
    coupon_code: string | null
    /** Concepto de pago ligado (transferencias de la era del concepto). */
    concept_id: string | null
    concept_code: string | null
    /**
     * Vía que creó la orden (NULL = flujos existentes; ver los orígenes
     * `ORDER_ORIGIN_WA_CLIENTE*` del flujo de clientes por WhatsApp).
     */
    origin: string | null
    renewal_baseline_expires_at: string | null
    /** Vencimiento nuevo verificado en el panel al marcar `renewed`. */
    renewal_verified_expires_at: string | null
    /**
     * Rotación de la clave de idempotencia de renovación: 1 = clave base
     * `mp-<id>`; tras un rechazo del panel SIN ejecutar nada (cooldown
     * guardado en caché) sube a 2 → `mp-<id>-r2`, etc.
     */
    renewal_key_attempts: number
    /**
     * Reintentos automáticos ya agendados tras fallos transitorios del panel
     * (timeout, red, cooldown). El reintento manual del admin los reinicia.
     */
    renewal_retry_count: number
    /** Cuándo toca el próximo reintento automático (NULL = sin pendiente). */
    renewal_next_retry_at: string | null
    /**
     * Último aviso de RENOVACIÓN ATASCADA enviado al admin (NULL = sin
     * aviso). Con la orden todavía `paid` pone el sondeo «en curso» en ritmo
     * lento; ver src/lib/renewal-stuck.ts.
     */
    renewal_stuck_alerted_at: string | null
    error: string | null
   renewed_at: string | null
   refunded_at: string | null
   /** ID del pago de MP que confirmó el depósito (reserva exclusiva). */
   mp_payment_id: number | null
   /** Fecha de acreditación del depósito según MP. */
   mp_deposit_at: string | null
   /** Cuándo entró en verificación de depósito (base del tope de 24 h). */
   verifying_since: string | null
   /** Próximo sondeo programado del verificador (backoff). */
   deposit_next_check_at: string | null
   /** Sondeos sin hallazgo (elige el tramo de backoff). */
   deposit_checks: number
   /** true = ya se avisó el escalamiento a revisión manual (una sola vez). */
   deposit_escalated_at: string | null
   /**
    * Tipo de saldo que acredita un abono (`months = 0`): tokens o cupones.
    * NULL en renovaciones y abonos legados (→ cupones).
    */
   saldo_tipo: "tokens" | "cupones" | null
   created_at: string
   updated_at: string
  }

export interface MpOrderPublic {
  id: string
  status: MpOrderStatus
  user_name: string
  months: number
  /** Meses gratis del paquete (0 en renovaciones individuales). */
  bonus_months: number
  amount: number
  currency: string
  payment_id: number | null
  payment_status: string | null
  error: string | null
  renewed_at: string | null
  /**
   * Vencimiento nuevo verificado en el panel FlujoTV al confirmar la
   * renovación (la lectura que demostró el cambio): null si la orden no está
   * `renewed` o se renovó antes de la verificación.
   */
  renewal_verified_expires_at: string | null
  refunded_at: string | null
  /** Billetera destino del abono (`months = 0`); null en renovaciones. */
  saldo_tipo: "tokens" | "cupones" | null
   created_at: string
   updated_at: string
  }

interface MpPaymentPayload {
  id?: unknown
  status?: unknown
  status_detail?: unknown
  external_reference?: unknown
  transaction_amount?: unknown
  currency_id?: unknown
  operation_type?: unknown
  date_approved?: unknown
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Una orden pendiente más vieja que esto intenta conciliarse al consultarse. */
const RECONCILE_AFTER_MS = 90_000

/**
 * Una orden `paid` cuya renovación lleva más tiempo que esto se considera
 * varada (un crash o deploy cortó el proceso entre el cobro y la renovación):
 * la conciliación reintenta la renovación al consultarse. Es seguro: la clave
 * de idempotencia determinista evita duplicar meses.
 */
const STUCK_PAID_AFTER_MS = 10 * 60_000

/**
 * Verificación anti-falsos-positivos: el panel de licencias puede responder
 * éxito a la renovación sin aplicarla de verdad. Tras renovar se relee el
 * vencimiento y la orden solo se marca `renewed` si cambió respecto al
 * original. Lecturas por intento (el panel puede tardar en reflejar el
 * cambio) con pausa entre ellas.
 */
const RENEWAL_VERIFY_ATTEMPTS = 3
const RENEWAL_VERIFY_RETRY_DELAY_MS = 1_500
/**
 * Presupuesto por lectura del panel (línea base y verificación).
 * `/find_user` consulta el panel real de FlujoTV (scrapeo en vivo) y tarda
 * ~20 s por lectura en producción, con picos de hasta 60 s (el mismo techo
 * que documenta la guarda de compras en `flujotv/client.ts`): un timeout
 * menor corta lecturas que el panel terminaría. Caso real 495a040a: la línea
 * base murió a los 45 s, el reintento del scheduler aplicó la renovación a
 * los ~3 min y el sondeo del comprador (2 min) ya había vencido.
 */
const RENEWAL_VERIFY_READ_TIMEOUT_MS = 60_000

/**
 * Tope de rotación de la clave de idempotencia (`mp-<id>` → `mp-<id>-r2` →
 * … → `-r4`). Solo rota cuando el panel rechazó SIN ejecutar nada (cooldown
 * guardado en su caché bajo esa clave), así que cada peldaño consume una
 * respuesta «bloqueada», nunca una compra real. Superado el tope la orden
 * pide revisión del administrador en lugar de quemar claves infinitas.
 */
const RENEWAL_KEY_MAX_ATTEMPTS = 4

/**
 * Backoff de los reintentos automáticos tras un fallo TRANSITORIO del panel
 * (timeout, red, 5xx, cooldown post-éxito, verificación imposible): el pago
 * ya está confirmado, así que el cumplimiento se reintenta solo en lugar de
 * quemar `renewal_failed` a la primera. La orden permanece en `paid` —el
 * overlay del comprador sigue en «renovación en curso»— y solo al agotar
 * este presupuesto (o ante un fallo permanente) cae a `renewal_failed` con
 * su notificación. Ventana total ~14 min, dentro de la paciencia del
 * sondeo del overlay (que no expira) y del aviso de demora (90 s).
 * La lista de delays (`RENEWAL_RETRY_DELAYS_MS`) vive en
 * `src/lib/renewal-stuck.ts` (fuente única compartida con `clasificarAtasco`).
 */
/** Techo del delay agendado (respeta el Retry-After del panel sin esperar horas). */
const RENEWAL_RETRY_MAX_DELAY_MS = 15 * 60_000

/**
 * Códigos del panel cuyo fallo se recupera solo esperando: timeout/red,
 * límites, 5xx y el rechazo por cooldown (operación reciente del mismo
 * usuario). Los de configuración o permisos (`not_configured`,
 * `unauthorized`, `forbidden`, 4xx de datos) son permanentes: reintentar no
 * los arregla y toca revisión del admin.
 */
const TRANSIENT_FLUJO_CODES = new Set([
  "timeout",
  "network_error",
  "rate_limited",
  "service_unavailable",
  "renewal_timeout",
  "renewal_rejected",
  "upstream_error",
])

/** Ídem para errores propios del motor de pagos durante el cumplimiento. */
const TRANSIENT_MP_CODES = new Set([
  "renewal_unverifiable",
  "renewal_not_applied",
  "rate_limited",
  "upstream_error",
])

function isTransientRenewalFailure(error: unknown): boolean {
  if (error instanceof FlujoApiError) {
    return TRANSIENT_FLUJO_CODES.has(error.code) || error.status >= 500
  }
  if (error instanceof MercadoPagoError) {
    return TRANSIENT_MP_CODES.has(error.code)
  }
  // Infra no traducida (p. ej. la base caída a mitad del intento): reintentar
  // es barato e idempotente por la clave determinista. Si el fallo es otro,
  // el presupuesto se agota y la orden termina en `renewal_failed` como hoy.
  return true
}

/**
 * Delay del próximo reintento: el backoff base, salvo que el panel haya
 * dicho cuánto esperar (`Retry-After` o el cooldown restante impreso en el
 * rechazo) — entonces manda esa espera (margen de 10 s), con techo.
 */
function renewalRetryDelayMs(baseMs: number, error: unknown): number {
  let hintMs = 0
  if (error instanceof FlujoApiError) {
    if (error.retryAfter !== null && error.retryAfter > 0) {
      hintMs = error.retryAfter * 1000 + 10_000
    } else {
      const cooldown = /cooldown post-exito (\d+)s/i.exec(error.message)
      if (cooldown) hintMs = Number(cooldown[1]) * 1000 + 10_000
    }
  }
  return Math.min(Math.max(baseMs, hintMs), RENEWAL_RETRY_MAX_DELAY_MS)
}

/**
 * Clave de idempotencia de la renovación según el contador de la orden.
 * Las claves de los meses bonus (`…-b1`, `-b2`) NO rotan: deben seguir
 * estables entre intentos para que un paso ya ejecutado se replay-e en lugar
 * de duplicarse con una clave nueva.
 */
function renewalIdempotencyKey(orderId: string, attempts: number): string {
  return attempts <= 1 ? `mp-${orderId}` : `mp-${orderId}-r${attempts}`
}

/**
 * Ventana anti-doble-renovación por usuario de licencia: dos órdenes pagadas
 * del MISMO usuario con renovaciones a menos de esto son casi siempre un
 * accidente (el comprador no vio que la primera ya aplicó — respuesta
 * perdida, aviso no leído — y pagó otra vez). La segunda renovación se
 * BLOQUEA en los caminos automáticos y queda `renewal_failed` con motivo
 * claro para que el admin decida (aplicarla sabiendo que apila un mes, o
 * reembolsar); su reintento manual (solo admin) cruza la guardia a
 * conciencia. El cooldown post-éxito del PANEL (~5 min) no alcanza: el
 * scheduler de reintentos lo cruza por diseño (caso real: transferencia
 * renovó 16:45 y el cupón canjeado 16:48 renovó encima a las 16:51).
 */
const RECENT_RENEWAL_WINDOW_MINUTES = 10

interface RecentRenewedOrder {
  id: string
  method: MpOrderMethod
  /** ISO de `renewed_at`. */
  renewedAt: string
}

/**
 * Última renovación APLICADA de `userName` dentro de la ventana anti-doble.
 * Null = sin colisión: la renovación puede proceder en automático.
 */
export async function findRecentRenewedOrder(input: {
  userName: string
  excludeOrderId?: string
}): Promise<RecentRenewedOrder | null> {
  const result = await pool.query<{
    id: string
    method: string
    renewed_at: Date
  }>(
    `SELECT id, method, renewed_at
       FROM mp_orders
      WHERE user_name = $1
        AND status = 'renewed'
        AND renewed_at IS NOT NULL
        AND renewed_at >= now() - ($2::int * interval '1 minute')
        AND ($3::uuid IS NULL OR id <> $3::uuid)
      ORDER BY renewed_at DESC
      LIMIT 1`,
    [
      input.userName,
      RECENT_RENEWAL_WINDOW_MINUTES,
      input.excludeOrderId ?? null,
    ]
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    id: String(row.id),
    method:
      row.method === "transferencia"
        ? "transferencia"
        : row.method === "cupon"
          ? "cupon"
          : "mercadopago",
    renewedAt: new Date(row.renewed_at).toISOString(),
  }
}

/** Minutos que faltan para que la ventana anti-doble se abra de nuevo. */
function minutesUntilRenewalWindowOpens(renewedAt: string): number {
  const elapsedMinutes = (Date.now() - Date.parse(renewedAt)) / 60_000
  return Math.max(1, Math.ceil(RECENT_RENEWAL_WINDOW_MINUTES - elapsedMinutes))
}

/** Motivo accionable (comprador y admin) para una renovación doble bloqueada. */
function recentRenewalMessage(
  userName: string,
  recent: RecentRenewedOrder
): string {
  const minutes = minutesUntilRenewalWindowOpens(recent.renewedAt)
  return (
    `La licencia de '${userName}' ya fue renovada hace poco por otra orden pagada ` +
    `(orden ${recent.id.slice(0, 8)}…, vía ${recent.method}). ` +
    `Para proteger tu pago no se aplica otra renovación automática: espera ~${minutes} min ` +
    `o contacta al administrador para que la aplique o reembolse.`
  )
}

/**
 * ¿El rechazo del panel llegó SIN ejecutar nada? (`months_added: 0` y
 * `attempts: 0`: el lock de cooldown lo bloqueó antes de tocar el panel.)
 * Es la única situación en la que rotar la clave es seguro: la compra real
 * nunca usó la clave anterior.
 */
function isRejectedWithoutExecution(error: unknown): boolean {
  if (!(error instanceof FlujoApiError) || error.code !== "renewal_rejected") {
    return false
  }
  if (!isRecord(error.details)) return false
  return error.details.months_added === 0 && error.details.attempts === 0
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function log(event: string, fields: Record<string, unknown>): void {
  console.info(
    JSON.stringify({ ts: new Date().toISOString(), event, ...fields })
  )
}

function logError(context: string, error: unknown): void {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      error: `mercadopago: ${context}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    })
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Señal de invalidación para las sesiones conectadas (SSE): un cambio de
 * estado de orden puede reflejar una licencia renovada en la pantalla de
 * clientes de otro dispositivo. El evento viaja con el usuario renovado y el
 * estado nuevo para que esas pantallas refresquen SOLO la fila afectada
 * (lectura en vivo del panel) en vez de recargar todo el listado. Mejor
 * esfuerzo, nunca bloquea la respuesta.
 */
function notifyOrderChange(
  order: Pick<MpOrderRow, "id" | "user_name">,
  status: MpOrderStatus
): void {
  publishRealtimeDetached({
    kind: "mp_order",
    entityId: order.id,
    userName: order.user_name,
    status,
  })
}

/**
 * WhatsApp DIRECTO al CLIENTE de una orden `wa_cliente`/`wa_cliente_admin`:
 * los clientes no son usuarios del panel (no tienen campana), así que el
 * resultado de su renovación sale por la cola `wa_outbox` con el teléfono
 * guardado en `client_metadata` y el comprador de la orden como dueño de la
 * fila (el dispatcher no le añade link al panel a este kind). Best-effort:
 * nunca lanza ni bloquea la renovación que lo origina. Exportada para que la
 * confirmación manual del admin (renewal-stuck.ts) avise igual que un éxito.
 */
export function notifyClientRenewalDetached(
  order: Pick<MpOrderRow, "origin" | "buyer_user_id" | "user_name">,
  body: string
): void {
  if (!isClientOrderOrigin(order.origin)) return
  if (!order.buyer_user_id) return
  const buyerUserId = order.buyer_user_id
  void (async () => {
    const rawPhone = await getClientWhatsappPhone(order.user_name)
    if (!rawPhone) return
    // La cola envía con onWhatsApp: solo dígitos (el `+` opcional de
    // client_metadata no viaja).
    const phone = rawPhone.replace(/\D+/g, "")
    await enqueueWhatsAppForPhone({
      userId: buyerUserId,
      phone,
      kind: WHATSAPP_KIND_CLIENT_RENEWAL,
      title: "Renovación de tu servicio de TV",
      body,
    })
  })().catch((error: unknown) =>
    logError(`client_renewal_notice ${order.user_name}`, error)
  )
}

/* -------------------------------------------------------------------------- */
/*                              Lectura de órdenes                             */
/* -------------------------------------------------------------------------- */

function isoOrNull(value: unknown): string | null {
  return value === null || value === undefined
    ? null
    : new Date(value as string).toISOString()
}

function parseRow(row: Record<string, unknown>): MpOrderRow {
  return {
    id: String(row.id),
    status: String(row.status) as MpOrderStatus,
    method:
      row.method === "transferencia"
        ? "transferencia"
        : row.method === "cupon"
          ? "cupon"
          : "mercadopago",
    user_name: String(row.user_name),
    months: Number(row.months),
    bonus_months: Number(row.bonus_months ?? 0),
    amount: Number(row.amount),
    currency: String(row.currency),
    buyer_user_id: row.buyer_user_id === null ? null : String(row.buyer_user_id),
    preference_id: row.preference_id === null ? null : String(row.preference_id),
    payment_id: row.payment_id === null ? null : Number(row.payment_id),
    payment_status: row.payment_status === null ? null : String(row.payment_status),
    ticket_file_id:
      row.ticket_file_id === null || row.ticket_file_id === undefined
        ? null
        : String(row.ticket_file_id),
    coupon_code:
      row.coupon_code === null || row.coupon_code === undefined
        ? null
        : String(row.coupon_code),
    concept_id:
      row.concept_id === null || row.concept_id === undefined
        ? null
        : String(row.concept_id),
    concept_code:
      row.concept_code === null || row.concept_code === undefined
        ? null
        : String(row.concept_code),
    origin:
      row.origin === null || row.origin === undefined
        ? null
        : String(row.origin),
    renewal_baseline_expires_at:
      row.renewal_baseline_expires_at === null ||
      row.renewal_baseline_expires_at === undefined
        ? null
        : String(row.renewal_baseline_expires_at),
    renewal_verified_expires_at:
      row.renewal_verified_expires_at === null ||
      row.renewal_verified_expires_at === undefined
        ? null
        : String(row.renewal_verified_expires_at),
    renewal_key_attempts:
      typeof row.renewal_key_attempts === "number" &&
      Number.isInteger(row.renewal_key_attempts) &&
      row.renewal_key_attempts >= 1
        ? row.renewal_key_attempts
        : 1,
    renewal_retry_count:
      typeof row.renewal_retry_count === "number" &&
      Number.isInteger(row.renewal_retry_count) &&
      row.renewal_retry_count >= 0
        ? row.renewal_retry_count
        : 0,
    renewal_next_retry_at:
      row.renewal_next_retry_at === null ||
      row.renewal_next_retry_at === undefined
        ? null
        : new Date(row.renewal_next_retry_at as string).toISOString(),
    renewal_stuck_alerted_at: isoOrNull(row.renewal_stuck_alerted_at),
    error: row.error === null ? null : String(row.error),
    renewed_at:
      row.renewed_at === null ? null : new Date(row.renewed_at as string).toISOString(),
    refunded_at:
      row.refunded_at === null || row.refunded_at === undefined
        ? null
        : new Date(row.refunded_at as string).toISOString(),
    mp_payment_id:
      row.mp_payment_id === null || row.mp_payment_id === undefined
        ? null
        : Number(row.mp_payment_id),
    mp_deposit_at: isoOrNull(row.mp_deposit_at),
    verifying_since: isoOrNull(row.verifying_since),
    deposit_next_check_at: isoOrNull(row.deposit_next_check_at),
    deposit_checks: Number(row.deposit_checks ?? 0),
    deposit_escalated_at: isoOrNull(row.deposit_escalated_at),
    saldo_tipo:
      row.saldo_tipo === "tokens" || row.saldo_tipo === "cupones"
        ? row.saldo_tipo
        : null,
    created_at: new Date(row.created_at as string).toISOString(),
    updated_at: new Date(row.updated_at as string).toISOString(),
  }
}

/** Proyección pública: sin buyer_user_id (dato interno del comprador). */
export function toMpOrderPublic(row: MpOrderRow): MpOrderPublic {
  return {
    id: row.id,
    status: row.status,
    user_name: row.user_name,
    months: row.months,
    bonus_months: row.bonus_months,
    amount: row.amount,
    currency: row.currency,
    payment_id: row.payment_id,
    payment_status: row.payment_status,
    error: row.error,
    renewed_at: row.renewed_at,
    renewal_verified_expires_at: row.renewal_verified_expires_at,
    refunded_at: row.refunded_at,
    saldo_tipo: row.saldo_tipo,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export async function getMpOrder(orderId: string): Promise<MpOrderRow | null> {
  if (!UUID_RE.test(orderId)) return null
  const result = await pool.query("SELECT * FROM mp_orders WHERE id = $1", [
    orderId,
  ])
  const row = result.rows[0]
  return row ? parseRow(row) : null
}

/* -------------------------------------------------------------------------- */
/*                          Creación de la orden de pago                       */
/* -------------------------------------------------------------------------- */

export interface CreatePaymentOrderResult {
  orderId: string
  initPoint: string
  amount: number
  currency: string
}

/**
 * Crea la orden `pending` y la preferencia de Mercado Pago con
 * `purpose: wallet_purchase` (solo usuarios con cuenta de Mercado Pago, pago
 * wallet a wallet). El importe queda congelado en la orden: el webhook
 * verifica contra ella, nunca contra datos del navegador.
 *
 * `bonusMonths` > 0 marca un paquete del módulo «Paquetes FlujoTV»: paga sus
 * `months` y la renovación añadirá los meses gratis; el precio no cambia.
 * `returnPath` fija la ruta de los back_urls del checkout (default
 * `/clientes`, la del módulo de paquetes pasa la suya).
 *
 * El cargo se engrosa con `mpTotalMxn`: Mercado Pago retiene su comisión
 * (3.49% + $4) y el IVA de la comisión del precio final, así que cobrar el
 * precio neto depositaría menos. El importe queda congelado en la orden y
 * el webhook verifica contra él.
 */
export async function createPaymentOrder(params: {
  userName: string
  months: RenewalMonths
  buyerUserId: string
  buyerUsername: string
  bonusMonths?: number
  returnPath?: string
}): Promise<CreatePaymentOrderResult> {
  const config = resolveMercadoPagoConfig()
  const orderId = randomUUID()
  const bonusMonths = params.bonusMonths ?? 0
  // Precio vigente del cliente: el especial si lo tiene (client_metadata),
  // o el general del servidor. La orden congela este importe.
  const unitPriceMxn =
    (await clientLicensePriceMxnOrNull(params.userName)) ?? config.licensePriceMxn
  const netAmount =
    Math.round(unitPriceMxn * params.months * 100) / 100
  const amount = mpTotalMxn(netAmount)
  const title =
    bonusMonths > 0
      ? `Paquete ${params.months} meses + ${bonusMonths} ${
          bonusMonths === 1 ? "mes gratis" : "meses gratis"
        } FlujoTV — ${params.userName}`
      : `Renovación ${params.months} ${
          params.months === 1 ? "mes" : "meses"
        } FlujoTV — ${params.userName}`

  const returnBase = `${config.siteUrl}${params.returnPath ?? "/clientes"}?orden=${orderId}&estado=`

  await pool.query(
    `INSERT INTO mp_orders
       (id, status, user_name, months, bonus_months, amount, currency, buyer_user_id, external_reference)
     VALUES ($1::uuid, 'pending', $2, $3, $4, $5, 'MXN', $6, $1::text)`,
    [orderId, params.userName, params.months, bonusMonths, amount, params.buyerUserId]
  )

  try {
    const response = await mercadoPagoRequest<{
      id?: unknown
      init_point?: unknown
    }>("/checkout/preferences", {
      method: "POST",
      body: {
        items: [
          {
            id: "licencia-flujotv",
            title,
            quantity: 1,
            unit_price: amount,
            currency_id: "MXN",
          },
        ],
        purpose: "wallet_purchase",
        external_reference: orderId,
        auto_return: "approved",
        back_urls: {
          success: `${returnBase}aprobado`,
          failure: `${returnBase}rechazado`,
          pending: `${returnBase}pendiente`,
        },
        notification_url: `${config.siteUrl}/api/mercadopago/webhook`,
        metadata: {
          order_id: orderId,
          user_name: params.userName,
          months: params.months,
          buyer: params.buyerUsername,
        },
      },
    })

    const preferenceId =
      typeof response.data.id === "string" ? response.data.id : ""
    const initPoint =
      typeof response.data.init_point === "string"
        ? response.data.init_point
        : ""

    if (preferenceId.length === 0 || initPoint.length === 0) {
      throw new MercadoPagoError(
        502,
        "invalid_preference",
        "Mercado Pago no devolvió un checkout válido.",
        { details: response.data }
      )
    }

    await pool.query(
      `UPDATE mp_orders SET preference_id = $2, updated_at = now()
        WHERE id = $1`,
      [orderId, preferenceId]
    )

    return {
      orderId,
      initPoint,
      amount,
      currency: "MXN",
    }
  } catch (error) {
    // Sin checkout no hay compra: la orden pendiente se elimina para no
    // dejar filas que nadie va a pagar.
    await pool.query("DELETE FROM mp_orders WHERE id = $1", [orderId])
    throw error
  }
}

/* -------------------------------------------------------------------------- */
/*                Procesamiento de pagos (webhook y conciliación)              */
/* -------------------------------------------------------------------------- */

async function getMercadoPagoPayment(
  paymentId: string
): Promise<MpPaymentPayload | null> {
  const response = await mercadoPagoRequest<unknown>(
    `/v1/payments/${encodeURIComponent(paymentId)}`
  )
  return isRecord(response.data) ? (response.data as MpPaymentPayload) : null
}

async function searchPaymentsByExternalReference(
  orderId: string
): Promise<MpPaymentPayload | null> {
  const response = await mercadoPagoRequest<{ results?: unknown }>(
    `/v1/payments/search?sort=date_created&criteria=desc&external_reference=${encodeURIComponent(orderId)}`
  )
  const results = Array.isArray(response.data.results)
    ? response.data.results
    : []
  // Los resultados llegan del más nuevo al más viejo. Preferimos un pago
  // `approved` aunque no sea el más reciente: en Checkout Pro el comprador
  // puede reintentar dentro del checkout y cada intento es un pago nuevo con
  // la misma `external_reference`; si el último intento fue rechazado pero
  // uno previo se aprobó, ese aprobado es el que debe renovar la orden.
  let newest: MpPaymentPayload | null = null
  for (const row of results) {
    if (!isRecord(row)) continue
    const candidate = row as MpPaymentPayload
    if (newest === null) newest = candidate
    if (candidate.status === "approved") return candidate
  }
  return newest
}

export type PaymentOutcome =
  | "renewed"
  /** Crédito de abono aplicado al saldo del comprador. */
  | "applied"
  | "renewal_failed"
  | "rejected"
  | "cancelled"
  | "in_process"
  | "already_processed"
  | "ignored"
  /**
   * Fallo transitorio del panel con el pago ya confirmado: se agendó un
   * reintento automático (la orden permanece `paid`/`renewal_failed` y el
   * scheduler lo ejecuta con backoff).
   */
  | "retry_scheduled"

/**
 * Vencimiento original de la licencia para verificar la renovación: se lee
 * del panel en el primer intento y se congela en la orden
 * (`renewal_baseline_expires_at`) para que los reintentos comparen contra el
 * original aunque un intento anterior ya hubiera movido el vencimiento (sin
 * esto, un reintento tras una renovación aplicada pero no verificada sería
 * imposible de confirmar).
 *
 * Sin línea base no hay forma de demostrar que el panel aplicó el cambio,
 * así que la renovación no se ejecuta: la orden queda `renewal_failed` y el
 * reintento (idempotente) la recupera.
 */
async function resolveRenewalBaseline(order: MpOrderRow): Promise<{
  raw: string
  ts: number
}> {
  if (order.renewal_baseline_expires_at !== null) {
    const storedTs = Date.parse(order.renewal_baseline_expires_at)
    if (!Number.isNaN(storedTs)) {
      return {
        raw: order.renewal_baseline_expires_at,
        ts: storedTs,
      }
    }
  }

  const read = await readFlujoLicenseExpiration(order.user_name, {
    timeoutMs: RENEWAL_VERIFY_READ_TIMEOUT_MS,
  })
  if (read.raw === null || read.ts === null) {
    throw new MercadoPagoError(
      503,
      "renewal_unverifiable",
      read.raw === null
        ? `No se pudo leer el vencimiento actual de '${order.user_name}' en el panel de licencias; sin esa lectura no se puede confirmar la renovación, así que no se ejecutó.`
        : `El panel de licencias reportó un vencimiento no interpretable ('${read.raw}'); la renovación no se ejecutó.`
    )
  }

  await pool
    .query(
      `UPDATE mp_orders
          SET renewal_baseline_expires_at = $2, updated_at = now()
        WHERE id = $1 AND renewal_baseline_expires_at IS NULL`,
      [order.id, read.raw]
    )
    .catch((error: unknown) => logError("store_renewal_baseline", error))

  return { raw: read.raw, ts: read.ts }
}

/**
 * Comprueba que el panel aplicó la renovación: relee el vencimiento y exige
 * uno distinto (posterior) al original. Hasta `RENEWAL_VERIFY_ATTEMPTS`
 * lecturas con pausa entre ellas porque el panel puede tardar en reflejar el
 * cambio; una lectura que no llega cuenta como intento y se reintenta.
 *
 * Con éxito devuelve el vencimiento nuevo que leyó del panel: es la fecha
 * verificada que se persiste en la orden y muestran los mensajes de éxito.
 */
async function verifyRenewalApplied(
  userName: string,
  baselineTs: number
): Promise<
  | { ok: true; verifiedAt: string }
  | { ok: false; lastRaw: string | null }
> {
  let lastRaw: string | null = null
  for (let attempt = 1; attempt <= RENEWAL_VERIFY_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await delay(RENEWAL_VERIFY_RETRY_DELAY_MS)
    try {
      const read = await readFlujoLicenseExpiration(userName, {
        timeoutMs: RENEWAL_VERIFY_READ_TIMEOUT_MS,
      })
      if (read.ts !== null && read.ts > baselineTs) {
        return { ok: true, verifiedAt: read.raw as string }
      }
      if (read.raw !== null) lastRaw = read.raw
    } catch {
      // Lectura fallida: se reintenta con la siguiente; si agota, el error
      // final reporta la última lectura conocida.
    }
  }
  return { ok: false, lastRaw }
}

/**
 * Ejecuta la renovación de una orden con cobro confirmado. La clave de
 * idempotencia determinista `mp-<orderId>` hace que repetir la llamada
 * (reintento del webhook, conciliación, reintento admin) devuelva la misma
 * renovación en lugar de sumar meses dos veces, así que es seguro invocarla
 * también sobre órdenes `paid` varadas o `renewal_failed`.
 *
 * La clave rota (`mp-<orderId>-r2`, `-r3`, …) SOLO cuando el servicio de
 * licencias rechaza la compra sin ejecutarla (cooldown post-éxito guardado en
 * su caché bajo la clave usada): repetir esa clave re-obtendría el rechazo
 * guardado para siempre. Como el rechazo llega con `months_added: 0` y
 * `attempts: 0`, la compra real nunca usó la clave anterior y rotarla no
 * puede duplicar meses. Las claves de los meses bonus NO rotan: un paso ya
 * ejecutado debe seguir replay-eando su renovación original.
 *
 * Las órdenes de paquete añaden los meses gratis como renovaciones extra de
 * 1 mes con claves derivadas (`mp-<orderId>-b1`, `-b2`, …): cada paso es
 * idempotente por separado, así que una respuesta perdida a mitad del plan
 * se recobra re-ejecutándolo — los pasos ya aplicados devuelven su renovación
 * original y solo los pendientes se ejecutan de verdad.
 *
 * Éxito verificado, no declarado: antes de renovar se congela el vencimiento
 * original de la licencia como línea base y, tras el OK del panel, se relee
 * el vencimiento hasta verlo cambiar. Un panel que responde 200 sin aplicar
 * la renovación deja la orden en `renewal_failed` en lugar de un falso
 * «renovación exitosa».
 */
export async function attemptOrderRenewal(
  order: MpOrderRow,
  paymentId: string | null,
  renewalTimeoutMs?: number,
  opts: { transactionId?: string; trigger?: RenewalTrigger } = {}
): Promise<PaymentOutcome> {
  // Transacción de monitoreo: un id por intento, viaja en el log JSON y en la
  // bitácora `mp_order_events` — el que llama puede aportar el suyo (el canje
  // de cupón lo devuelve al comprador para el seguimiento del caso).
  const transactionId = opts.transactionId ?? newTransactionId()
  const trigger = opts.trigger ?? "webhook"
  // Cerrojo por orden (lock de sesión de Postgres): serializa webhook,
  // conciliación, reintento admin y canje de cupón que intentan renovar la
  // MISMA orden a la vez. Con claves rotadas, dos llamadas en paralelo que
  // derivaran claves distintas podrían ejecutar dos compras reales; con el
  // cerrojo, el segundo intento no entra y se reporta «en curso» (su
  // conciliación/reintento posterior reutiliza la clave ya ejecutada).
  const lockClient = await pool.connect()
  let locked = false
  try {
    const lockResult = await lockClient.query(
      `SELECT pg_try_advisory_lock(hashtext($1)) AS acquired`,
      [`mp-renewal:${order.id}`]
    )
    locked = lockResult.rows[0]?.acquired === true
  } catch (lockError) {
    logError("renewal_lock_acquire", lockError)
  }
  if (!locked) {
    lockClient.release()
    recordOrderEventDetached({
      orderId: order.id,
      transactionId,
      event: "renewal_skipped_busy",
      outcome: "in_process",
      attempt: order.renewal_retry_count + 1,
      detail: { trigger, reason: "otra renovación de la misma orden sigue en curso" },
    })
    log("mercadopago.payment", {
      transaction_id: transactionId,
      order_id: order.id,
      payment_id: paymentId,
      outcome: "in_progress",
      reason: "otra renovación de la misma orden sigue en curso",
    })
    return "in_process"
  }
  try {
    return await runOrderRenewal(order, paymentId, renewalTimeoutMs, {
      transactionId,
      trigger,
    })
  } finally {
    await lockClient
      .query(`SELECT pg_advisory_unlock(hashtext($1))`, [
        `mp-renewal:${order.id}`,
      ])
      .catch((unlockError: unknown) =>
        logError("renewal_lock_release", unlockError)
      )
    lockClient.release()
  }
}

async function runOrderRenewal(
  order: MpOrderRow,
  paymentId: string | null,
  renewalTimeoutMs?: number,
  ctx: { transactionId: string; trigger: RenewalTrigger } = {
    transactionId: newTransactionId(),
    trigger: "webhook",
  }
): Promise<PaymentOutcome> {
  const { transactionId, trigger } = ctx
  try {
    // Abono de saldo (months = 0): el cumplimiento NO renueva una licencia,
    // acredita el monto en el saldo de la cuenta del comprador
    // (`/modulos/abonar-saldo`). La marca `months = 0` no colisiona con las
    // órdenes de renovación (validan 1/3/6/12) y el abono es idempotente por
    // orden (`saldo_movimientos.order_id` único), así que reintentos del
    // webhook, conciliación y revisión admin nunca acreditan dos veces.
    if (order.months === 0) {
      const saldo = await applySaldoCredit(order, paymentId)
      log("mercadopago.payment", {
        order_id: order.id,
        payment_id: paymentId,
        user_name: order.user_name,
        months: 0,
        amount: order.amount,
        outcome: saldo.outcome,
      })
      return saldo.outcome
    }
    if (!isRenewalMonths(order.months)) {
      throw new MercadoPagoError(
        500,
        "invalid_months",
        `La orden ${order.id} tiene meses fuera de rango (${order.months}).`
      )
    }
    // Guardia anti-doble-renovación (capa de renovación): si OTRA orden
    // pagada renovó a este usuario dentro de la ventana, la renovación no
    // procede en automático. El fallo es PERMANENTE a propósito (el código
    // queda fuera de los transitorios): el scheduler de reintentos NO debe
    // cruzar la ventana empujando la segunda compra — eso era el doble cobro
    // del caso real (transferencia 16:45 + cupón 16:51 sobre el mismo
    // usuario). El reintento del ADMIN (decisión humana) la cruza y queda
    // trazado en el log.
    const recentRenewal = await findRecentRenewedOrder({
      userName: order.user_name,
      excludeOrderId: order.id,
    })
    if (recentRenewal && trigger !== "admin_retry") {
      recordOrderEventDetached({
        orderId: order.id,
        transactionId,
        event: "renewal_blocked_recent",
        attempt: order.renewal_retry_count + 1,
        detail: {
          trigger,
          recent_order_id: recentRenewal.id,
          recent_method: recentRenewal.method,
          recent_renewed_at: recentRenewal.renewedAt,
          window_minutes: RECENT_RENEWAL_WINDOW_MINUTES,
        },
      })
      log("mercadopago.payment", {
        transaction_id: transactionId,
        order_id: order.id,
        payment_id: paymentId,
        user_name: order.user_name,
        outcome: "renewal_blocked_recent",
        recent_order_id: recentRenewal.id,
      })
      throw new MercadoPagoError(
        409,
        "renewal_recent_duplicated",
        recentRenewalMessage(order.user_name, recentRenewal)
      )
    }
    if (recentRenewal) {
      // Reintento admin: cruza la guardia a conciencia; queda en el log.
      log("mercadopago.payment", {
        transaction_id: transactionId,
        order_id: order.id,
        user_name: order.user_name,
        outcome: "renewal_recent_bypassed_admin",
        recent_order_id: recentRenewal.id,
      })
    }
    const bonusMonths =
      Number.isInteger(order.bonus_months) && order.bonus_months > 0
        ? order.bonus_months
        : 0
    const renewalSteps: { months: RenewalMonths; idempotencyKey: string }[] = [
      {
        months: order.months as RenewalMonths,
        idempotencyKey: renewalIdempotencyKey(
          order.id,
          order.renewal_key_attempts
        ),
      },
      ...Array.from({ length: bonusMonths }, (_, index) => ({
        months: 1 as RenewalMonths,
        idempotencyKey: `mp-${order.id}-b${index + 1}`,
      })),
    ]
    const baselineStartedAt = Date.now()
    const baseline = await resolveRenewalBaseline(order)
    recordOrderEventDetached({
      orderId: order.id,
      transactionId,
      event: "renewal_started",
      attempt: order.renewal_retry_count + 1,
      detail: {
        trigger,
        months: order.months,
        bonus_months: bonusMonths,
        idempotency_key: renewalSteps[0]?.idempotencyKey ?? null,
        key_attempts: order.renewal_key_attempts,
        baseline: baseline.raw,
        baseline_read_ms: Date.now() - baselineStartedAt,
      },
    })
    const panelStartedAt = Date.now()
    for (const step of renewalSteps) {
      await renewFlujoLicense({
        userName: order.user_name,
        months: step.months,
        idempotencyKey: step.idempotencyKey,
        timeoutMs: renewalTimeoutMs,
      })
    }
    recordOrderEventDetached({
      orderId: order.id,
      transactionId,
      event: "renewal_panel_ok",
      detail: {
        steps: renewalSteps.map((step) => step.idempotencyKey),
        panel_ms: Date.now() - panelStartedAt,
      },
    })
    // Comprobación: releer el vencimiento y exigir que sea distinto al
    // original. Sin esto, un 200 del panel sin renovación real se reportaba
    // como éxito (falso positivo).
    const verification = await verifyRenewalApplied(
      order.user_name,
      baseline.ts
    )
    if (!verification.ok) {
      recordOrderEventDetached({
        orderId: order.id,
        transactionId,
        event: "renewal_verification_inconclusive",
        detail: {
          baseline: baseline.raw,
          last_read: verification.lastRaw,
        },
      })
      throw new MercadoPagoError(
        502,
        "renewal_not_applied",
        `El panel de licencias respondió éxito pero el vencimiento de '${order.user_name}' no cambió (original ${baseline.raw}; última lectura ${verification.lastRaw ?? "sin fecha"}). La renovación no se dio por aplicada: reintenta, la clave de idempotencia evita meses extra.`
      )
    }
    // El guard de estado evita pisar un reembolso reclamado en paralelo:
    // si otro flujo movió la orden a `refunding`/`refunded`, el resultado de
    // la renovación no se escribe (el reembolso ya es dueño de la orden).
    // La fecha verificada queda en la orden: los mensajes de éxito la
    // muestran como evidencia de que el panel realmente movió el vencimiento.
    const renewalClaim = await pool.query(
      `UPDATE mp_orders
          SET status = 'renewed', renewed_at = now(),
              renewal_verified_expires_at = $2,
              renewal_next_retry_at = NULL,
              error = NULL, updated_at = now()
        WHERE id = $1 AND status IN ('paid', 'renewal_failed')`,
      [order.id, verification.verifiedAt]
    )
    if (renewalClaim.rowCount === 0) {
      recordOrderEventDetached({
        orderId: order.id,
        transactionId,
        event: "renewal_ignored",
        outcome: "ignored",
        detail: { reason: "order_claimed_by_refund" },
      })
      log("mercadopago.payment", {
        transaction_id: transactionId,
        order_id: order.id,
        payment_id: paymentId,
        outcome: "ignored",
        reason: "order_claimed_by_refund",
      })
      return "ignored"
    }
    notifyOrderChange(order, "renewed")
    // Aviso persistente al comprador: la campana de la cabecera muestra el
    // resultado con el usuario renovado y el vencimiento nuevo verificado.
    createRenewalNotification({
      buyerUserId: order.buyer_user_id,
      kind: "renewal_success",
      userName: order.user_name,
      months: order.months,
      bonusMonths: bonusMonths,
      verifiedExpiresAt: verification.verifiedAt,
      orderId: order.id,
    })
    // Resultado directo al cliente de una orden de WhatsApp: su licencia
    // quedó renovada hasta la fecha verificada en el panel.
    notifyClientRenewalDetached(
      order,
      `Tu licencia ${order.user_name} fue renovada hasta ${formatFlujoDate(verification.verifiedAt)}. ¡Gracias por tu pago!`
    )
    recordOrderEventDetached({
      orderId: order.id,
      transactionId,
      event: "renewal_renewed",
      outcome: "renewed",
      detail: {
        verified_expires_at: verification.verifiedAt,
        months: order.months,
        bonus_months: bonusMonths,
      },
    })
    log("mercadopago.payment", {
      transaction_id: transactionId,
      order_id: order.id,
      payment_id: paymentId,
      user_name: order.user_name,
      months: order.months,
      bonus_months: bonusMonths,
      outcome: "renewed",
      verified_expires_at: verification.verifiedAt,
    })
    return "renewed"
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Renovación fallida."

    // Mercado Pago reenvía sus notificaciones (entrega at-least-once): un
    // segundo intento puede golpear al panel mientras el primero sigue en
    // curso, y el panel responde «Idempotency-Key está en curso. No se
    // ejecuta una segunda compra.» Eso NO es un fallo de renovación: el
    // intento original sigue vivo y sellará el resultado. Degradar la orden
    // a `renewal_failed` aquí mostraría al comprador un falso «la renovación
    // falló» y quedaría corregido segundos después por el intento en curso.
    // Se deja el estado tal cual (normalmente `paid`): si el intento en
    // curso falla de verdad, él mismo marcará `renewal_failed`; si muere sin
    // respuesta, la conciliación de `paid` varado reintenta a los 10 minutos.
    // «está en curso» = panel de licencias; «operación en curso» = servicio
    // de licencias con otra compra del mismo usuario en vuelo.
    if (/(?:está|operaci[oó]n) en curso/i.test(message)) {
      recordOrderEventDetached({
        orderId: order.id,
        transactionId,
        event: "renewal_in_progress",
        outcome: "in_process",
        attempt: order.renewal_retry_count + 1,
        detail: { trigger, reason: message },
      })
      log("mercadopago.payment", {
        transaction_id: transactionId,
        order_id: order.id,
        payment_id: paymentId,
        outcome: "in_progress",
        reason: message.slice(0, 300),
      })
      // Renovación ATASCADA ya avisada al admin (detector de
      // src/server/mercadopago/renewal-stuck.ts): el sondeo al panel pasa de
      // cada 30 s a SONDEO_ATASCO_SEGUNDOS. Sigue siendo la MISMA clave —el
      // panel no ejecuta una segunda compra—, así el ciclo se cura solo si el
      // panel libera el candado, sin martillar su API (caso real c4ef2ec1: 48
      // intentos en 24 min) ni llenar la bitácora. `updated_at` se toca a
      // propósito: una orden `paid` sin actualizar durante 10 min vuelve a
      // ser elegible por la cláusula de «varada» de listRenewalDueOrders y el
      // ritmo volvería a ser de 30 s. Solo en `paid` (el limbo silencioso);
      // best-effort: si el UPDATE falla, el sondeo sigue a su ritmo de siempre.
      if (order.status === "paid" && order.renewal_stuck_alerted_at !== null) {
        void pool
          .query(
            `UPDATE mp_orders
                SET renewal_next_retry_at =
                      now() + ($2::double precision * interval '1 second'),
                    updated_at = now()
              WHERE id = $1 AND status = 'paid'`,
            [order.id, SONDEO_ATASCO_SEGUNDOS]
          )
          .catch((slowError: unknown) =>
            logError("slow_poll_stuck_renewal", slowError)
          )
      }
      return "in_process"
    }

    // Rechazo sin ejecución (cooldown del panel guardado en su caché bajo la
    // clave usada): la compra real nunca partió, así que la clave se puede
    // rotar para que el próximo reintento no re-obtenga la respuesta guardada
    // para siempre. El tope evita quemar claves infinitas si el comprador
    // insiste dentro del cooldown; al superarlo el mensaje pide esperar y,
    // si persiste, revisión del administrador.
    if (
      isRejectedWithoutExecution(error) &&
      order.renewal_key_attempts < RENEWAL_KEY_MAX_ATTEMPTS
    ) {
      await pool
        .query(
          `UPDATE mp_orders
              SET renewal_key_attempts = renewal_key_attempts + 1, updated_at = now()
            WHERE id = $1 AND status IN ('paid', 'renewal_failed')`,
          [order.id]
        )
        .catch((rotateError: unknown) =>
          logError("rotate_renewal_key", rotateError)
        )
    }

    // Fallo transitorio con presupuesto restante: agenda el reintento
    // automático y NO degrada la orden. El comprador ya pagó; el overlay
    // sigue sondeando la orden `paid` («renovación en curso») y el scheduler
    // (src/server/mercadopago/renewal-scheduler.ts) ejecuta el intento a la
    // hora agendada con la misma clave determinista — sin meses duplicados.
    // Si la agenda no prospera (la orden cambió de estado o el contador ya
    // avanzó por otra vía), cae al sellado `renewal_failed` de abajo.
    if (
      order.renewal_retry_count < RENEWAL_RETRY_DELAYS_MS.length &&
      isTransientRenewalFailure(error)
    ) {
      const delayMs = renewalRetryDelayMs(
        RENEWAL_RETRY_DELAYS_MS[order.renewal_retry_count],
        error
      )
      const scheduled = await pool
        .query(
          `UPDATE mp_orders
              SET renewal_retry_count = renewal_retry_count + 1,
                  renewal_next_retry_at =
                    now() + ($2::double precision * interval '1 second'),
                  error = $3, updated_at = now()
            WHERE id = $1 AND status IN ('paid', 'renewal_failed')
              AND renewal_retry_count = $4`,
          [
            order.id,
            delayMs / 1000,
            message.slice(0, 500),
            order.renewal_retry_count,
          ]
        )
        .catch((scheduleError: unknown) => {
          logError("schedule_renewal_retry", scheduleError)
          return null
        })
      if (scheduled !== null && (scheduled.rowCount ?? 0) > 0) {
        recordOrderEventDetached({
          orderId: order.id,
          transactionId,
          event: "renewal_retry_scheduled",
          outcome: "retry_scheduled",
          attempt: order.renewal_retry_count + 1,
          detail: {
            trigger,
            retry_in_ms: delayMs,
            reason: message,
          },
        })
        log("mercadopago.payment", {
          transaction_id: transactionId,
          order_id: order.id,
          payment_id: paymentId,
          user_name: order.user_name,
          outcome: "retry_scheduled",
          attempt: order.renewal_retry_count + 1,
          retry_in_ms: delayMs,
          reason: message.slice(0, 300),
        })
        return "retry_scheduled"
      }
    }

    const failedClaim = await pool
      .query(
        `UPDATE mp_orders
            SET status = 'renewal_failed', error = $2,
                renewal_next_retry_at = NULL, updated_at = now()
          WHERE id = $1 AND status IN ('paid', 'renewal_failed')`,
        [order.id, message.slice(0, 500)]
      )
      .then((result) => result)
      .catch((updateError: unknown) => {
        logError("update_renewal_failed", updateError)
        return null
      })
    if (failedClaim !== null && failedClaim.rowCount !== null) {
      notifyOrderChange(order, "renewal_failed")
      // Aviso persistente solo en el PRIMER fallo (la orden venía de `paid`):
      // los reintentos que re-fallan sobre `renewal_failed` (conciliación,
      // reintento admin o de la UI) no duplican la notificación.
      if (failedClaim.rowCount > 0 && order.status === "paid") {
        createRenewalNotification({
          buyerUserId: order.buyer_user_id,
          kind: "renewal_failed",
          userName: order.user_name,
          months: order.months,
          error: message,
          orderId: order.id,
        })
        // El cliente de WhatsApp también se entera (primer fallo): sin
        // jerga interna, con la instrucción de contactar a su distribuidor.
        notifyClientRenewalDetached(
          order,
          `Tu pago para ${order.user_name} quedó registrado, pero la renovación no se pudo completar. Tu distribuidor ya fue avisado; te contactará.`
        )
      }
    }
    recordOrderEventDetached({
      orderId: order.id,
      transactionId,
      event: "renewal_failed",
      outcome: "renewal_failed",
      detail: { trigger, reason: message },
    })
    log("mercadopago.payment", {
      transaction_id: transactionId,
      order_id: order.id,
      payment_id: paymentId,
      user_name: order.user_name,
      outcome: "renewal_failed",
      reason: message.slice(0, 300),
    })
    return "renewal_failed"
  }
}

/**
 * Núcleo compartido por el webhook y la conciliación: verifica el pago contra
 * la API de Mercado Pago (nunca contra datos del navegador), reclama la orden
 * con una transición atómica hacia `paid` y renueva la licencia con la clave
 * de idempotencia determinista `mp-<orderId>` para que los reintentos de
 * Mercado Pago nunca dupliquen la renovación.
 */
export async function processPaymentNotification(params: {
  paymentId: string
}): Promise<PaymentOutcome> {
  const payment = await getMercadoPagoPayment(params.paymentId)
  if (!payment) {
    log("mercadopago.payment", {
      payment_id: params.paymentId,
      outcome: "ignored",
      reason: "payment_not_found",
    })
    return "ignored"
  }

  const externalReference =
    typeof payment.external_reference === "string"
      ? payment.external_reference
      : ""

  const paymentStatus =
    typeof payment.status === "string" ? payment.status : ""
  const paymentStatusDetail =
    typeof payment.status_detail === "string" ? payment.status_detail : ""

  if (!UUID_RE.test(externalReference)) {
    // Rama de DEPÓSITOS (blindaje): MP no emite notificaciones por los
    // depósitos a la cuenta (account_fund / money_transfer — verificado en
    // producción: 26 días de logs con depósitos confirmados y cero eventos,
    // y la doc oficial no documenta tal tópico), pero si algún día empieza
    // a emitirlas el pago ya clasificado busca su ÚNICA orden de pago
    // 'verifying' reclamante (comprobante ya validado con su código; por
    // importe exacto + ventana — ver deposit-check.ts). Un pago de
    // checkout sin external_reference legible jamás entra aquí.
    if (
      isDepositLikePayment({
        operationType: payment.operation_type,
        status: payment.status,
        statusDetail: payment.status_detail,
      })
    ) {
      const confirmed = await tryConfirmDepositPayment({
        mpPaymentId: params.paymentId,
        amountMxn: Number(payment.transaction_amount),
        dateApproved:
          typeof payment.date_approved === "string"
            ? payment.date_approved
            : null,
        // El pago se leyó con el token de plataforma: los reclamantes son
        // las órdenes cuya cuenta receptora ES la plataforma.
        sellerUserId: null,
      }).catch(() => null)
      // El ganador del claim avisa: campana al creador (espejo WhatsApp) y
      // WhatsApp directo al pagador si su teléfono está ligado — una
      // confirmación jamás sale en silencio. Solo órdenes 'verifying'
      // (comprobante ya validado con su código) son reclamantes.
      if (confirmed !== null) {
        notifyDepositConfirmed(confirmed)
      }
      log("mercadopago.payment", {
        payment_id: params.paymentId,
        operation_type: payment.operation_type ?? null,
        outcome: "ignored",
        reason:
          confirmed === null ? "deposit_no_matching_order" : "deposit_order_confirmed",
        deposit_order_id: confirmed?.id ?? null,
        deposit_order_code: confirmed?.code ?? null,
      })
      return "ignored"
    }
    log("mercadopago.payment", {
      payment_id: params.paymentId,
      outcome: "ignored",
      reason: "no_external_reference",
    })
    return "ignored"
  }

  const order = await getMpOrder(externalReference)
  if (!order) {
    log("mercadopago.payment", {
      payment_id: params.paymentId,
      external_reference: externalReference,
      outcome: "ignored",
      reason: "unknown_order",
    })
    return "ignored"
  }

  if (paymentStatus !== "approved") {
    // Pago no aprobado (rechazado, cancelado o aún en proceso). Solo sella
    // una orden `pending`: nunca degrada una orden pagada, en renovación o
    // renovada por una notificación vieja de un intento rechazado.
    if (order.status !== "pending") {
      log("mercadopago.payment", {
        order_id: order.id,
        payment_id: params.paymentId,
        payment_status: paymentStatus,
        outcome: "already_processed",
      })
      return "already_processed"
    }
    if (paymentStatus === "rejected" || paymentStatus === "cancelled") {
      const next = paymentStatus === "rejected" ? "rejected" : "cancelled"
      void pool
        .query(
          `UPDATE mp_orders
              SET status = $2, payment_id = $3, payment_status = $4, updated_at = now()
            WHERE id = $1 AND status = 'pending'`,
          [order.id, next, params.paymentId, paymentStatus]
        )
        .then(() => notifyOrderChange(order, next))
        .catch((error: unknown) => logError("update_rejected_order", error))
      log("mercadopago.payment", {
        order_id: order.id,
        payment_id: params.paymentId,
        payment_status: paymentStatus,
        status_detail: paymentStatusDetail,
        outcome: next,
      })
      return next
    }
    void pool
      .query(
        `UPDATE mp_orders
            SET payment_id = $2, payment_status = $3, updated_at = now()
          WHERE id = $1 AND status = 'pending'`,
        [order.id, params.paymentId, paymentStatus]
      )
      .catch((error: unknown) => logError("update_payment_status", error))
    log("mercadopago.payment", {
      order_id: order.id,
      payment_id: params.paymentId,
      payment_status: paymentStatus,
      status_detail: paymentStatusDetail,
      outcome: "in_process",
    })
    return "in_process"
  }

  // Verificación de importe y moneda contra la orden: un pago ajeno o con
  // otro monto no toca la orden y queda registrado para revisión.
  const paidAmount = Number(payment.transaction_amount)
  const paidCurrency =
    typeof payment.currency_id === "string" ? payment.currency_id : ""
  if (
    !Number.isFinite(paidAmount) ||
    Math.abs(paidAmount - order.amount) > 0.009 ||
    paidCurrency !== order.currency
  ) {
    log("mercadopago.payment", {
      order_id: order.id,
      payment_id: params.paymentId,
      outcome: "ignored",
      reason: "amount_mismatch",
      expected_amount: order.amount,
      paid_amount: payment.transaction_amount ?? null,
      paid_currency: paidCurrency,
    })
    return "ignored"
  }

  // Transición atómica hacia `paid`. El claim incluye `rejected` y
  // `cancelled` a propósito: en Checkout Pro el comprador puede reintentar un
  // pago rechazado y el reintento aprobado debe poder recuperar la orden.
  // Si otro webhook ya reclamó la orden, 0 filas.
  const claim = await pool.query(
    `UPDATE mp_orders
        SET status = 'paid', payment_id = $2, payment_status = $3, updated_at = now()
      WHERE id = $1 AND status IN ('pending', 'rejected', 'cancelled')`,
    [order.id, params.paymentId, paymentStatus]
  )
  if (claim.rowCount === 0) {
    // ¿Orden ya renovada, varada en `paid` (un crash o deploy cortó el
    // proceso entre el cobro y la renovación) o `renewal_failed` que MP
    // está notificando de nuevo? En los tres casos reintentar la renovación
    // es seguro: la clave determinista evita duplicar meses.
    const current = await getMpOrder(order.id)
    if (
      current &&
      (current.status === "paid" || current.status === "renewal_failed")
    ) {
      return attemptOrderRenewal(current, params.paymentId, undefined, {
        trigger: "webhook",
      })
    }
    log("mercadopago.payment", {
      order_id: order.id,
      payment_id: params.paymentId,
      outcome: "already_processed",
    })
    return "already_processed"
  }

  // Cobro confirmado: renovar.
  const claimed = (await getMpOrder(order.id)) ?? order
  return attemptOrderRenewal(claimed, params.paymentId, undefined, {
    trigger: "webhook",
  })
}

/* -------------------------------------------------------------------------- */
/*                              Conciliación                                   */
/* -------------------------------------------------------------------------- */

/**
 * Red de seguridad en dos frentes, al consultar la orden:
 * - `pending` antigua: el webhook puede haberse perdido; se busca el pago por
 *   `external_reference` en la API de MP y se procesa como si hubiera llegado
 *   la notificación.
 * - `paid` varada: un crash o `pm2 reload` cortó el proceso entre el cobro y
 *   la renovación; el pago ya está verificado, así que se reintenta la
 *   renovación (seguro por la clave determinista) pasado un margen prudente
 *   para no pisa una renovación en curso.
 */
export async function reconcilePendingOrder(
  order: MpOrderRow
): Promise<MpOrderRow> {
  if (order.status === "pending") {
    if (Date.now() - Date.parse(order.created_at) >= RECONCILE_AFTER_MS) {
      try {
        const payment = await searchPaymentsByExternalReference(order.id)
        if (payment) {
          const paymentId =
            typeof payment.id === "number" ? String(payment.id) : ""
          if (paymentId.length > 0) {
            await processPaymentNotification({ paymentId })
          }
        }
      } catch (error) {
        logError(`reconcile_order_${order.id}`, error)
      }
    }
  } else if (
    order.status === "paid" &&
    Date.now() - Date.parse(order.updated_at) >= STUCK_PAID_AFTER_MS
  ) {
    try {
      await attemptOrderRenewal(
        order,
        order.payment_id === null ? null : String(order.payment_id),
        undefined,
        { trigger: "reconcile" }
      )
    } catch (error) {
      logError(`reconcile_stuck_paid_${order.id}`, error)
    }
  }
  const fresh = await getMpOrder(order.id)
  return fresh ?? order
}

/* -------------------------------------------------------------------------- */
/*                          Reintento admin de renovación                      */
/* -------------------------------------------------------------------------- */

/**
 * Reintenta la renovación de una orden `renewal_failed` o de una orden
 * `paid` varada (cobro ya hecho cuya renovación quedó cortada, p. ej. por un
 * deploy durante la llamada al panel). No vuelve a cobrar: re-ejecuta la
 * llamada al panel con la misma clave de idempotencia determinista.
 */
export async function retryOrderRenewal(
  orderId: string,
  opts: { admin?: boolean } = {}
): Promise<MpOrderRow> {
  const order = await getMpOrder(orderId)
  if (!order) {
    throw new MercadoPagoError(404, "not_found", "La orden no existe.")
  }
  if (order.status !== "renewal_failed" && order.status !== "paid") {
    throw new MercadoPagoError(
      409,
      "invalid_order_status",
      `Solo se pueden reintentar órdenes con renovación fallida o varadas en pagado (estado actual: ${order.status}).`
    )
  }

  // Reintento manual: el presupuesto de reintentos automáticos se renueva —
  // un fallo transitorio durante este intento vuelve a agendarse solo en
  // lugar de rebotar al `renewal_failed` que el admin acaba de intervenir.
  await pool
    .query(
      `UPDATE mp_orders
          SET renewal_retry_count = 0, renewal_next_retry_at = NULL,
              updated_at = now()
        WHERE id = $1 AND status IN ('paid', 'renewal_failed')`,
      [order.id]
    )
    .catch((resetError: unknown) =>
      logError(`reset_renewal_retries_${order.id}`, resetError)
    )
  order.renewal_retry_count = 0
  order.renewal_next_retry_at = null

  const outcome = await attemptOrderRenewal(
    order,
    order.payment_id === null ? null : String(order.payment_id),
    undefined,
    {
      // admin_retry = decisión humana: cruza la guardia anti-doble.
      // buyer_retry = reintento del comprador: sigue sujeto a la guardia.
      trigger: opts.admin ? "admin_retry" : "buyer_retry",
    }
  )

  log("mercadopago.order_retry", {
    order_id: order.id,
    user_name: order.user_name,
    outcome,
  })

  const fresh = await getMpOrder(order.id)
  return fresh ?? order
}

/* -------------------------------------------------------------------------- */
/*                    Scheduler de cumplimiento de renovaciones                */
/* -------------------------------------------------------------------------- */

/**
 * Órdenes cuyo cumplimiento toca ejecutar ya:
 * - Reintentos automáticos vencidos (fallo transitorio del panel agendado;
 *   en `paid` normalmente, o `renewal_failed` re-intentado).
 * - Órdenes `paid` varadas (un crash o deploy cortó el proceso entre el
 *   cobro y la renovación): mismo margen que la conciliación por lectura.
 *
 * El cerrojo por orden dentro de `attemptOrderRenewal` deduplica contra
 * webhook, conciliación por lectura y reintento admin en curso.
 */
export async function listRenewalDueOrders(limit = 5): Promise<MpOrderRow[]> {
  const result = await pool.query(
    `SELECT * FROM mp_orders
      WHERE (status = 'paid' AND (
              (renewal_next_retry_at IS NOT NULL AND renewal_next_retry_at <= now())
           OR updated_at <= now() - ($1::double precision * interval '1 second')
            ))
         OR (status = 'renewal_failed'
             AND renewal_next_retry_at IS NOT NULL
             AND renewal_next_retry_at <= now())
      ORDER BY renewal_next_retry_at ASC NULLS LAST, updated_at ASC
      LIMIT $2`,
    [STUCK_PAID_AFTER_MS / 1000, limit]
  )
  return result.rows.map((row) => parseRow(row))
}

/**
 * Retención de la bitácora de transacciones (`mp_order_events`): los eventos
 * más viejos que esto se podan. La bitácora es de seguimiento (soporte y
 * monitoreo), no de auditoría contable: 90 días cubre con holgura cualquier
 * caso en revisión y evita el crecimiento sin límite.
 */
const ORDER_EVENTS_RETENTION_DAYS = 90

/**
 * Poda de la bitácora al menos una vez por hora (el tick del scheduler corre
 * cada 30 s): throttle en memoria — válido porque el servidor es un único
 * Node bajo pm2, igual que el propio scheduler.
 */
let lastOrderEventsPruneAt = 0
const ORDER_EVENTS_PRUNE_EVERY_MS = 60 * 60_000

/**
 * Una pasada del scheduler: ejecuta el cumplimiento vencido, secuencial a
 * propósito (el panel es lento; sin stampede). Cada intento exitoso sella
 * `renewed`; uno transitorio re-agenda con backoff; uno permanente (o con
 * presupuesto agotado) sella `renewal_failed` y notifica como hoy. De paso,
 * como máximo una vez por hora, poda los eventos de bitácora vencidos.
 */
export async function renewalSchedulerTick(): Promise<number> {
  const orders = await listRenewalDueOrders()
  for (const order of orders) {
    try {
      await attemptOrderRenewal(
        order,
        order.payment_id === null ? null : String(order.payment_id),
        undefined,
        { trigger: "scheduler" }
      )
    } catch (error) {
      logError(`renewal_scheduler_${order.id}`, error)
    }
  }
  if (Date.now() - lastOrderEventsPruneAt >= ORDER_EVENTS_PRUNE_EVERY_MS) {
    lastOrderEventsPruneAt = Date.now()
    await pool
      .query(
        `DELETE FROM mp_order_events
          WHERE created_at < now() - ($1::double precision * interval '1 day')`,
        [ORDER_EVENTS_RETENTION_DAYS]
      )
      .catch((error: unknown) => logError("prune_order_events", error))
  }
  return orders.length
}

/* -------------------------------------------------------------------------- */
/*                       Órdenes por transferencia bancaria                    */
/* -------------------------------------------------------------------------- */

export interface CreatedTransferOrder {
  orderId: string
  amount: number
  currency: string
  /**
   * true = la orden YA existía para este concepto de pago (reenvío del
   * comprobante tras una respuesta perdida, o concepto consumido por ella):
   * no se creó otra ni se re-escaneó. El comprador continúa con su estado
   * real en lugar de duplicar el pago.
   */
  replayed: boolean
  /** Estado actual de la orden (una recién creada es `pending`). */
  status: MpOrderStatus
  /** Motivos ya registrados (orden rechazada o en revisión). */
  reasons: string[]
}

function isUniqueViolationPg(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505"
  )
}

/** Orden de transferencia ligada a un concepto de pago (para el replay). */
async function findTransferOrderByConcept(
  conceptId: string
): Promise<MpOrderRow | null> {
  const result = await pool.query(
    `SELECT * FROM mp_orders
      WHERE concept_id = $1::uuid AND method = 'transferencia'
      ORDER BY created_at ASC
      LIMIT 1`,
    [conceptId]
  )
  const row = result.rows[0]
  return row ? parseRow(row as Record<string, unknown>) : null
}

/**
 * Respuesta de replay: el estado REAL de la orden ya existente. Para una
 * rechazada o en revisión incluye los motivos guardados del escaneo (o el
 * motivo del admin) para que el comprador vea el veredicto en lugar de
 * re-enviar el mismo comprobante.
 */
async function transferReplayPayload(
  order: MpOrderRow
): Promise<CreatedTransferOrder> {
  const reasons: string[] = []
  if (order.status === "rejected" || order.status === "pending") {
    const scanRow = await pool.query<{ scan_result: unknown }>(
      `SELECT scan_result FROM mp_orders WHERE id = $1::uuid`,
      [order.id]
    )
    const scan = scanRow.rows[0]?.scan_result
    const scanReasons =
      scan && typeof scan === "object"
        ? (scan as { reasons?: unknown }).reasons
        : null
    if (Array.isArray(scanReasons)) {
      for (const item of scanReasons.slice(0, 6)) {
        if (typeof item === "string" && item.length > 0) reasons.push(item)
      }
    }
    if (reasons.length === 0 && typeof order.error === "string" && order.error) {
      reasons.push(order.error)
    }
  }
  return {
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    replayed: true,
    status: order.status,
    reasons,
  }
}

/** Replay por id: puerta del reenvío con el concepto YA consumido. */
export async function getTransferOrderReplayPayload(
  orderId: string
): Promise<CreatedTransferOrder | null> {
  const order = await getMpOrder(orderId)
  if (!order || order.method !== "transferencia") return null
  return transferReplayPayload(order)
}

/**
 * Crea la orden `pending` de una transferencia bancaria: el comprobante ya
 * está guardado (`ticket_file_id`) y la renovación ocurre solo cuando el
 * admin aprueba la revisión (`approveTransferOrder`), nunca al subirlo.
 * La orden queda ligada al concepto de pago validado en la puerta
 * (`concept_id`/`concept_code`), que el escaneo del comprobante exige y que
 * se anula cuando la orden termina. El importe queda congelado en la orden,
 * igual que en Mercado Pago. `bonusMonths` > 0 marca un paquete del módulo
 * «Paquetes FlujoTV».
 */
export async function createTransferOrder(params: {
  userName: string
  months: RenewalMonths
  buyerUserId: string
  ticketFileId: string
  bonusMonths?: number
  conceptId?: string
  conceptCode?: string
  /** Origen de la orden (`ORDER_ORIGIN_WA_CLIENTE*` en el flujo de clientes). */
  origin?: string
}): Promise<CreatedTransferOrder> {
  // Idempotencia por concepto (replay): el concepto es la llave de la
  // intención de compra. Reenviar el comprobante tras una respuesta perdida
  // (o un doble clic) devuelve la orden ORIGINAL en lugar de crear otra —
  // dos órdenes con el mismo comprobante eran dos escaneos y potencialmente
  // dos aprobaciones (caso real: LVP9 generó `renewed` + `rejected` a 25 s).
  if (params.conceptId) {
    const existing = await findTransferOrderByConcept(params.conceptId)
    if (existing) {
      log("mercadopago.transfer_replay", {
        order_id: existing.id,
        user_name: params.userName,
        status: existing.status,
      })
      return transferReplayPayload(existing)
    }
  }

  const orderId = randomUUID()
  const bonusMonths = params.bonusMonths ?? 0
  const amount =
    Math.round(
      ((await clientLicensePriceMxnOrNull(params.userName)) ??
        resolveMercadoPagoConfig().licensePriceMxn) *
        params.months *
        100
    ) / 100

  try {
    await pool.query(
      `INSERT INTO mp_orders
         (id, status, method, user_name, months, bonus_months, amount, currency, buyer_user_id,
          external_reference, ticket_file_id, concept_id, concept_code, origin)
       VALUES ($1::uuid, 'pending', 'transferencia', $2, $3, $4, $5, 'MXN', $6,
               $1::text, $7::uuid, $8::uuid, $9, $10)`,
      [
        orderId,
        params.userName,
        params.months,
        bonusMonths,
        amount,
        params.buyerUserId,
        params.ticketFileId,
        params.conceptId ?? null,
        params.conceptCode ?? null,
        params.origin ?? null,
      ]
    )
  } catch (error) {
    // Carrera de dos envíos con el mismo concepto activo: el índice único
    // `mp_orders_concept_id_unique_idx` deja pasar solo al ganador y el
    // perdedor responde con SU orden (replay) en lugar de un error 500 que
    // el comprador reintentaría de nuevo.
    if (isUniqueViolationPg(error) && params.conceptId) {
      const winner = await findTransferOrderByConcept(params.conceptId)
      if (winner) {
        log("mercadopago.transfer_replay", {
          order_id: winner.id,
          user_name: params.userName,
          status: winner.status,
          raced: true,
        })
        return transferReplayPayload(winner)
      }
    }
    throw error
  }

  notifyOrderChange({ id: orderId, user_name: params.userName }, "pending")

  return {
    orderId,
    amount,
    currency: "MXN",
    replayed: false,
    status: "pending",
    reasons: [],
  }
}

export interface TransferScanSummary {
  /** approved | rejected | error (resultado del escaneo LLM del ticket). */
  status: string
  /** Motivos legibles del rechazo automático (vacío si approved/error). */
  reasons: string[]
  model: string | null
  at: string | null
}

export interface TransferOrderPublic {
  id: string
  status: MpOrderStatus
  user_name: string
  months: number
  /** Meses gratis del paquete (0 en renovaciones individuales). */
  bonus_months: number
  amount: number
  currency: string
  buyer_username: string | null
  /** Concepto de pago de 4 caracteres (null en órdenes previas al concepto). */
  concept_code: string | null
  /** Billetera destino del abono (`months = 0`); null en renovaciones. */
  saldo_tipo: "tokens" | "cupones" | null
  ticket:
    | { id: string; fileName: string; mimeType: string; sizeBytes: number }
    | null
  /** Resultado del escaneo automático del comprobante (null si no hubo). */
  scan: TransferScanSummary | null
  error: string | null
  created_at: string
}

interface TransferJoinRow extends Record<string, unknown> {
  buyer_username: string | null
  ticket_file_name: string | null
  ticket_mime_type: string | null
  ticket_size_bytes: number | null
}

function parseScanSummary(row: TransferJoinRow): TransferScanSummary | null {
  const status = row.scan_status
  if (typeof status !== "string" || status.length === 0) return null
  let reasons: string[] = []
  if (isRecord(row.scan_result) && Array.isArray(row.scan_result.reasons)) {
    reasons = row.scan_result.reasons
      .filter((item): item is string => typeof item === "string")
      .slice(0, 6)
  }
  return {
    status,
    reasons,
    model: typeof row.scan_model === "string" ? row.scan_model : null,
    at:
      row.scan_at === null || row.scan_at === undefined
        ? null
        : new Date(row.scan_at as string).toISOString(),
  }
}

function parseTransferRow(row: TransferJoinRow): TransferOrderPublic {
  const order = parseRow(row)
  const ticketId = order.ticket_file_id
  return {
    id: order.id,
    status: order.status,
    user_name: order.user_name,
    months: order.months,
    bonus_months: order.bonus_months,
    amount: order.amount,
    currency: order.currency,
    buyer_username:
      typeof row.buyer_username === "string" && row.buyer_username.length > 0
        ? row.buyer_username
        : null,
    concept_code: order.concept_code,
    saldo_tipo: order.saldo_tipo,
    ticket:
      ticketId &&
      typeof row.ticket_file_name === "string" &&
      typeof row.ticket_mime_type === "string"
        ? {
            id: ticketId,
            fileName: row.ticket_file_name,
            mimeType: row.ticket_mime_type,
            sizeBytes: Number(row.ticket_size_bytes ?? 0),
          }
        : null,
    scan: parseScanSummary(row),
    error: order.error,
    created_at: order.created_at,
  }
}

/** Transferencias pendientes de revisión, las más nuevas primero (admin). */
export async function listPendingTransferOrders(): Promise<
  TransferOrderPublic[]
> {
  const result = await pool.query<TransferJoinRow>(
    `SELECT o.*, u.username AS buyer_username,
            f.file_name AS ticket_file_name, f.mime_type AS ticket_mime_type,
            f.size_bytes AS ticket_size_bytes
       FROM mp_orders o
       LEFT JOIN users u ON u.id = o.buyer_user_id
       LEFT JOIN user_files f ON f.id = o.ticket_file_id
      WHERE o.method = 'transferencia' AND o.status = 'pending'
      ORDER BY o.created_at DESC
      LIMIT 50`
  )
  return result.rows.map(parseTransferRow)
}

/**
 * Núcleo compartido del débito de `users.saldo_cupones` (canje de cupón y
 * renovación de cliente por WhatsApp): débito condicional + `saldo_movimientos`
 * con `order_id`, cuya clave única es la cerradura contra un débito doble.
 * Debe correr DENTRO de la transacción que crea/reclama la orden. El advisory
 * lock del comprador lo toman los llamadores (`pg_advisory_xact_lock` es
 * reentrante dentro de la misma transacción, así que quien ya lo tomó no
 * cambia de semántica).
 */
async function debitSaldoCuponesInTx(
  tx: PoolClientLike,
  input: {
    userId: string
    orderId: string
    amount: number
    note: string
    /** Error para saldo insuficiente; recibe el saldo vigente leído. */
    insufficient: (currentBalance: number) => MercadoPagoError
  }
): Promise<void> {
  const debited = await tx.query(
    `UPDATE users SET saldo_cupones = saldo_cupones - $2
      WHERE id = $1::uuid AND saldo_cupones >= $2
      RETURNING saldo_cupones AS saldo`,
    [input.userId, input.amount]
  )
  if ((debited.rowCount ?? 0) === 0) {
    const current = await tx.query(
      "SELECT saldo_cupones FROM users WHERE id = $1::uuid",
      [input.userId]
    )
    throw input.insufficient(Number(current.rows[0]?.saldo_cupones ?? 0))
  }
  const balanceAfter = Number(debited.rows[0]?.saldo ?? Number.NaN)
  if (!Number.isFinite(balanceAfter)) {
    throw new MercadoPagoError(
      500,
      "saldo_lectura_invalida",
      "La base no devolvió el saldo en cupones actualizado."
    )
  }
  await tx.query(
    `INSERT INTO saldo_movimientos
        (user_id, order_id, kind, tipo, amount, balance_after, note)
      VALUES ($1::uuid, $2::uuid, 'cargo', 'cupones', $3, $4, $5)`,
    [input.userId, input.orderId, input.amount, balanceAfter, input.note]
  )
}

/**
 * Débito interno al distribuidor por una renovación de CLIENTE: su pago por
 * WhatsApp llegó a la cuenta del distribuidor, pero el costo de la licencia
 * se le descuenta de `users.saldo_cupones` (la billetera exclusiva de
 * licencias FlujoTV). Mismo patrón transaccional de `createCouponOrder`:
 * advisory lock del comprador (serializa contra abonos, ajustes y canjes de
 * cupón) + débito atómico del núcleo compartido. Debe correr DENTRO de la
 * transacción que reclama la orden hacia `paid`: sin saldo, el ROLLBACK del
 * llamador deja la orden `pending` (revisión admin) y este helper lanza
 * `saldo_insuficiente_distribuidor`.
 */
async function debitDistributorForClientOrder(
  tx: PoolClientLike,
  buyerUserId: string,
  orderId: string,
  cost: number,
  userName: string
): Promise<void> {
  // Llave de 32 bits derivada del uuid del comprador (la misma de los
  // abonos y de `createCouponOrder`).
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [buyerUserId])

  const mxn = (value: number) =>
    value.toLocaleString("es-MX", { style: "currency", currency: "MXN" })
  await debitSaldoCuponesInTx(tx, {
    userId: buyerUserId,
    orderId,
    amount: cost,
    note: `Renovación de cliente ${userName} por WhatsApp`,
    insufficient: (currentBalance) =>
      new MercadoPagoError(
        409,
        "saldo_insuficiente_distribuidor",
        `Saldo en cupones insuficiente: la renovación del cliente ${userName} debita ${mxn(cost)} de tu saldo, pero tienes ${mxn(currentBalance)}. Abona saldo en cupones desde «Abonar saldo» y aprueba la transferencia en «Transferencias por revisar».`
      ),
  })
}

/**
 * Depósito de MP que confirmó la verificación (el verificador en background
 * o el chequeo inmediato): se registra junto al claim hacia `paid` para la
 * reserva exclusiva del ID (índice único parcial).
 */
interface TransferDepositEvidence {
  mpPaymentId: number | null
  mpDepositAt: string | null
}

/**
 * Aprobación de una transferencia de CLIENTE (`origin='wa_cliente'`): claim
 * hacia `paid` + débito del saldo del distribuidor en UNA transacción. Sin
 * saldo suficiente el claim se revierte (la orden sigue `pending` con el
 * motivo en `error`), el distribuidor recibe el aviso (campana + WhatsApp)
 * y el cliente se entera de que su renovación llegará en breve; el admin
 * puede aprobarla a mano después con el mismo débito.
 */
async function approveClientTransferOrder(
  order: MpOrderRow,
  deposit?: TransferDepositEvidence
): Promise<MpOrderRow> {
  const buyerUserId = order.buyer_user_id as string
  // Costo interno al distribuidor: SIEMPRE el precio general del servidor —
  // el importe cobrado al cliente puede ser un precio especial de Detalles,
  // pero el débito interno no lo sigue.
  const cost = licensePriceMxnOrNull() ?? order.amount

  const tx = await pool.connect()
  try {
    await tx.query("BEGIN")
    await setTenantContextInTx(tx)
    // Claim de depósito atómico y CRUZADO (ver comentario en
    // `confirmPaymentOrderDeposit` de links-pago): advisory lock por ID de
    // pago + re-verificación de reservas dentro del candado.
    if (deposit && deposit.mpPaymentId !== null) {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        String(deposit.mpPaymentId),
      ])
      if (
        await isMpDepositClaimed(tx, String(deposit.mpPaymentId), {
          mpOrderId: order.id,
        })
      ) {
        throw new MercadoPagoError(
          409,
          "deposit_claim_lost",
          "El depósito ya validó otra orden."
        )
      }
    }
    const claim = await tx.query(
      `UPDATE mp_orders
          SET status = 'paid', updated_at = now()
              ${deposit ? ", mp_payment_id = $2, mp_deposit_at = $3::timestamptz" : ""}
        WHERE id = $1 AND status IN ('pending','verifying')`,
      deposit
        ? [order.id, deposit.mpPaymentId, deposit.mpDepositAt]
        : [order.id]
    )
    if ((claim.rowCount ?? 0) === 0) {
      throw new MercadoPagoError(
        409,
        "order_already_processed",
        "La transferencia ya fue procesada por otra revisión."
      )
    }
    await debitDistributorForClientOrder(
      tx,
      buyerUserId,
      order.id,
      cost,
      order.user_name
    )
    await tx.query("COMMIT")
  } catch (error) {
    await tx.query("ROLLBACK").catch(() => {})
    if (error instanceof MercadoPagoError && error.code === "saldo_insuficiente_distribuidor") {
      // El ROLLBACK ya revirtió el claim: la orden vuelve a 'pending' con el
      // motivo visible para la revisión del admin (desde 'verifying' también:
      // sin saldo no hay nada que esperar al depósito — el dinero del cliente
      // llegó, lo que falta es el crédito interno del distribuidor). La
      // evidencia del depósito YA PRESENCIADO se RE-PERSISTE fuera de la
      // transacción fallida (el ROLLBACK la borró): sin esto el depósito
      // vuelve al pool libre y otra orden del mismo importe podría
      // confirmarse con él — un solo dinero validando dos órdenes.
      const degradeQuery = deposit
        ? `UPDATE mp_orders
              SET status = 'pending', error = $2, deposit_next_check_at = NULL,
                  verifying_since = NULL, mp_payment_id = $3,
                  mp_deposit_at = $4::timestamptz, updated_at = now()
            WHERE id = $1 AND status IN ('pending','verifying')`
        : `UPDATE mp_orders
              SET status = 'pending', error = $2, deposit_next_check_at = NULL,
                  verifying_since = NULL, updated_at = now()
            WHERE id = $1 AND status IN ('pending','verifying')`
      await pool
        .query(
          degradeQuery,
          deposit
            ? [
                order.id,
                error.message.slice(0, 500),
                deposit.mpPaymentId,
                deposit.mpDepositAt,
              ]
            : [order.id, error.message.slice(0, 500)]
        )
        .catch((updateError: unknown) =>
          logError("client_transfer_saldo_error", updateError)
        )
      createClientRenewalNotice({
        userId: buyerUserId,
        title: "Saldo insuficiente para renovar a un cliente",
        body: `Tu cliente ${order.user_name} pagó su renovación por WhatsApp (${cost.toLocaleString("es-MX", { style: "currency", currency: "MXN" })}) pero tu saldo en cupones no alcanza para el débito interno. Abona saldo y aprueba la transferencia en «Transferencias por revisar».`,
      })
      notifyClientRenewalDetached(
        order,
        `Tu pago para ${order.user_name} fue recibido. Tu distribuidor completará la renovación en breve; te avisamos por este chat.`
      )
      logError(`client_transfer_saldo ${order.id}`, error)
    }
    throw error
  } finally {
    tx.release()
  }

  // Transferencia exitosa: el concepto de pago queda anulado (consumed) y la
  // siguiente transacción del comprador recibe un código nuevo.
  await consumeTransferConceptByOrder(order.id).catch((error: unknown) =>
    logError(`transfer_concept_consume ${order.id}`, error)
  )

  const claimed = (await getMpOrder(order.id)) ?? { ...order, status: "paid" }
  // Ticket de compra por WhatsApp al pagador (cliente de FlujoTV): detached,
  // nunca frena la renovación ni lanza.
  entregarTicketRenovacion(claimed)
  const outcome = await attemptOrderRenewal(claimed, null, undefined, {
    trigger: "transfer",
  })

  log("mercadopago.transfer_review", {
    order_id: order.id,
    user_name: order.user_name,
    origin: order.origin,
    decision: "approved",
    outcome,
  })

  const fresh = await getMpOrder(order.id)
  return fresh ?? claimed
}

/**
 * Aprueba una transferencia pendiente o en verificación de depósito: reclama
 * la orden hacia `paid` atómicamente y ejecuta la renovación con la clave
 * determinista `mp-<orderId>`. Con renovación fallida la orden queda
 * `renewal_failed` y el reintento admin existente la recupera sin volver a
 * cobrar. `deposit` presente = la aprobación la dispara la CONFIRMACIÓN del
 * depósito (verificador/chequeo inmediato): los IDs del pago de MP viajan en
 * el claim (reserva exclusiva del depósito).
 */
export async function approveTransferOrder(
  orderId: string,
  deposit?: TransferDepositEvidence
): Promise<MpOrderRow> {
  const order = await getMpOrder(orderId)
  if (!order) {
    throw new MercadoPagoError(404, "not_found", "La orden no existe.")
  }
  if (order.method !== "transferencia") {
    throw new MercadoPagoError(
      409,
      "invalid_order_method",
      "La orden no es una transferencia bancaria."
    )
  }
  if (order.status !== "pending" && order.status !== "verifying") {
    throw new MercadoPagoError(
      409,
      "invalid_order_status",
      `Solo se pueden aprobar transferencias pendientes o en verificación de depósito (estado actual: ${order.status}).`
    )
  }

  // Orden de CLIENTE por WhatsApp: claim + débito interno en una transacción.
  if (order.origin === ORDER_ORIGIN_WA_CLIENTE && order.buyer_user_id) {
    return approveClientTransferOrder(order, deposit)
  }

  // Claim de depósito atómico y CRUZADO: advisory lock por ID de pago +
  // re-verificación de reservas dentro del candado (ver
  // `confirmPaymentOrderDeposit` de links-pago — los índices únicos de cada
  // tabla no se ven entre sí y los dos verificadores comparten la cuenta).
  let claim: { rowCount: number | null }
  if (deposit && deposit.mpPaymentId !== null) {
    const tx = await pool.connect()
    try {
      await tx.query("BEGIN")
      await setTenantContextInTx(tx)
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        String(deposit.mpPaymentId),
      ])
      if (
        await isMpDepositClaimed(tx, String(deposit.mpPaymentId), {
          mpOrderId: order.id,
        })
      ) {
        throw new MercadoPagoError(
          409,
          "deposit_claim_lost",
          "El depósito ya validó otra orden."
        )
      }
      claim = await tx.query(
        `UPDATE mp_orders
            SET status = 'paid', updated_at = now(),
                mp_payment_id = $2, mp_deposit_at = $3::timestamptz
          WHERE id = $1 AND status IN ('pending','verifying')`,
        [order.id, deposit.mpPaymentId, deposit.mpDepositAt]
      )
      await tx.query("COMMIT")
    } catch (error) {
      await tx.query("ROLLBACK").catch(() => {})
      throw error
    } finally {
      tx.release()
    }
  } else {
    claim = await pool.query(
      `UPDATE mp_orders
          SET status = 'paid', updated_at = now()
        WHERE id = $1 AND status IN ('pending','verifying')`,
      [order.id]
    )
  }
  if (claim.rowCount === 0) {
    throw new MercadoPagoError(
      409,
      "order_already_processed",
      "La transferencia ya fue procesada por otra revisión."
    )
  }

  // Transferencia exitosa: el concepto de pago queda anulado (consumed) y la
  // siguiente transacción del comprador recibe un código nuevo.
  await consumeTransferConceptByOrder(order.id).catch((error: unknown) =>
    logError(`transfer_concept_consume ${order.id}`, error)
  )

  const claimed = (await getMpOrder(order.id)) ?? order
  // Ticket de compra por WhatsApp al pagador (comprador registrado o cliente
  // de una orden wa_cliente): detached, nunca frena la renovación ni lanza.
  entregarTicketRenovacion(claimed)
  const outcome = await attemptOrderRenewal(claimed, null, undefined, {
    trigger: "transfer",
  })

  log("mercadopago.transfer_review", {
    order_id: order.id,
    user_name: order.user_name,
    decision: "approved",
    outcome,
  })

  const fresh = await getMpOrder(order.id)
  return fresh ?? claimed
}

/** Rechaza una transferencia pendiente o en verificación (sin pago, etc.). */
export async function rejectTransferOrder(
  orderId: string,
  reason: string | null
): Promise<MpOrderRow> {
  const order = await getMpOrder(orderId)
  if (!order) {
    throw new MercadoPagoError(404, "not_found", "La orden no existe.")
  }
  if (order.method !== "transferencia") {
    throw new MercadoPagoError(
      409,
      "invalid_order_method",
      "La orden no es una transferencia bancaria."
    )
  }
  if (order.status !== "pending" && order.status !== "verifying") {
    throw new MercadoPagoError(
      409,
      "invalid_order_status",
      `Solo se pueden rechazar transferencias pendientes o en verificación de depósito (estado actual: ${order.status}).`
    )
  }

  const claim = await pool.query(
    `UPDATE mp_orders
        SET status = 'rejected', error = $2, deposit_next_check_at = NULL, updated_at = now()
      WHERE id = $1 AND status IN ('pending','verifying')`,
    [order.id, reason ? reason.slice(0, 500) : null]
  )
  if (claim.rowCount === 0) {
    throw new MercadoPagoError(
      409,
      "order_already_processed",
      "La transferencia ya fue procesada por otra revisión."
    )
  }

  // Transferencia fallida: el concepto de pago queda anulado (consumed) y la
  // siguiente transacción del comprador recibe un código nuevo.
  await consumeTransferConceptByOrder(order.id).catch((error: unknown) =>
    logError(`transfer_concept_consume ${order.id}`, error)
  )

  notifyOrderChange(order, "rejected")
  // Aviso persistente al comprador: su renovación por transferencia no
  // ocurrió y necesita saberlo sin estar mirando la pantalla.
  createRenewalNotification({
    buyerUserId: order.buyer_user_id,
    kind: "transfer_rejected",
    userName: order.user_name,
    months: order.months,
    error: reason,
    orderId: order.id,
  })
  log("mercadopago.transfer_review", {
    order_id: order.id,
    user_name: order.user_name,
    decision: "rejected",
    reason: reason ? reason.slice(0, 300) : null,
  })

  const fresh = await getMpOrder(order.id)
  return fresh ?? order
}

/* -------------------------------------------------------------------------- */
/*              Verificación de depósito de renovaciones por transferencia     */
/* -------------------------------------------------------------------------- */

/*
 * Espejo de la verificación de depósito de los links de pago
 * (`src/server/links-pago/deposit-*`): tras un comprobante VÁLIDO, la orden
 * pasa a 'verifying' y solo se aprueba cuando el DEPÓSITO aparece acreditado
 * en la cuenta de Mercado Pago del vendedor — el token que consulta la
 * cuenta lo resuelve `transfer-deposit.ts` (credencial propia del
 * distribuidor que recibe el pago, o la de plataforma para los flujos que
 * apuntan a la cuenta del `.env`). Sin credencial consultable la revisión
 * auto-aprueba como siempre (nunca se bloquea una renovación por falta de
 * credencial). El chequeo INMEDIATO corre dentro del turno que aprueba el
 * comprobante; el VERIFICADOR en background (`renewal-deposit-verifier.ts`)
 * sondea la cola con backoff y tras 24 h sin hallazgo devuelve la orden a
 * 'pending' (revisión manual del admin, el flujo de siempre) avisando una
 * sola vez.
 */

/** Escala a revisión manual tras esperar esto sin ver el depósito. */
export const TRANSFER_DEPOSIT_ESCALATE_AFTER_MS = 24 * 60 * 60_000

/** Sondeos en falta (infraestructura o credencial ausente): reprogra a esto. */
export const TRANSFER_DEPOSIT_NO_CREDENTIAL_DELAY_MS = 15 * 60_000

/** Backoff por intentos acumulados sin hallazgo: 2 min ×3, 5 min ×6, 15 min+. */
export function transferDepositNextDelayMs(checks: number): number {
  if (checks < 3) return 2 * 60_000
  if (checks < 9) return 5 * 60_000
  return 15 * 60_000
}

/**
 * Claim atómico `pending → verifying` tras un comprobante válido: fija el
 * inicio de la verificación (base del tope de 24 h) y programa el primer
 * sondeo del verificador con el primer tramo de backoff — el chequeo
 * inmediato ya corre dentro del turno que aprueba el comprobante; sondear
 * de nuevo al instante duplicaría esa consulta y podría ganar la carrera
 * contra él (avisos contradictorios).
 * Null = otro actor ya resolvió la orden.
 */
export async function markTransferOrderVerifying(
  orderId: string
): Promise<MpOrderRow | null> {
  const result = await pool.query(
    `UPDATE mp_orders
        SET status = 'verifying', verifying_since = now(),
            deposit_next_check_at = now() + interval '2 minutes',
            deposit_checks = 0, deposit_escalated_at = NULL, updated_at = now()
      WHERE id = $1 AND method = 'transferencia' AND status = 'pending'
      RETURNING id`,
    [orderId]
  )
  if ((result.rowCount ?? 0) === 0) return null
  return getMpOrder(orderId)
}

/**
 * Registra el resultado de un sondeo sin hallazgo: incrementa el contador
 * (elige el tramo de backoff) y programa el siguiente intento. Solo toca
 * órdenes aún en 'verifying'.
 */
export async function saveTransferOrderDepositCheck(input: {
  orderId: string
  checks: number
  nextCheckAt: Date
}): Promise<void> {
  await pool.query(
    `UPDATE mp_orders
        SET deposit_checks = $2, deposit_next_check_at = $3, updated_at = now()
      WHERE id = $1 AND status = 'verifying'`,
    [input.orderId, input.checks, input.nextCheckAt]
  )
}

/**
 * Escalamiento una sola vez tras el tope de espera: la orden VUELVE a
 * 'pending' (revisión manual del admin, el flujo de siempre: aparece en
 * «Transferencias por revisar» con su comprobante validado) y queda fuera de
 * la cola de sondeo. Devuelve true solo para el primer llamador (los avisos
 * salen una vez).
 */
export async function markTransferDepositEscalated(orderId: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE mp_orders
        SET status = 'pending',
            deposit_escalated_at = now(),
            deposit_next_check_at = NULL,
            verifying_since = NULL,
            error = 'Comprobante válido sin depósito acreditado tras 24 h de verificación: revisión manual.',
            updated_at = now()
      WHERE id = $1 AND method = 'transferencia'
        AND status = 'verifying' AND deposit_escalated_at IS NULL
      RETURNING id`,
    [orderId]
  )
  return (result.rowCount ?? 0) > 0
}

/**
 * Órdenes de transferencia en 'verifying' con sondeo vencido y sin escalar
 * (la cola del verificador), la más atrasada primero, con tope por tick.
 * Sin filtro de credencial en SQL: la resolución por orden (credencial
 * propia del vendedor o plataforma) vive en el verificador — un token
 * revocado entre colas no debe sacar la orden del ciclo.
 */
export async function listDueVerifyingTransferOrders(
  limit = 4
): Promise<MpOrderRow[]> {
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 20)
  const result = await pool.query(
    `SELECT * FROM mp_orders
      WHERE method = 'transferencia' AND status = 'verifying'
        AND deposit_escalated_at IS NULL
        AND deposit_next_check_at IS NOT NULL AND deposit_next_check_at <= now()
      ORDER BY deposit_next_check_at ASC LIMIT $1`,
    [capped]
  )
  return result.rows.map((row) => parseRow(row as Record<string, unknown>))
}

/* -------------------------------------------------------------------------- */
/*                          Órdenes pagadas con cupón                          */
/* -------------------------------------------------------------------------- */

/**
 * Cupones activos. Por ahora solo existe el 0000: compra directa de QA sin
 * catálogo ni vigencia, conmutada con `COUPON_QA_ENABLED` (desactivada por
 * defecto: un código de prueba permanente sería una fuente ilimitada de
 * renovaciones gratis). Cuando exista un catálogo de cupones autorizados se
 * sustituye por la consulta correspondiente (código → descuento/vigencia).
 * Todo canje debita la billetera «saldo en cupones» del comprador.
 */
const ACTIVE_COUPON_CODES = new Set(["0000"])

/**
 * Cupón asignado a los paquetes del módulo «Paquetes FlujoTV»: la forma de
 * pago «Cupón» de ese módulo lo usa para cualquiera de los paquetes (3, 6 o
 * 12 meses). No depende de `COUPON_QA_ENABLED` — el módulo lo ofrece siempre
 * — pero comparte los topes de canjes por comprador del resto de cupones.
 * El código vive en `@/lib/paquetes` (isomórfico) para que la UI muestre
 * exactamente el código que el servidor valida.
 */
const PACKAGE_COUPON_CODE = PAQUETE_COUPON_CODE

export interface CreatedCouponOrder {
  orderId: string
  amount: number
  currency: string
  /**
   * `renewed` = renovación confirmada (solo replays de un canje ya aplicado);
   * `pending` = canje registrado y renovación EN CURSO en el servidor: el
   * cliente sondea `GET /api/mercadopago/orders/{id}` hasta el estado final
   * (los fallos transitorios del panel se reintentan solos con backoff).
   * `renewal_failed` ya NO se devuelve en la creación: reportar fallo mientras
   * la renovación seguía en curso o agendada era la causa de los falsos
   * negativos «El pago no se completó» con la renovación aplicada después.
   */
  status: MpOrderStatus
  /** Razón del fallo de renovación tal como quedó en la orden; null si éxitó. */
  error: string | null
  /**
   * Vencimiento nuevo verificado en el panel (solo con `renewed`): la
   * confirmación lo muestra para que el comprador vea la fecha real.
   */
  verifiedExpiresAt: string | null
  /** Meses pagados de la orden (para etiquetas fieles en el cliente). */
  months: number
  /** Meses gratis de la orden (para etiquetas fieles en el cliente). */
  bonusMonths: number
  /**
   * Id de la transacción de renovación disparada (null si no se disparó):
   * correla la respuesta del comprador con la bitácora `mp_order_events` y
   * el log JSON para el seguimiento del caso.
   */
  transactionId: string | null
  /**
   * true = replay con el mismo `requestId`: la orden ya existía y el saldo
   * en cupones NO se volvió a debitar — el cliente no debe repetir la resta
   * local del saldo.
   */
  replayed: boolean
}

/**
 * Tope diario de canjes de cupón efectivo para un comprador: el override por
 * usuario (`users.coupon_daily_limit`, lo ajusta el admin desde /users) si
 * existe; si no, el valor global del servidor (`COUPON_QA_DAILY_LIMIT`).
 */
export async function couponDailyLimitForBuyer(
  buyerUserId: string
): Promise<number> {
  const result = await pool.query<{ coupon_daily_limit: number | null }>(
    "SELECT coupon_daily_limit FROM users WHERE id = $1::uuid",
    [buyerUserId]
  )
  const override = result.rows[0]?.coupon_daily_limit
  return typeof override === "number" && Number.isInteger(override) && override > 0
    ? override
    : couponQaDailyLimit()
}

/**
 * Tope mensual (acumulado, ventana rodante de 30 días) efectivo para un
 * comprador: el override por usuario (`users.coupon_monthly_limit`) si
 * existe; si no, el valor global del servidor (`COUPON_QA_MONTHLY_LIMIT`).
 */
export async function couponMonthlyLimitForBuyer(
  buyerUserId: string
): Promise<number> {
  const result = await pool.query<{ coupon_monthly_limit: number | null }>(
    "SELECT coupon_monthly_limit FROM users WHERE id = $1::uuid",
    [buyerUserId]
  )
  const override = result.rows[0]?.coupon_monthly_limit
  return typeof override === "number" && Number.isInteger(override) && override > 0
    ? override
    : couponQaMonthlyLimit()
}

/**
 * Renovación pagada con cupón: valida el código, debita el saldo en cupones
 * del comprador (su billetera exclusiva para licencias de FlujoTV) y crea la
 * orden ya `paid` (el cupón ES el pago); después ejecuta la renovación con la
 * clave determinista `mp-<orderId>`. Sin checkout ni revisión: si la
 * renovación contra el panel falla la orden queda `renewal_failed` para el
 * reintento, igual que en los otros métodos (el saldo ya quedó debitado en
 * la creación de la orden y el reintento no vuelve a cobrar).
 *
 * Idempotente por `requestId`: el cliente genera un id por intención de
 * canje y lo conserva entre reintentos (respuesta perdida, doble clic), así
 * que repetir la solicitud devuelve la orden original en lugar de sumar
 * otro mes ni debitar otra vez.
 *
 * Canjes individuales y de paquete: la renovación se dispara DESACOPLADA de
 * la respuesta — el plan completo (línea base + panel + verificación) puede
 * tardar más que el presupuesto ~100 s de Cloudflare y sostener la respuesta
 * producía falsos negativos (respuesta perdida o `retry_scheduled`
 * reportado como fallo con la renovación aplicada después). La respuesta
 * devuelve `pending` + `transactionId` y el cliente sondea la orden; el
 * resultado se sella igual (verified / renewal_failed) en la orden.
 */
export async function createCouponOrder(params: {
  userName: string
  months: RenewalMonths
  buyerUserId: string
  code: string
  requestId: string
  /** Meses gratis del paquete (> 0 marca un canje del módulo de paquetes). */
  bonusMonths?: number
}): Promise<CreatedCouponOrder> {
  const bonusMonths = params.bonusMonths ?? 0
  const code = params.code.trim()
  if (bonusMonths > 0) {
    // Canje de paquete: el cupón asignado es 1010 y el módulo lo ofrece
    // siempre; el cliente no elige código, el servidor lo valida aquí.
    if (code !== PACKAGE_COUPON_CODE) {
      throw new MercadoPagoError(
        422,
        "invalid_coupon",
        "El código de cupón no es válido para paquetes."
      )
    }
  } else {
    if (!isCouponQaEnabled()) {
      throw new MercadoPagoError(
        503,
        "coupon_disabled",
        "El pago con cupón está desactivado en el servidor."
      )
    }

    if (!ACTIVE_COUPON_CODES.has(code)) {
      throw new MercadoPagoError(
        422,
        "invalid_coupon",
        "El código de cupón no es válido."
      )
    }
  }

  // Topes de canjes por comprador: diario (ventana de 24 h) y mensual
  // acumulado (ventana rodante de 30 días). Un código de QA no debe permitir
  // renovaciones ilimitadas aunque esté activado, y repartir canjes en días
  // distintos no debe sortear el techo del mes. Cada tope es por usuario
  // (override del admin desde /users) con fallback al global del servidor.
  //
  // El conteo y el INSERT van en UNA transacción con advisory lock del
  // comprador: sin ella, dos solicitudes concurrentes con distinto
  // request_id pasan ambas el conteo y crean dos órdenes pagadas (cada canje
  // de paquete regala 7-14 meses, así que la carrera cuesta meses, no pesos).
  // Precio vigente del cliente: el especial si lo tiene, o el general.
  const amount =
    Math.round(
      ((await clientLicensePriceMxnOrNull(params.userName)) ??
        resolveMercadoPagoConfig().licensePriceMxn) *
        params.months *
        100
    ) / 100

  const tx = await pool.connect()
  let insertedId: string | null = null
  try {
    await tx.query("BEGIN")
    await setTenantContextInTx(tx)
    // Llave de 32 bits derivada del uuid del comprador; solo serializa el
    // canje de cupones de un mismo comprador.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      params.buyerUserId,
    ])

    const redeemed = await tx.query<{ daily: number; monthly: number }>(
      `SELECT count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS daily,
              count(*)::int AS monthly
         FROM mp_orders
        WHERE method = 'cupon'
          AND buyer_user_id = $1::uuid
          AND created_at >= now() - interval '30 days'`,
      [params.buyerUserId]
    )
    const dailyLimit = await couponDailyLimitForBuyer(params.buyerUserId)
    if ((redeemed.rows[0]?.daily ?? 0) >= dailyLimit) {
      throw new MercadoPagoError(
        429,
        "coupon_limit",
        `Ya canjeaste el máximo de ${dailyLimit} cupones por día.`
      )
    }
    const monthlyLimit = await couponMonthlyLimitForBuyer(params.buyerUserId)
    if ((redeemed.rows[0]?.monthly ?? 0) >= monthlyLimit) {
      throw new MercadoPagoError(
        429,
        "coupon_monthly_limit",
        `Ya canjeaste el máximo de ${monthlyLimit} cupones este mes.`
      )
    }

    // Guardia anti-doble-renovación (capa de canje): si otra orden pagada
    // renovó a este usuario hace segundos/minutos, el canje casi siempre es
    // un pago accidental doble (el comprador no vio que la primera ya
    // aplicó). Se rechaza ANTES del débito: sin orden, sin cargo en cupones,
    // y el comprador recibe el motivo con la espera restante. La carrera con
    // una transferencia aprobándose en paralelo la cierra la guardia dentro
    // de la renovación (capa de renovación), que sella la orden como
    // `renewal_failed` sin empujar a través del cooldown del panel.
    const recentRenewal = await findRecentRenewedOrder({
      userName: params.userName,
    })
    if (recentRenewal) {
      throw new MercadoPagoError(
        409,
        "renovacion_reciente",
        recentRenewalMessage(params.userName, recentRenewal)
      )
    }

    // INSERT con claim por request_id: un reintento con el mismo id no crea
    // una segunda orden (índice único parcial), recupera la existente.
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO mp_orders
         (id, status, method, user_name, months, bonus_months, amount, currency, buyer_user_id,
          external_reference, coupon_code, coupon_request_id)
       VALUES ($1::uuid, 'paid', 'cupon', $2, $3, $4, $5, 'MXN', $6, $1::text, $7, $8)
       ON CONFLICT (coupon_request_id) WHERE method = 'cupon' AND coupon_request_id IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [
        randomUUID(),
        params.userName,
        params.months,
        bonusMonths,
        amount,
        params.buyerUserId,
        code,
        params.requestId,
      ]
    )
    insertedId = inserted.rows[0]?.id ?? null
    if (insertedId) {
      // El cupón ES la forma de pago y su billetera es «saldo en cupones»
      // (la cuenta que paga exclusivamente licencias de FlujoTV): el canje
      // debita el importe de la orden. El cargo vive en la MISMA transacción
      // del INSERT: sin saldo suficiente la orden no se crea (ROLLBACK) y el
      // movimiento queda trazado en `saldo_movimientos` con `order_id`. El
      // advisory lock del comprador ya serializa contra abonos y ajustes de
      // saldo (`applySaldoCredit` / `ajustarSaldoAdmin` usan la misma llave),
      // así que la lectura y el débito no tienen carrera. Los reintentos con
      // el mismo request_id caen en el ON CONFLICT de arriba (`insertedId`
      // null) y NO vuelven a debitar.
      const mxn = (value: number) =>
        value.toLocaleString("es-MX", { style: "currency", currency: "MXN" })
      await debitSaldoCuponesInTx(tx, {
        userId: params.buyerUserId,
        orderId: insertedId,
        amount,
        note: `Pago de licencia FlujoTV con cupón ${code} — ${params.userName}`,
        insufficient: (currentBalance) =>
          new MercadoPagoError(
            422,
            "saldo_insuficiente",
            `Saldo en cupones insuficiente: el cupón debita ese saldo y esta compra cuesta ${mxn(amount)}, pero tu saldo es ${mxn(currentBalance)}. Abona saldo en cupones desde «Abonar saldo» e inténtalo de nuevo.`
          ),
      })
    }
    await tx.query("COMMIT")
  } catch (error) {
    await tx.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    tx.release()
  }

  let order: MpOrderRow | null
  if (insertedId) {
    order = await getMpOrder(insertedId)
  } else {
    // Reintento con el mismo request_id: localiza la orden original del
    // mismo comprador (el índice es global; un id ajeno no filtra nada).
    const replayed = await pool.query<{ id: string }>(
      `SELECT id FROM mp_orders
        WHERE coupon_request_id = $1 AND buyer_user_id = $2::uuid`,
      [params.requestId, params.buyerUserId]
    )
    order = replayed.rows[0] ? await getMpOrder(replayed.rows[0].id) : null
    if (order) {
      log("mercadopago.coupon_replay", {
        order_id: order.id,
        user_name: params.userName,
        coupon: code,
        status: order.status,
      })
    }
  }

  if (!order) {
    throw new MercadoPagoError(
      500,
      "order_not_found",
      "La orden de cupón no pudo crearse."
    )
  }

  // Ticket de compra por WhatsApp al comprador (el débito de su saldo en
  // cupones ES el pago): solo en el INSERT NUEVO — un replay del mismo
  // request_id (re-clic, vía de recuperación del sheet) jamás re-entrega el
  // ticket. Detached: la generación de la imagen tarda 1-3 s y la respuesta
  // del canje y la renovación desacoplada no la esperan; nunca lanza.
  if (insertedId) {
    entregarTicketRenovacion(order)
  }

  // Renovación DESACOPLADA de la respuesta para TODOS los canjes (individuales
  // y paquetes). La renovación completa (lectura de línea base + llamada al
  // panel + verificación) puede tardar 1-4 minutos con el panel lento — más
  // que el presupuesto ~100 s de Cloudflare y que los timeouts propios — así
  // que sostener la respuesta producía falsos negativos: el cupón quedaba
  // registrado y el scheduler terminaba aplicando la renovación sola, pero el
  // comprador ya había visto «El pago no se completó». La respuesta sale de
  // inmediato con `pending` y el cliente sondea
  // `GET /api/mercadopago/orders/{id}` hasta el estado final; los fallos
  // transitorios del panel se reintentan solos con backoff y el
  // `transaction_id` deja la traza completa en la bitácora (`mp_order_events`)
  // y en el log JSON. La conciliación de `paid` varado (10 min) cubre un
  // proceso cortado a mitad del intento.
  if (order.status === "renewed") {
    // Orden ya renovada (replay de un canje aplicado) no vuelve al panel:
    // renovar de nuevo con la misma clave determinista sería un no-op caro.
    return {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      status: "renewed",
      error: null,
      verifiedExpiresAt: order.renewal_verified_expires_at,
      months: order.months,
      bonusMonths: order.bonus_months,
      transactionId: null,
      replayed: true,
    }
  }

  if (order.status === "paid" || order.status === "renewal_failed") {
    // Gate de backoff: un replay (re-clic del comprador, la vía de
    // recuperación que sugiere el sheet) durante la ventana de un reintento
    // ya agendado NO dispara otra renovación — el scheduler la ejecuta a su
    // hora (60 s → 3 min → 10 min) y el sondeo la alcanza. Disparar aquí
    // ejecutaría el plan completo de inmediato y anularía el backoff, con
    // el panel lento y secuencial pagándolo todas las renovaciones.
    const nextRetryAt = order.renewal_next_retry_at
    const retryPending =
      nextRetryAt !== null &&
      Number.isFinite(Date.parse(nextRetryAt)) &&
      Date.parse(nextRetryAt) > Date.now()
    if (!retryPending) {
      const transactionId = newTransactionId()
      recordOrderEventDetached({
        orderId: order.id,
        transactionId,
        event: "coupon_renewal_detached",
        outcome: "pending",
        detail: {
          replayed: insertedId === null,
          months: order.months,
          bonus_months: bonusMonths,
          coupon: code,
        },
      })
      // Renovación sin tope de compras: el canje ya no sostiene la respuesta
      // HTTP (desacoplada), así que el POST al panel usa el default largo
      // (300 s) igual que webhook, scheduler y transferencias. El cap de
      // 60 s anterior abortaba POSTs lentos que el panel terminaría
      // aplicando, gastando un reintento de backoff innecesario.
      void attemptOrderRenewal(order, null, undefined, {
        transactionId,
        trigger: "coupon",
      })
        .then((outcome) => {
          log("mercadopago.coupon_order", {
            transaction_id: transactionId,
            order_id: order.id,
            user_name: order.user_name,
            months: order.months,
            bonus_months: bonusMonths,
            coupon: code,
            outcome,
            via: "detached",
          })
        })
        .catch((error: unknown) => logError("coupon_detached_renewal", error))
      return {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        // La renovación corre en segundo plano (con reintentos automáticos si
        // el panel está lento): el cliente sondea la orden hasta el resultado
        // final — nunca se informa fallo aquí, la renovación no falló: sigue.
        status: "pending",
        error: null,
        verifiedExpiresAt: null,
        months: order.months,
        bonusMonths: order.bonus_months,
        transactionId,
        replayed: insertedId === null,
      }
    }
    // Reintento ya agendado: sin disparo nuevo ni transacción que reportar
    // (el scheduler deja su propia traza cuando ejecute).
    return {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      status: "pending",
      error: null,
      verifiedExpiresAt: null,
      months: order.months,
      bonusMonths: order.bonus_months,
      transactionId: null,
      replayed: true,
    }
  }

  // Invariante: un canje solo existe en paid/renewed/renewal_failed (nace
  // paid, el replay filtra por método cupón y ningún flujo mueve una orden
  // de cupón a otro estado — refundOrder exige mercadopago y
  // rejectTransferOrder transferencia). Un estado imposible falla ruidosamente
  // en lugar de devolver un `pending` no-terminal que dejaría al comprador en
  // un bucle de sondeo sin salida.
  throw new MercadoPagoError(
    500,
    "unexpected_coupon_order_status",
    `La orden de cupón ${order.id} está en un estado no esperado (${order.status}); no se puede renovar desde aquí.`
  )
}

/* -------------------------------------------------------------------------- */
/*                                 Reembolsos                                  */
/* -------------------------------------------------------------------------- */

/**
 * Una orden `refunding` estancada (un crash o deploy cortó el proceso entre
 * el reclamo y la respuesta de MP) se concilia contra la API de MP al
 * pedirse el listado, igual que las `pending` viejas.
 */
const REFUND_RECONCILE_AFTER_MS = 90_000

export interface RefundOrderView {
  id: string
  status: MpOrderStatus
  user_name: string
  months: number
  /** Meses gratis del paquete (0 en renovaciones individuales). */
  bonus_months: number
  amount: number
  currency: string
  payment_id: number | null
  buyer_username: string | null
  /** Billetera destino del abono (`months = 0`); null en renovaciones. */
  saldo_tipo: "tokens" | "cupones" | null
  error: string | null
  refunded_at: string | null
  created_at: string
  updated_at: string
}

interface RefundJoinRow extends Record<string, unknown> {
  buyer_username: string | null
}

function parseRefundRow(row: RefundJoinRow): RefundOrderView {
  const order = parseRow(row)
  return {
    id: order.id,
    status: order.status,
    user_name: order.user_name,
    months: order.months,
    bonus_months: order.bonus_months,
    amount: order.amount,
    currency: order.currency,
    payment_id: order.payment_id,
    buyer_username:
      typeof row.buyer_username === "string" && row.buyer_username.length > 0
        ? row.buyer_username
        : null,
    saldo_tipo: order.saldo_tipo,
    error: order.error,
    refunded_at: order.refunded_at,
    created_at: order.created_at,
    updated_at: order.updated_at,
  }
}

interface MpRefundPayload {
  id?: unknown
  payment_id?: unknown
  amount?: unknown
  status?: unknown
}

/**
 * Lista de reembolsos de un pago (`GET /v1/payments/{id}/refunds`). La API
 * ha devuelto un array directo o un objeto con `refunds`; se aceptan ambos.
 */
function parseRefundList(data: unknown): MpRefundPayload[] {
  const list = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.refunds)
      ? data.refunds
      : []
  return list.filter(isRecord) as MpRefundPayload[]
}

function refundedTotalFrom(refunds: MpRefundPayload[]): number {
  return refunds.reduce((sum, refund) => {
    const amount = Number(refund.amount)
    const status = typeof refund.status === "string" ? refund.status : ""
    if (!Number.isFinite(amount) || status === "rejected") return sum
    return sum + amount
  }, 0)
}

/**
 * Extrae el reembolso relevante de una respuesta de MP: el reembolso directo,
 * un array de reembolsos o el pago con su lista `refunds` (en los dos últimos
 * casos importa el último, el que acabamos de crear). Un objeto que envuelve
 * una lista —p. ej. un pago con `refunds` vacía— no es un reembolso.
 */
function lastRefundFrom(data: unknown): MpRefundPayload | null {
  const list = parseRefundList(data)
  if (list.length > 0) return list[list.length - 1]
  if (isRecord(data) && !Array.isArray(data.refunds)) {
    return data as MpRefundPayload
  }
  return null
}

async function fetchPaymentRefunds(paymentId: number): Promise<MpRefundPayload[]> {
  // payment_id es bigint: en la URL viaja como entero sin decimales.
  const response = await mercadoPagoRequest<unknown>(
    `/v1/payments/${paymentId.toString()}/refunds`
  )
  return parseRefundList(response.data)
}

/**
 * Resuelve una orden varada en `refunding` consultando los reembolsos reales
 * del pago en MP: con devolución registrada por el total → `refunded` (con
 * fila de auditoría, idempotente por `mp_refund_id`); sin ningún reembolso
 * vigente (ninguno registrado o todos rechazados) → `renewal_failed` para que
 * el admin reintente. Reembolsos parciales no deberían existir con el flujo
 * de reembolso total, así que ese caso queda en `refunding` para la próxima
 * conciliación.
 */
async function settleStuckRefundingOrder(order: MpOrderRow): Promise<void> {
  if (order.payment_id === null) {
    // No debería ocurrir: solo órdenes con pago de MP entran a `refunding`.
    await pool.query(
      `UPDATE mp_orders
          SET status = 'renewal_failed',
              error = 'Reembolso interrumpido: la orden no tiene pago asociado',
              updated_at = now()
        WHERE id = $1 AND status = 'refunding'`,
      [order.id]
    )
    notifyOrderChange(order, "renewal_failed")
    return
  }

  const refunds = await fetchPaymentRefunds(order.payment_id)
  const refundedTotal = refundedTotalFrom(refunds)
  if (refundedTotal >= order.amount - 0.009) {
    // MP ejecutó el reembolso aunque la respuesta original se perdiera.
    const refund = refunds[refunds.length - 1]
    const refundId = typeof refund.id === "number" ? refund.id : null
    const refundStatus =
      typeof refund.status === "string" ? refund.status : "pending"
    await pool.query(
      `INSERT INTO mp_refunds
         (id, order_id, payment_id, amount, currency, mp_refund_id, status, reason)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'Conciliación automática del reembolso')
       ON CONFLICT (mp_refund_id) DO NOTHING`,
      [
        randomUUID(),
        order.id,
        order.payment_id,
        order.amount,
        order.currency,
        refundId,
        refundStatus,
      ]
    )
    await pool.query(
      `UPDATE mp_orders
          SET status = 'refunded', refunded_at = now(), error = NULL, updated_at = now()
        WHERE id = $1 AND status = 'refunding'`,
      [order.id]
    )
    notifyOrderChange(order, "refunded")
    log("mercadopago.refund", {
      order_id: order.id,
      payment_id: order.payment_id,
      outcome: "refunded",
      via: "reconcile",
    })
    return
  }

  if (refundedTotal <= 0.009) {
    // MP no devolvió dinero: ningún reembolso registrado o todos rechazados.
    // Volver a `renewal_failed` para que el admin reintente el reembolso.
    await pool.query(
      `UPDATE mp_orders
          SET status = 'renewal_failed',
              error = 'Reembolso interrumpido: Mercado Pago no registró la devolución',
              updated_at = now()
        WHERE id = $1 AND status = 'refunding'`,
      [order.id]
    )
    notifyOrderChange(order, "renewal_failed")
    log("mercadopago.refund", {
      order_id: order.id,
      payment_id: order.payment_id,
      outcome: "rolled_back",
      via: "reconcile",
    })
    return
  }

  log("mercadopago.refund", {
    order_id: order.id,
    payment_id: order.payment_id,
    outcome: "still_refunding",
    via: "reconcile",
  })
}

/**
 * Listado de la sección admin de reembolsos: órdenes de Mercado Pago con
 * renovación fallida (reembolsables), en reembolso o ya reembolsadas, las
 * más recientes primero. Las `refunding` estancadas se concilian FUERA del
 * camino de la petición (fire-and-forget, lote acotado): el GET responde de
 * inmediato con el estado actual de BD y, al cerrar cada conciliación, el
 * evento realtime `mp_order` hace que la sección se recargue sola.
 */
export async function listRefundOrders(): Promise<RefundOrderView[]> {
  const stuck = await pool.query<Record<string, unknown>>(
    `SELECT * FROM mp_orders
      WHERE method = 'mercadopago' AND status = 'refunding'
        AND updated_at < now() - ($1::bigint * interval '1 millisecond')
      ORDER BY updated_at ASC
      LIMIT 3`,
    [REFUND_RECONCILE_AFTER_MS]
  )
  for (const row of stuck.rows) {
    // Detached como el resto del módulo (webhook): un fallo se registra y no
    // bloquea la respuesta; las escrituras de la conciliación son idempotentes
    // (guardadas por `WHERE status = 'refunding'` y `ON CONFLICT`).
    settleStuckRefundingOrder(parseRow(row)).catch((error: unknown) =>
      logError(`reconcile_refunding_${String(row.id)}`, error)
    )
  }

  const result = await pool.query<RefundJoinRow>(
    `SELECT o.*, u.username AS buyer_username
       FROM mp_orders o
       LEFT JOIN users u ON u.id = o.buyer_user_id
      WHERE o.method = 'mercadopago'
        AND o.status IN ('renewal_failed', 'refunding', 'refunded')
      ORDER BY o.updated_at DESC
      LIMIT 20`
  )
  return result.rows.map(parseRefundRow)
}

/**
 * Reembolsa el cobro de una orden con renovación fallida: reclama la orden
 * hacia `refunding` (atómico: bloquea reintentos de renovación y dobles
 * clics), ejecuta el reembolso TOTAL en MP
 * (`POST /v1/payments/{payment_id}/refunds` con body vacío), registra la
 * auditoría en `mp_refunds` y cierra la orden como `refunded` (terminal: sin
 * reintento de renovación ni conciliación posterior).
 *
 * Con rechazo explícito de MP (4xx: saldo insuficiente, fuera de la ventana
 * de 180 días, etc.) la orden vuelve a `renewal_failed` conservando su error
 * original y el rechazo viaja al admin traducido. Con resultado desconocido
 * (timeout o error del upstream) la orden queda `refunding` y la
 * conciliación decide contra la API de MP si la devolución realmente se
 * ejecutó. Si el reembolso ya se ejecutó y falla la persistencia local, la
 * orden también queda `refunding`: la conciliación la cierra como `refunded`
 * nunca se revierte a `renewal_failed` con dinero en devolución.
 */
export async function refundOrder(params: {
  orderId: string
  adminUserId: string
  adminUsername: string
  reason: string | null
}): Promise<MpOrderRow> {
  const order = await getMpOrder(params.orderId)
  if (!order) {
    throw new MercadoPagoError(404, "not_found", "La orden no existe.")
  }
  if (order.method !== "mercadopago") {
    throw new MercadoPagoError(
      409,
      "invalid_order_method",
      "Solo se reembolsan cobros de Mercado Pago: las transferencias se rechazan antes de mover dinero y los cupones pagan con saldo en cupones (su devolución es un re-abono de billetera sin flujo automático)."
    )
  }
  if (order.payment_id === null) {
    throw new MercadoPagoError(
      409,
      "order_not_refundable",
      "La orden no tiene un pago de Mercado Pago asociado."
    )
  }
  if (order.status !== "renewal_failed") {
    throw new MercadoPagoError(
      409,
      "order_not_refundable",
      order.status === "refunded"
        ? "La orden ya fue reembolsada."
        : order.status === "refunding"
          ? "La orden ya tiene un reembolso en curso."
          : `Solo se reembolsan órdenes con renovación fallida (estado actual: ${order.status}).`
    )
  }

  const claim = await pool.query(
    `UPDATE mp_orders SET status = 'refunding', updated_at = now()
      WHERE id = $1 AND status = 'renewal_failed'`,
    [order.id]
  )
  if (claim.rowCount === 0) {
    throw new MercadoPagoError(
      409,
      "order_not_refundable",
      "La orden ya no está en renovación fallida."
    )
  }

  // Fase 1: llamada a MP. Aquí el resultado sí es clasificable: un rechazo
  // explícito (4xx) revierte a `renewal_failed`; timeout/red/5xx deja la
  // orden en `refunding` para que la conciliación resuelva el estado real.
  let refundResponse: MercadoPagoResponse<unknown>
  try {
    refundResponse = await mercadoPagoRequest<unknown>(
      `/v1/payments/${order.payment_id.toString()}/refunds`,
      { method: "POST" }
    )
  } catch (error) {
    const unknownOutcome =
      error instanceof MercadoPagoError &&
      (error.code === "timeout" ||
        error.code === "network_error" ||
        error.status >= 500)
    if (!unknownOutcome) {
      // Rechazo explícito de MP: volver a `renewal_failed` conservando el
      // error original de la renovación; el motivo del rechazo viaja al
      // admin en la respuesta y queda en el log.
      await pool.query(
        `UPDATE mp_orders SET status = 'renewal_failed', updated_at = now()
          WHERE id = $1 AND status = 'refunding'`,
        [order.id]
      )
      notifyOrderChange(order, "renewal_failed")
    }
    log("mercadopago.refund", {
      order_id: order.id,
      payment_id: order.payment_id,
      actor: `user:${params.adminUsername}`,
      outcome: unknownOutcome ? "unknown_refunding" : "rolled_back",
      reason:
        error instanceof Error
          ? error.message.slice(0, 300)
          : String(error).slice(0, 300),
    })
    throw error
  }

  // Fase 2: MP ya ejecutó el reembolso. Un fallo de base de datos aquí NO
  // revierte la orden (el dinero ya está en devolución): queda en `refunding`
  // y la conciliación la cierra como `refunded` con su fila de auditoría.
  try {
    const last = lastRefundFrom(refundResponse.data)
    const refundId = last && typeof last.id === "number" ? last.id : null
    const refundStatus =
      last && typeof last.status === "string" ? last.status : "pending"

    await pool.query(
      `INSERT INTO mp_refunds
         (id, order_id, payment_id, amount, currency, mp_refund_id, status, reason, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9::uuid)
       ON CONFLICT (mp_refund_id) DO NOTHING`,
      [
        randomUUID(),
        order.id,
        order.payment_id,
        order.amount,
        order.currency,
        refundId,
        refundStatus,
        params.reason,
        params.adminUserId,
      ]
    )
    await pool.query(
      `UPDATE mp_orders
          SET status = 'refunded', refunded_at = now(), error = NULL, updated_at = now()
        WHERE id = $1 AND status = 'refunding'`,
      [order.id]
    )
    notifyOrderChange(order, "refunded")
    log("mercadopago.refund", {
      order_id: order.id,
      payment_id: order.payment_id,
      mp_refund_id: refundId,
      amount: order.amount,
      actor: `user:${params.adminUsername}`,
      outcome: "refunded",
    })
  } catch (error) {
    logError(`refund_persist_${order.id}`, error)
    throw error
  }

  const fresh = await getMpOrder(order.id)
  return fresh ?? order
}

/* -------------------------------------------------------------------------- */
/*                          Consulta pública para la API                       */
/* -------------------------------------------------------------------------- */

export async function getMpOrderPublic(
  orderId: string
): Promise<MpOrderPublic | null> {
  const row = await getMpOrder(orderId)
  return row ? toMpOrderPublic(row) : null
}
