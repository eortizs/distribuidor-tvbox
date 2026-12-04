import { MercadoPagoError } from "@/server/mercadopago/errors"
import { mercadoPagoRequestAs } from "@/server/mercadopago/client"
import {
  resolvePaymentOrderDepositToken,
  markUserMpTokenInvalid,
} from "@/server/mercadopago/tokens"
import { publicSiteUrl } from "@/server/site-url"
import { runWithTenant } from "@/server/tenant/context"
import {
  buildCardPreferenceBody,
  decideCardPayment,
  respuestaLinkTarjetaTexto as respuestaLinkTarjetaTextoPuro,
  textoNotaPagadaConTarjeta,
  textoTarjetaNoDisponible,
  vigenciaHorasTarjeta,
  type MpCardPayment,
} from "@/lib/pedidos-tarjeta"

import {
  checkRateLimitCardLink,
  confirmPaymentOrderCardPayment,
  findLatestCardPaidPaymentOrderByPayerPhone,
  findPaymentOrderByCardReference,
  savePaymentOrderCardLink,
  type PaymentOrder,
} from "@/server/links-pago/repository"
import {
  textoEstadoResuelto,
  textoVerificandoDeposito,
} from "@/server/links-pago/payment-order-messages"
import {
  notifyCardPaymentConfirmed,
  notifyCreator,
} from "@/server/links-pago/notify"

/*
 * Servicio del carril de TARJETA (Mercado Pago Checkout Pro) para la NOTA
 * DIGITAL del módulo Pedidos: emite el enlace de pago (init_point) con el
 * TOKEN DEL VENDEDOR — nunca el de plataforma, jamás con la orden en
 * 'verifying' — y procesa la notificación del webhook (relée del pago contra
 * la API de MP antes de reclamar la orden; el cuerpo de la notificación no
 * es fuente de verdad).
 *
 *   - Disponibilidad: solo notas (`origin='nota'`) de creadores con token MP
 *     consultable (`resolvePaymentOrderDepositToken`) y con
 *     `MERCADOPAGO_WEBHOOK_SECRET` configurado (fail-closed: sin secret no
 *     hay HMAC para el notification_url y ninguna notificación sería
 *     verificable — no se ofrece tarjeta).
 *   - Idempotencia: con enlace vigente se REENVÍA el mismo init_point (sin
 *     crear preferencia nueva; la preferencia expira sola).
 *   - Fallos de MP (monto bajo el mínimo de tarjeta, token inválido,
 *     preferencia rechazada): mensaje honesto que conserva el riel SPEI; la
 *     orden NUNCA queda en un estado roto.
 */

const CARD_REPLAY_WINDOW_MS = 24 * 60 * 60_000

function logEvent(event: string, fields: Record<string, unknown>): void {
  console.info(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }))
}

/** El secret HMAC del notification_url: obligatorio para ofrecer tarjeta. */
export function webhookSecretConfigurado(): boolean {
  return (process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() ?? "").length > 0
}

/** Vigencia configurada de los enlaces de tarjeta (default 24 h). */
function vigenciaHoras(): number {
  return vigenciaHorasTarjeta(process.env.PEDIDOS_TARJETA_VIGENCIA_HORAS)
}

/**
 * Cache breve (30 s) de la disponibilidad por creador: el menú de la nota
 * la consulta en cada turno del pagador y resolver el token implica
 * descifrar credenciales — 30 s de frescura es más que suficiente (dar de
 * baja un token tarda más en notarse y el coste de la ventana es cero: el
 * pago con tarjeta se valida igual en el webhook).
 */
const DISPO_CACHE_TTL_MS = 30_000
const dispoCache = new Map<string, { value: boolean; at: number }>()

/**
 * ¿Se ofrece tarjeta en las notas de este creador? Token MP consultable
 * (propio, del negocio o de plataforma según los tres niveles del repo) Y
 * secret de webhook configurado. Sin token → false (el menú no aparece y la
 * opción 2 responde el mensaje honesto).
 */
export async function tarjetaDisponibleParaCreador(
  creatorUserId: string
): Promise<boolean> {
  if (!webhookSecretConfigurado()) return false
  const now = Date.now()
  const cached = dispoCache.get(creatorUserId)
  if (cached && now - cached.at < DISPO_CACHE_TTL_MS) return cached.value
  if (dispoCache.size > 500) {
    for (const [key, entry] of dispoCache) {
      if (now - entry.at >= DISPO_CACHE_TTL_MS) dispoCache.delete(key)
    }
  }
  const token = await resolvePaymentOrderDepositToken(creatorUserId).catch(
    () => null
  )
  const value = token !== null
  dispoCache.set(creatorUserId, { value, at: now })
  return value
}

export interface EmitirTarjetaResultado {
  text: string
}

/**
 * Opción 2 del menú: emite (o reenvía) el enlace de Checkout Pro de la
 * nota. Nunca lanza: todo fallo se traduce a un mensaje honesto y la orden
 * queda exactamente como estaba (pagable por SPEI).
 */
export async function emitirLinkDeTarjeta(input: {
  order: PaymentOrder
  phone: string
}): Promise<EmitirTarjetaResultado> {
  const order = input.order
  const log = { order_id: order.id, code: order.code, phone: input.phone }

  // Guardas de carril: solo notas, y jamás se ofrece tarjeta fuera de
  // 'pending' (verifying = comprobante SPEI ya validado; resueltas = replay
  // del estado real).
  if (order.origin !== "nota") {
    return { text: textoTarjetaNoDisponible(order) }
  }
  if (order.status === "verifying") {
    return { text: textoVerificandoDeposito(order) }
  }
  if (order.status !== "pending") {
    return { text: textoEstadoResuelto(order) }
  }
  if (!checkRateLimitCardLink(input.phone)) {
    return {
      text: "Alcanzaste el límite de enlaces por minuto. Espera unos segundos y vuelve a responder *2*.",
    }
  }

  // Idempotencia: enlace vigente (ventana de reenvío en BD) → reenvío del
  // MISMO init_point sin crear preferencia nueva.
  if (order.cardInitPoint && order.cardExpiresAt) {
    const expira = Date.parse(order.cardExpiresAt)
    if (Number.isFinite(expira) && expira > Date.now()) {
      logEvent("orden_pago.card_link_reenviado", log)
      return {
        text: respuestaLinkTarjetaTexto(order, order.cardInitPoint, true),
      }
    }
  }

  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() ?? ""
  if (secret.length === 0) {
    logEvent("orden_pago.card_link_sin_secret", log)
    return { text: textoTarjetaNoDisponible(order) }
  }

  // La preferencia se crea con el TOKEN DEL VENDEDOR (guarda crítica): su
  // cuenta MP es la que cobra y la que recibe la notificación.
  const token = await resolvePaymentOrderDepositToken(order.creatorUserId).catch(
    () => null
  )
  if (!token) {
    logEvent("orden_pago.card_link_sin_token", log)
    return { text: textoTarjetaNoDisponible(order) }
  }

  const ttlHoras = vigenciaHoras()
  const body = buildCardPreferenceBody({
    order,
    siteUrl: publicSiteUrl(),
    secret,
    now: new Date(),
    ttlHours: ttlHoras,
  })

  try {
    const response = await mercadoPagoRequestAs<{
      id?: unknown
      init_point?: unknown
    }>(token, "/checkout/preferences", { method: "POST", body })
    const initPoint =
      typeof response.data.init_point === "string" &&
      response.data.init_point.startsWith("http")
        ? response.data.init_point
        : ""
    const preferenceId =
      typeof response.data.id === "string" ? response.data.id : null
    if (!initPoint) throw new Error("mp_sin_init_point")
    const persisted = await savePaymentOrderCardLink({
      orderId: order.id,
      preferenceId,
      initPoint,
      expiresAt: new Date(Date.now() + ttlHoras * 3_600_000),
    }).catch(() => false)
    logEvent("orden_pago.card_link_emitido", {
      ...log,
      persisted,
      preference_id: preferenceId,
      ttl_hours: ttlHoras,
    })
    return {
      text: respuestaLinkTarjetaTexto(order, initPoint, false),
    }
  } catch (error) {
    // 4xx de MP (monto bajo el mínimo de tarjeta, datos rechazados) o token
    // inválido: mensaje honesto; la orden sigue pagable por SPEI.
    const status = error instanceof MercadoPagoError ? error.status : null
    if (
      error instanceof MercadoPagoError &&
      (error.status === 401 || error.status === 403)
    ) {
      void markUserMpTokenInvalid(order.creatorUserId)
      dispoCache.delete(order.creatorUserId)
    }
    logEvent("orden_pago.card_link_error", {
      ...log,
      status,
      error: error instanceof Error ? error.message : String(error),
    })
    return { text: textoTarjetaNoDisponible(order) }
  }
}

/** Texto del enlace, desde el módulo puro (fuente única). */
function respuestaLinkTarjetaTexto(
  order: PaymentOrder,
  initPoint: string,
  reenvio = false
): string {
  return respuestaLinkTarjetaTextoPuro({
    order,
    initPoint,
    reenvio,
  })
}

/**
 * Notificación del webhook (`po` + `k` válidos): relée el pago contra la
 * API de MP con el token del VENDEDOR y decide. Nunca lanza — el webhook
 * responde 200 igualmente para que MP no reintente en balde.
 */
export async function procesarNotificacionTarjeta(input: {
  paymentId: string
  orderId: string
}): Promise<void> {
  const order = await findPaymentOrderByCardReference(input.orderId).catch(
    () => null
  )
  if (!order) {
    logEvent("orden_pago.card_notification_sin_orden", {
      order_id: input.orderId,
      payment_id: input.paymentId,
    })
    return
  }
  if (!order.cardPreferenceId) {
    // URL firmada de una orden sin preferencia de tarjeta: nada que hacer.
    logEvent("orden_pago.card_notification_sin_preferencia", {
      order_id: order.id,
      code: order.code,
    })
    return
  }

  // El pago se lee con el token del VENDEDOR (guarda crítica): la cuenta
  // receptora es la del creador de la orden.
  const token = await resolvePaymentOrderDepositToken(
    order.creatorUserId
  ).catch(() => null)
  if (!token) {
    logEvent("orden_pago.card_notification_sin_token", {
      order_id: order.id,
      code: order.code,
    })
    return
  }

  let payment: MpCardPayment
  try {
    const response = await mercadoPagoRequestAs<MpCardPayment>(
      token,
      `/v1/payments/${input.paymentId}`
    )
    payment = response.data
  } catch (error) {
    const status = error instanceof MercadoPagoError ? error.status : null
    if (
      error instanceof MercadoPagoError &&
      (error.status === 401 || error.status === 403)
    ) {
      void markUserMpTokenInvalid(order.creatorUserId)
      dispoCache.delete(order.creatorUserId)
    }
    logEvent("orden_pago.card_payment_read_error", {
      order_id: order.id,
      code: order.code,
      payment_id: input.paymentId,
      status,
      error: error instanceof Error ? error.message : String(error),
    })
    return
  }

  const decision = decideCardPayment({ payment, order })
  logEvent("orden_pago.card_payment_decision", {
    order_id: order.id,
    code: order.code,
    payment_id: input.paymentId,
    mp_status: payment.status ?? null,
    decision,
  })

  if (decision === "ignore") {
    // Rechazado / en proceso / otro external_reference / importe distinto /
    // depósito: no tocar la orden (el pagador puede reintentar).
    return
  }

  if (decision === "unexpected") {
    // Pago aprobado para una orden ya resuelta o en verifying: jamás cambia
    // el estado — aviso al creador para reembolso manual.
    logEvent("orden_pago.card_payment_unexpected", {
      order_id: order.id,
      code: order.code,
      payment_id: input.paymentId,
      status: order.status,
    })
    notifyCreator(
      order,
      "Pago con tarjeta para una orden ya resuelta",
      `Mercado Pago notificó un pago con tarjeta (#${input.paymentId}) por la nota ${order.code} (${order.amountMxn} MXN), pero la orden ya no está pendiente (estado: ${order.status}). Revisa el caso y reembolsa desde tu cuenta de Mercado Pago si corresponde.`
    )
    return
  }

  // "confirm": reclamar la orden bajo el tenant de ELLA (el webhook corre
  // cross-tenant). Null = otro actor la resolvió primero (idempotencia ante
  // reintentos de MP o pago simultáneo por SPEI): el ganador notifica.
  const paidAtRaw = payment.date_approved
  const paidAt =
    typeof paidAtRaw === "string" && paidAtRaw.length > 0
      ? new Date(paidAtRaw)
      : null
  const metodo =
    typeof payment.payment_method_id === "string"
      ? payment.payment_method_id
      : null

  const resultado = await runWithTenant(order.tenantId, async () =>
    confirmPaymentOrderCardPayment({
      orderId: order.id,
      paymentId: input.paymentId,
      paidAt: paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt : null,
      method: metodo,
    })
  ).catch((error: unknown) => {
    logEvent("orden_pago.card_confirm_error", {
      order_id: order.id,
      code: order.code,
      payment_id: input.paymentId,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  })

  if (!resultado) {
    logEvent("orden_pago.card_confirm_skip", {
      order_id: order.id,
      code: order.code,
      payment_id: input.paymentId,
    })
    return
  }

  logEvent("orden_pago.card_paid", {
    order_id: order.id,
    code: order.code,
    payment_id: input.paymentId,
    method: resultado.cardPaymentMethod,
    amount: resultado.amountMxn,
  })
  notifyCardPaymentConfirmed(resultado)
}

function maskPhone(phone: string): string {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}•••${phone.slice(-3)}`
}

/**
 * Replay honesto cuando el teléfono de un pagador que YA pagó una nota con
 * tarjeta envía un comprobante (o cualquier archivo) sin nada pendiente:
 * responde el estado real si el pago es reciente (24 h), null en otros
 * casos — el turno sigue su curso (silencio del canal).
 */
export async function replayNotaPagadaConTarjeta(
  phone: string
): Promise<string | null> {
  const order = await findLatestCardPaidPaymentOrderByPayerPhone(phone).catch(
    () => null
  )
  if (!order) return null
  const resolvedAt = order.resolvedAt ? Date.parse(order.resolvedAt) : NaN
  if (!Number.isFinite(resolvedAt) || Date.now() - resolvedAt > CARD_REPLAY_WINDOW_MS) {
    return null
  }
  logEvent("orden_pago.card_replay", {
    phone: maskPhone(phone),
    order_id: order.id,
    code: order.code,
  })
  return textoNotaPagadaConTarjeta(order)
}
