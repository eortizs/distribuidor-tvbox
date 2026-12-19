"use client"

/**
 * Cliente de pago para /clientes: crea la orden con Mercado Pago y sondea su
 * estado tras el retorno del checkout. Envoltorio y errores idénticos al
 * resto de clientes de API del panel (`{ ok, data, error }`).
 */

export type PaymentOrderStatus =
  | "pending"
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

export interface PaymentOrder {
  id: string
  status: PaymentOrderStatus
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
   * Vencimiento nuevo verificado en el panel al confirmar la renovación:
   * evidencia del éxito real (null si no se verificó).
   */
  renewal_verified_expires_at: string | null
  refunded_at: string | null
  /** Billetera destino del abono (`months = 0`); null en renovaciones. */
  saldo_tipo: "tokens" | "cupones" | null
  created_at: string
  updated_at: string
}

export interface CreatedPaymentOrder {
  orderId: string
  initPoint: string
  amount: number
  currency: string
}

export class PagoRequestError extends Error {
  code: string

  constructor(message: string, code: string) {
    super(message)
    this.name = "PagoRequestError"
    this.code = code
  }
}

interface ApiEnvelope<T> {
  ok: boolean
  data?: T
  error?: { code?: string; message?: string }
}

async function parse<T>(response: Response): Promise<T> {
  let payload: ApiEnvelope<T>
  try {
    payload = (await response.json()) as ApiEnvelope<T>
  } catch {
    // El cuerpo no llegó o no es JSON (cuerpo cortado o página de error del
    // proxy): típico cuando el panel de licencias está lento.
    throw new PagoRequestError(
      "El servidor devolvió una respuesta ilegible. Espera unos segundos e inténtalo de nuevo.",
      "invalid_response"
    )
  }

  if (!payload.ok || payload.data === undefined) {
    throw new PagoRequestError(
      payload.error?.message ?? "La solicitud de pago falló.",
      payload.error?.code ?? "unknown_error"
    )
  }

  return payload.data
}

/**
 * Envuelve `fetch`: un corte de red antes de respuesta (TypeError) no es una
 * "respuesta ilegible", es un fallo de conectividad con mensaje propio.
 * Exportada para los clientes de API que comparten el envoltorio (p. ej.
 * `/api/paquetes/*`).
 */
export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new PagoRequestError(
      "No se pudo contactar al servidor. Revisa tu conexión e inténtalo de nuevo.",
      "network_error"
    )
  }
  return parse<T>(response)
}

/** Crea la orden y devuelve el `init_point` del checkout de Mercado Pago. */
export async function createPaymentOrder(params: {
  userName: string
  months: number
}): Promise<CreatedPaymentOrder> {
  const data = await requestJson<{
    order_id: string
    init_point: string
    amount: number
    currency: string
  }>("/api/mercadopago/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_name: params.userName,
      months: params.months,
    }),
  })
  return {
    orderId: data.order_id,
    initPoint: data.init_point,
    amount: data.amount,
    currency: data.currency,
  }
}

/** Estado actual de una orden, para el sondeo del aviso de retorno. */
export async function fetchPaymentOrder(orderId: string): Promise<PaymentOrder> {
  return requestJson<{ order: PaymentOrder }>(
    `/api/mercadopago/orders/${encodeURIComponent(orderId)}`,
    { cache: "no-store" }
  ).then((data) => data.order)
}

/* --------------------------- Transferencia bancaria ------------------------ */

export interface TransferTicket {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
}

export interface TransferOrder {
  id: string
  status: PaymentOrderStatus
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
  ticket: TransferTicket | null
  /** Resultado del escaneo automático del comprobante (null si no hubo). */
  scan: {
    status: string
    reasons: string[]
    model: string | null
    at: string | null
  } | null
  error: string | null
  created_at: string
}

/** Concepto de pago entregado en el paso 1 de la transferencia. */
export interface TransferConcept {
  /** Código de 4 caracteres alfanuméricos (mayúsculas, sin 0/1/O/I). */
  code: string
  /** Mes de vigencia 'YYYY-MM': al vencer el mes vence el código. */
  month: string
}

/**
 * Paso 1 de la transferencia: obtiene el concepto de pago vigente para el
 * comprador + usuario. Idempotente en el mes: si el comprador canceló y
 * vuelve, recibe el MISMO código; si la transferencia previa terminó
 * (aprobada o rechazada), el servidor entrega uno nuevo.
 */
export async function createTransferConcept(params: {
  userName: string
}): Promise<TransferConcept> {
  const data = await requestJson<{ code: string; month: string }>(
    "/api/transferencias/concepto",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_name: params.userName }),
    }
  )
  return { code: data.code, month: data.month }
}

/** Resultado de la revisión automática del comprobante al crear la orden. */
export type TransferReview =
  | "auto_approved"
  | "verifying_deposit"
  | "auto_rejected"
  | "manual"

/**
 * Paso 2 de la transferencia: crea la orden con el ticket adjunto y el
 * concepto de pago del paso 1 (el servidor valida que esté activo y vigente
 * en el mes). El servidor escanea el comprobante con el LLM configurado
 * (RECEIPT_SCAN_MODEL) y verifica fecha del mes, concepto con el código de
 * pago y el usuario, importe y beneficiario. `auto_approved` lanza la
 * renovación sola; `verifying_deposit` dejó la orden esperando la
 * ACREDITACIÓN del depósito en la cuenta del vendedor (el sondeo/aviso
 * continúa; se aprueba sola al acreditar); `auto_rejected` deja la orden
 * `pending` para revisión manual del admin y devuelve los motivos; `manual`
 * es el flujo de siempre.
 */
export async function createTransferOrder(params: {
  userName: string
  months: number
  concepto: string
  file: File
}): Promise<{
  orderId: string
  amount: number
  currency: string
  review?: TransferReview
  reasons?: string[]
  /**
   * true = la orden YA existía para este concepto (reenvío del comprobante
   * tras una respuesta perdida): el servidor no creó otra; continuar con
   * `status` en lugar de re-escanear.
   */
  replayed?: boolean
  /** Estado real de la orden en replay (paid | renewed | rejected | …). */
  status?: string
}> {
  const body = new FormData()
  body.set("user_name", params.userName)
  body.set("months", String(params.months))
  body.set("concepto", params.concepto)
  body.set("file", params.file)
  const data = await requestJson<{
    order_id: string
    amount: number
    currency: string
    review?: TransferReview
    status?: string
    reasons?: string[]
    replayed?: boolean
  }>("/api/transferencias/orders", { method: "POST", body })
  return {
    orderId: data.order_id,
    amount: data.amount,
    currency: data.currency,
    review: data.review,
    reasons: data.reasons ?? [],
    replayed: data.replayed === true,
    status: data.status,
  }
}

/** Transferencias pendientes de revisión (solo la pide el admin). */
export async function fetchPendingTransferOrders(): Promise<TransferOrder[]> {
  return requestJson<{ orders: TransferOrder[] }>("/api/transferencias/orders", {
    cache: "no-store",
  }).then((data) => data.orders)
}

/** Aprueba una transferencia: renueva la licencia del cliente. */
export async function approveTransferOrder(
  orderId: string
): Promise<{
  orderId: string
  status: string
  verifiedExpiresAt: string | null
}> {
  return requestJson<{
    order_id: string
    status: string
    verified_expires_at: string | null
  }>(`/api/transferencias/orders/${encodeURIComponent(orderId)}/approve`, {
    method: "POST"
  }).then((data) => ({
    orderId: data.order_id,
    status: data.status,
    verifiedExpiresAt: data.verified_expires_at ?? null,
  }))
}

/** Rechaza una transferencia: no hubo pago ni renovación. */
export async function rejectTransferOrder(
  orderId: string,
  reason?: string
): Promise<{ orderId: string; status: string }> {
  return requestJson<{ order_id: string; status: string }>(
    `/api/transferencias/orders/${encodeURIComponent(orderId)}/reject`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reason ? { reason } : {}),
    }
  ).then((data) => ({ orderId: data.order_id, status: data.status }))
}

/* --------------------------------- Cupón ---------------------------------- */

/**
 * Renovación pagada con cupón: el servidor valida el código contra los
 * cupones activos, registra la orden pagada y dispara la renovación
 * DESACOPLADA — la respuesta llega `pending` con el `transactionId` de la
 * transacción y el cliente sondea la orden hasta el estado final.
 */
export async function createCouponOrder(params: {
  userName: string
  months: number
  code: string
  /** Id de la intención de canje: igual en reintentos, único por canje. */
  requestId: string
}): Promise<{
  orderId: string
  status: string
  amount: number
  error: string | null
  verifiedExpiresAt: string | null
  /** Id de la transacción de renovación (seguimiento de casos). */
  transactionId: string | null
  /** true = replay: la orden ya existía y el saldo no se volvió a debitar. */
  replayed: boolean
}> {
  return requestJson<{
    order_id: string
    status: string
    amount: number
    error: string | null
    verified_expires_at: string | null
    transaction_id?: string | null
    replayed?: boolean
  }>("/api/cupones/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_name: params.userName,
      months: params.months,
      code: params.code,
      request_id: params.requestId,
    }),
  }).then((data) => ({
    orderId: data.order_id,
    status: data.status,
    amount: data.amount,
    error: data.error ?? null,
    verifiedExpiresAt: data.verified_expires_at ?? null,
    transactionId: data.transaction_id ?? null,
    replayed: data.replayed ?? false,
  }))
}

/**
 * Reintenta la renovación de una orden `renewal_failed` propia (el cupón o
 * pago ya quedó registrado): seguro, la clave determinista de la orden evita
 * sumar meses dos veces.
 */
export async function retryOrderRenewal(
  orderId: string
): Promise<{
  orderId: string
  status: string
  /** Meses pagados de la orden (para etiquetas fieles en el cliente). */
  months: number
  /** Meses gratis de la orden (para etiquetas fieles en el cliente). */
  bonusMonths: number
  error: string | null
  verifiedExpiresAt: string | null
}> {
  return requestJson<{
    order: {
      id: string
      status: string
      months: number
      bonus_months: number
      error: string | null
      renewal_verified_expires_at: string | null
    }
  }>(`/api/mercadopago/orders/${encodeURIComponent(orderId)}/retry`, {
    method: "POST"
  }).then((data) => ({
    orderId: data.order.id,
    status: data.order.status,
    months: data.order.months,
    bonusMonths: data.order.bonus_months,
    error: data.order.error ?? null,
    verifiedExpiresAt: data.order.renewal_verified_expires_at ?? null,
  }))
}

/* ------------------------------- Reembolsos -------------------------------- */

/** Orden de Mercado Pago reembolsable o reembolsada (vista solo admin). */
export interface RefundOrder {
  id: string
  status: PaymentOrderStatus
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

/** Órdenes cobradas por Mercado Pago con renovación fallida (más reembolsadas recientes). */
export async function fetchRefundOrders(): Promise<RefundOrder[]> {
  return requestJson<{ orders: RefundOrder[] }>("/api/reembolsos/orders", {
    cache: "no-store",
  }).then((data) => data.orders)
}

/**
 * Reembolsa el cobro total de una orden con renovación fallida: la orden
 * queda `refunded` (terminal, sin renovación) y el dinero vuelve a la cuenta
 * de Mercado Pago del pagador. `reason` es una nota opcional de auditoría.
 */
export async function refundOrder(
  orderId: string,
  reason?: string
): Promise<{ orderId: string; status: string }> {
  const note = reason?.trim()
  return requestJson<{ order: { id: string; status: string } }>(
    `/api/reembolsos/orders/${encodeURIComponent(orderId)}/refund`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(note ? { reason: note } : {}),
    }
  ).then((data) => ({ orderId: data.order.id, status: data.order.status }))
}

/* ------------------------ Renovaciones atascadas --------------------------- */

export type AccionAtasco = "confirmar" | "reintentar" | "fallar"

/**
 * Orden cobrada cuya renovación no llega a un estado terminal y que el
 * detector ya avisó (vista solo admin): p. ej. una compra que el panel de
 * licencias dejó «en curso» después de un error.
 */
export interface StuckOrder {
  id: string
  user_name: string
  months: number
  /** Meses gratis del paquete (0 en renovaciones individuales). */
  bonus_months: number
  amount: number
  currency: string
  method: string
  buyer_username: string | null
  created_at: string
  renewal_stuck_alerted_at: string | null
  /** Regla vigente del detector; null si el ciclo está en un momento sano. */
  regla: "en_curso" | "sin_resolver" | null
  desde: string | null
  minutos: number
  intentos_en_curso: number
  /** Otra orden del mismo cliente renovada después de crearse esta. */
  otra_orden_renovada_id: string | null
  /** Línea legible con el motivo. */
  diagnostico: string
  error: string | null
}

/** Órdenes atascadas avisadas que siguen varadas en pagado (solo admin). */
export async function fetchStuckOrders(): Promise<StuckOrder[]> {
  return requestJson<{ orders: StuckOrder[] }>(
    "/api/mercadopago/orders/stuck",
    { cache: "no-store" }
  ).then((data) => data.orders)
}

/**
 * Resuelve una orden atascada (solo admin). `confirmar` verifica en el panel
 * la renovación hecha a mano y cierra la orden como renovada; `reintentar`
 * lanza una compra nueva con otra clave (el resultado llega por campana);
 * `fallar` detiene los reintentos y deja la orden para reembolso o reintento.
 */
export async function resolveStuckOrder(
  orderId: string,
  accion: AccionAtasco
): Promise<{
  resultado: "renovada" | "en_curso" | "fallida"
  vencimiento_verificado: string | null
  nota: string | null
}> {
  return requestJson<{
    resultado: "renovada" | "en_curso" | "fallida"
    vencimiento_verificado: string | null
    nota: string | null
  }>(
    `/api/mercadopago/orders/${encodeURIComponent(orderId)}/stuck`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accion }),
    }
  ).then((data) => ({
    resultado: data.resultado,
    vencimiento_verificado: data.vencimiento_verificado,
    nota: data.nota,
  }))
}
