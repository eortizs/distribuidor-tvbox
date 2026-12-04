import { createHmac, timingSafeEqual } from "node:crypto"

import {
  amountsEqualCents,
  isDepositLikePayment,
  paymentOrderMoney,
} from "@/lib/links-pago"

/*
 * PAGO CON TARJETA (Mercado Pago Checkout Pro) para la NOTA DIGITAL del
 * módulo Pedidos (payment_orders.origin='nota'): segundo riel de pago en el
 * MISMO chat de WhatsApp. El pagador elige método con un menú numérico; la
 * opción 2 emite un link de Checkout Pro (init_point) creado con el TOKEN
 * DEL VENDEDOR (nunca el de plataforma) y la confirmación llega SOLO por el
 * webhook de MP (autenticado con el HMAC propio del notification_url: el
 * secret de firma de MP es por cuenta y una cuenta de negocio puede tener
 * otro). Módulo PURO: lo importan el canal de WhatsApp, el servicio de
 * tarjeta y el webhook; las pruebas lo corren con Node directo.
 *
 * Reglas de negocio que este módulo fija (compartidas por todos los
 * llamadores):
 *   - La comisión de MP la ABSORBE el creador: la preferencia cobra
 *     exactamente `amountMxn` (sin engrose).
 *   - Sin `purpose: wallet_purchase` (ese propósito bloquea tarjetas).
 *   - Excluidos los medios NO tarjeta por TIPO: ticket, atm y bank_transfer
 *     (el riel SPEI sigue siendo la opción 1 del menú). `account_money` no
 *     se puede excluir (MP responde 400): el saldo del pagador queda
 *     disponible en el checkout y llega a la misma cuenta.
 *   - SIN expiración en MP (`expires` deja el botón «Pagar» de la app
 *     deshabilitado) y el claim del webhook solo confirma órdenes
 *     'pending' (jamás verifying/paid/rejected/cancelled).
 *   - `mp_payment_id` NO participa: es la reserva de DEPÓSITOS (índice
 *     único parcial + reserva cruzada); el pago con tarjeta vive en sus
 *     columnas propias (`card_payment_id`, índice único parcial propio).
 */

/** Vigencia del link de tarjeta (horas), default del sistema. */
export const PEDIDOS_TARJETA_VIGENCIA_HORAS_DEFAULT = 24

/** Vigencia mínima aceptada de la variable opcional del .env. */
export const PEDIDOS_TARJETA_VIGENCIA_HORAS_MIN = 1

/** Vigencia máxima aceptada de la variable opcional del .env. */
export const PEDIDOS_TARJETA_VIGENCIA_HORAS_MAX = 168

/** Lee `PEDIDOS_TARJETA_VIGENCIA_HORAS` con el default acotado. Puro. */
export function vigenciaHorasTarjeta(raw: string | undefined): number {
  const texto = raw?.trim() ?? ""
  const parsed = Number(texto)
  if (texto.length === 0 || !Number.isFinite(parsed)) {
    return PEDIDOS_TARJETA_VIGENCIA_HORAS_DEFAULT
  }
  return Math.min(
    Math.max(Math.round(parsed), PEDIDOS_TARJETA_VIGENCIA_HORAS_MIN),
    PEDIDOS_TARJETA_VIGENCIA_HORAS_MAX
  )
}

/* -------------------------------------------------------------------------- */
/*                    Elección de método en el chat (menú)                    */
/* -------------------------------------------------------------------------- */

/**
 * Elección de método del pagador: SOLO el dígito aislado («1» o «2»), con
 * espacios/puntos tolerados por los lados. Rechaza «12», «2 tarjetas»,
 * «$2», «opción 2» y cualquier otro texto — el chat libre nunca es una
 * elección de método (fail-closed: sin dígito aislado no se emite link).
 */
export function parseMetodoPagoElegido(text: string): "1" | "2" | null {
  const match = text.trim().match(/^[.,\s]*([12])[.,\s]*$/)
  return match ? (match[1] as "1" | "2") : null
}

/**
 * Elección de método JUNTO con el código de la nota («ABCD 2»): la guía del
 * caso de varias notas pide exactamente esta forma para identificar cuál
 * pagar. Solo un token con forma de código de link + el dígito aislado, en
 * cualquier orden; todo lo demás → null (el chat libre nunca elige método).
 */
export function parseMetodoPagoConCodigo(text: string): "1" | "2" | null {
  const trim = text.trim()
  const codigoPrimero = trim.match(
    /^[.,\s]*[A-HJ-NP-Z2-9]{4}[.,\s]+([12])[.,\s]*$/i
  )
  if (codigoPrimero) return codigoPrimero[1] as "1" | "2"
  const codigoUltimo = trim.match(
    /^[.,\s]*([12])[.,\s]+[A-HJ-NP-Z2-9]{4}[.,\s]*$/i
  )
  return codigoUltimo ? (codigoUltimo[1] as "1" | "2") : null
}

/* -------------------------------------------------------------------------- */
/*          external_reference de la preferencia y su inverso                 */
/* -------------------------------------------------------------------------- */

const ORDER_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** ¿El string tiene forma de ID de orden (uuid)? Para el `po` del webhook. */
export function esOrderIdValido(orderId: string): boolean {
  return ORDER_ID_RE.test(orderId)
}

/** `external_reference` de la preferencia: `po_<orderId>` (39 chars < 64). */
export function cardExternalReference(orderId: string): string {
  return `po_${orderId}`
}

/**
 * Inverso: extrae el orderId de un `external_reference` de tarjeta.
 * Null = la referencia no es de este carril (otro formato o inválida).
 */
export function parseCardExternalReference(ref: unknown): string | null {
  if (typeof ref !== "string") return null
  const match = ref.match(/^po_(.+)$/)
  if (!match) return null
  const orderId = match[1]
  return ORDER_ID_RE.test(orderId) ? orderId.toLowerCase() : null
}

/* -------------------------------------------------------------------------- */
/*          Autenticación propia del notification_url (HMAC)                  */
/* -------------------------------------------------------------------------- */

/**
 * HMAC-SHA256(orderId, secret) en hex: la `k` que viaja en el
 * `notification_url` de la preferencia. Solo el servidor (que conoce el
 * secret) puede producirla — MP la copia verbatim en cada notificación.
 */
export function cardNotificationKey(orderId: string, secret: string): string {
  return createHmac("sha256", secret).update(orderId).digest("hex")
}

/** URL de notificación autenticada para la preferencia de tarjeta. */
export function cardNotificationUrl(input: {
  siteUrl: string
  orderId: string
  secret: string
}): string {
  const base = input.siteUrl.replace(/\/+$/, "")
  return `${base}/api/mercadopago/webhook?po=${encodeURIComponent(
    input.orderId
  )}&k=${cardNotificationKey(input.orderId, input.secret)}`
}

/**
 * Verificación de la `k` de una notificación entrante (comparación en tiempo
 * constante). False sin secret configurado (fail-closed: sin secret no se
 * crean preferencias y ninguna notificación de este carril es válida), sin
 * `k`, o con una `k` que no calza con el HMAC del orderId.
 */
export function verifyCardNotificationKey(input: {
  orderId: string
  key: string | null
  secret: string | null
}): boolean {
  const secret = input.secret?.trim() ?? ""
  const key = input.key?.trim() ?? ""
  if (secret.length === 0 || key.length === 0) return false
  const expected = Buffer.from(cardNotificationKey(input.orderId, secret), "hex")
  const received = Buffer.from(key.toLowerCase(), "hex")
  return expected.length === received.length && timingSafeEqual(expected, received)
}

/* -------------------------------------------------------------------------- */
/*                Cuerpo de POST /checkout/preferences                        */
/* -------------------------------------------------------------------------- */

/** Campos de la orden que la preferencia necesita (forma mínima). */
export interface CardPreferenceOrder {
  id: string
  code: string
  amountMxn: number
}

/**
 * Cuerpo de `POST /checkout/preferences` para el pago con tarjeta de una
 * nota: UN item por el monto EXACTO de la orden (la comisión de MP la
 * absorbe el creador), `external_reference` po_<orderId>, notification_url
 * autenticada y los medios NO tarjeta excluidos por TIPO. SIN `purpose`
 * (wallet_purchase bloquea tarjetas), sin back_urls/auto_return (la
 * confirmación sale SOLO del webhook; la WebView de WhatsApp no vuelve) y
 * SIN `expires`/fechas: con `expires: true` la APP de Mercado Pago deja el
 * botón «Pagar» DESHABILITADO sin explicación (verificado en producción
 * 2026-12-04; las preferencias de renovación, sin expires, pagan bien en la
 * misma app). La vigencia de 24 h vive SOLO en la BD (reenvío nuevo link);
 * un link viejo pagado mientras la orden sigue `pending` la confirma igual
 * (mismo monto, mismo external_reference) — tras resolverse, el claim lo
 * deriva a revisión manual con aviso de reembolso.
 */
export function buildCardPreferenceBody(input: {
  order: CardPreferenceOrder
  siteUrl: string
  secret: string
  now: Date
  ttlHours?: number
}): Record<string, unknown> {
  return {
    items: [
      {
        id: input.order.code,
        title: `Nota digital ${input.order.code}`,
        quantity: 1,
        unit_price: Math.round(input.order.amountMxn * 100) / 100,
        currency_id: "MXN",
      },
    ],
    external_reference: cardExternalReference(input.order.id),
    notification_url: cardNotificationUrl({
      siteUrl: input.siteUrl,
      orderId: input.order.id,
      secret: input.secret,
    }),
    payment_methods: {
      // Tipos NO tarjeta excluidos (ticket/atm/bank_transfer son payment
      // TYPE ids de MP; en excluded_payment_methods van métodos concretos
      // tipo "visa"). `account_money` NO se excluye: la API lo rechaza con
      // 400 «account_money cannot be excluded» — el saldo de MP del pagador
      // queda disponible en el checkout y el dinero llega igual a la cuenta
      // del vendedor (el webhook lo confirma por external_reference +
      // importe exacto, sin importar el medio usado).
      excluded_payment_types: [{ id: "ticket" }, { id: "atm" }, { id: "bank_transfer" }],
    },
    metadata: {
      order_id: input.order.id,
      code: input.order.code,
      origin: "nota",
      lane: "pedidos_tarjeta",
    },
  }
}

/* -------------------------------------------------------------------------- */
/*             Decisión sobre el pago leído de la API de MP                   */
/* -------------------------------------------------------------------------- */

/** Campos del pago de MP que la decisión necesita (forma mínima). */
export interface MpCardPayment {
  status?: unknown
  status_detail?: unknown
  external_reference?: unknown
  transaction_amount?: unknown
  currency_id?: unknown
  operation_type?: unknown
  /** Instante de aprobación según MP (texto ISO; best-effort). */
  date_approved?: unknown
  /** Medio de pago informado (p. ej. "visa"), para trazabilidad. */
  payment_method_id?: unknown
}

export type CardPaymentDecision = "confirm" | "ignore" | "unexpected"

/**
 * Decisión sobre un pago de MP notificado al carril de tarjeta (el cuerpo
 * de la notificación NO es fuente de verdad: el pago ya fue RELEÍDO de la
 * API con el token del vendedor):
 *
 *   - "confirm": aprobado, reference po_<orderId>, importe EXACTO a
 *     centavos, moneda MXN y NO es depósito → la orden puede pasar a paid
 *     (el llamador reclama con claim atómico solo desde 'pending').
 *   - "ignore": rechazado / en proceso / otro external_reference / importe
 *     distinto / otra moneda / operación tipo depósito → no tocar la orden
 *     (el pagador puede reintentar con otra tarjeta o método).
 *   - "unexpected": pago aprobado y válido para una orden que ya NO está
 *     'pending' (resuelta o en verifying) → avisar al creador para
 *     reembolso manual; JAMÁS cambia el estado.
 */
export function decideCardPayment(input: {
  payment: MpCardPayment
  order: { id: string; status: string; amountMxn: number }
}): CardPaymentDecision {
  const payment = input.payment
  if (payment.status !== "approved") return "ignore"
  // Un pago de checkout nunca es un depósito; la guarda es defensa en
  // profundidad para que ningún riel de dinero_transfer/account_fund entre
  // por aquí (esos los reclaman los verificadores de depósito).
  if (
    isDepositLikePayment({
      operationType: payment.operation_type,
      status: payment.status,
      statusDetail: payment.status_detail,
    })
  ) {
    return "ignore"
  }
  if (parseCardExternalReference(payment.external_reference) !== input.order.id.toLowerCase()) {
    return "ignore"
  }
  const amount = Number(payment.transaction_amount)
  if (!Number.isFinite(amount) || !amountsEqualCents(amount, input.order.amountMxn)) {
    return "ignore"
  }
  if (String(payment.currency_id ?? "").trim().toUpperCase() !== "MXN") {
    return "ignore"
  }
  return input.order.status === "pending" ? "confirm" : "unexpected"
}

/* -------------------------------------------------------------------------- */
/*        Textos deterministas del menú y de las respuestas (es-MX)           */
/* -------------------------------------------------------------------------- */

/**
 * PRIMERA respuesta de una nota con tarjeta disponible: el menú numérico.
 * Sin CLABE todavía (la opción 1 la entrega); el pagador elige riel.
 */
export function menuMetodoPagoTexto(order: {
  code: string
  amountMxn: number
}): string {
  return [
    `¿Cómo quieres pagar tu nota digital *${order.code}* por ${paymentOrderMoney(order.amountMxn)}?`,
    "",
    "Responde con el número de tu opción:",
    "",
    "*1* - Transferencia (SPEI)",
    "*2* - Tarjeta de crédito o débito",
  ].join("\n")
}

/**
 * Respuesta al elegir tarjeta: UN solo mensaje con el init_point de
 * Checkout Pro (se abre en la WebView de WhatsApp o en el navegador; la
 * confirmación llega sola por el webhook).
 */
export function respuestaLinkTarjetaTexto(input: {
  order: { code: string; amountMxn: number }
  initPoint: string
  /** true = el enlace ya existía y sigue vigente (reenvío idempotente). */
  reenvio?: boolean
}): string {
  const encabezado = input.reenvio
    ? `Tu enlace de pago con tarjeta para la nota *${input.order.code}* (${paymentOrderMoney(
        input.order.amountMxn
      )}) sigue vigente:`
    : `Paga tu nota digital *${input.order.code}* (${paymentOrderMoney(
        input.order.amountMxn
      )}) con tarjeta:`
  return [
    encabezado,
    "",
    input.initPoint,
    "",
    "No necesitas tener cuenta de Mercado Pago: paga como invitado con la tarjeta de cualquier banco.",
    "",
    "Cobra exactamente el total de tu nota (la comisión la cubre quien te cobró). Al confirmarse el pago recibirás aquí tu Nota Digital con el desglose.",
  ].join("\n")
}

/**
 * La tarjeta no está disponible para esta orden en este momento (sin token
 * del creador, secret de webhook ausente, MP rechazó la preferencia o el
 * monto está fuera del mínimo de tarjeta): mensaje honesto que conserva el
 * riel SPEI. La orden NO se toca.
 */
export function textoTarjetaNoDisponible(order: {
  code: string
  amountMxn: number
}): string {
  return [
    `El pago con tarjeta no está disponible en este momento para tu nota *${order.code}* (${paymentOrderMoney(order.amountMxn)}).`,
    "",
    "Puedes pagar por transferencia: responde *1* y te envío los datos SPEI.",
  ].join("\n")
}

/** Guía cuando hay VARIAS notas pendientes y el dígito no dice cuál pagar. */
export function textoVariasNotasMetodo(): string {
  return [
    "Tienes varias notas digitales activas con este número.",
    "",
    "Responde con el CÓDIGO de tu nota (las 4 letras del enlace) seguido de la opción para identificarla y pagarla (por ejemplo «ABCD 2» para pagar con tarjeta, o «ABCD 1» para transferencia). También puedes abrir de nuevo el enlace de la nota que vas a pagar y añadir el número al mensaje que trae.",
  ].join("\n")
}

/**
 * Replay honesto cuando el pagador de una nota YA PAGADA CON TARJETA envía
 * un comprobante (piensa que hacía falta): el estado real, sin abrir nada.
 */
export function textoNotaPagadaConTarjeta(order: {
  code: string
  amountMxn: number
}): string {
  return [
    `Tu nota digital *${order.code}* (${paymentOrderMoney(
      order.amountMxn
    )}) ya está PAGADA con tarjeta: el pago fue confirmado por Mercado Pago y tu ticket fue enviado por este chat.`,
    "",
    "No es necesario enviar comprobante de transferencia.",
  ].join("\n")
}

/**
 * Recordatorio propio de las notas con link de tarjeta vigente (una sola
 * vía: las notas con enlace vigente NO reciben el recordatorio SPEI).
 */
export function recordatorioTarjetaPendiente(order: {
  code: string
  amountMxn: number
}): string {
  return [
    `¿Ya pagaste tu nota digital *${order.code}* por ${paymentOrderMoney(order.amountMxn)} con tarjeta?`,
    "",
    "Si tuviste un problema con el pago, responde *2* y te genero un nuevo enlace. Si prefieres pagar por transferencia, responde *1*.",
  ].join("\n")
}
