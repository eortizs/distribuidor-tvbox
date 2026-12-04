import { validateMercadoPagoSignature } from "@/server/mercadopago/signature"
import { runAsPlatform } from "@/server/tenant/context"
import { processPaymentNotification } from "@/server/mercadopago/service"
import {
  esOrderIdValido,
  verifyCardNotificationKey,
} from "@/lib/pedidos-tarjeta"
import { procesarNotificacionTarjeta } from "@/server/nota-digital/tarjeta"

interface WebhookPayload {
  type?: unknown
  topic?: unknown
  action?: unknown
  data?: unknown
  id?: unknown
}

/**
 * Notificaciones de Mercado Pago (webhook), endpoint público sin sesión.
 *
 * Seguridad: el cuerpo de la notificación NO es fuente de verdad. Solo se
 * extrae el identificador del pago y el estado real se consulta a la API de
 * MP con el token del vendedor, verificando monto, moneda y
 * `external_reference` contra la orden en la base de datos. Con
 * `MERCADOPAGO_WEBHOOK_SECRET` configurado, además se valida el header
 * `x-signature` y una notificación sin firma válida se rechaza con 401
 * antes de consumir la API de MP.
 *
 * CARRIL DE TARJETA (nota digital, Checkout Pro): si la petición trae los
 * parámetros `po` + `k` del `notification_url` de la preferencia, la
 * autenticación es el HMAC propio (`verifyCardNotificationKey`) y la
 * validación global de `x-signature` se OMITE para esa petición — el secret
 * de firma de MP es por cuenta y una cuenta de negocio puede tener otro
 * (o ninguno). La orden se reclama solo desde 'pending' con el pago releído
 * de la API (`procesarNotificacionTarjeta`).
 *
 * Siempre responde 200 salvo firma/clave inválida: cualquier otro código
 * haría que Mercado Pago reintente con backoff sobre eventos que ya se
 * procesaron (o que no nos competen).
 */
export async function POST(request: Request) {
  // Webhook de MP (lista blanca §4.2): cross-tenant por diseño — la
  // plataforma resuelve el pago y cada orden vive en su tenant.
  return runAsPlatform(() => handleWebhook(request))
}

async function handleWebhook(request: Request) {
  let payload: WebhookPayload = {}

  try {
    const contentType = request.headers.get("content-type") ?? ""
    if (contentType.includes("application/json")) {
      payload = (await request.json()) as WebhookPayload
    } else {
      const form = await request.formData()
      payload = Object.fromEntries(form.entries()) as WebhookPayload
    }
  } catch {
    // Cuerpo ilegible: nada que procesar, pero se confirma la recepción.
    return Response.json({ ok: true, received: true })
  }

  const eventType =
    typeof payload.type === "string"
      ? payload.type
      : typeof payload.topic === "string"
        ? payload.topic
        : typeof payload.action === "string" && payload.action.startsWith("payment")
          ? "payment"
          : ""

  if (eventType !== "payment") {
    return Response.json({ ok: true, received: true })
  }

  // La notificación trae el id del pago en `data.id` (JSON) o en `data_id` /
  // `id` (form-urlencoded, formato IPN clásico).
  const dataRecord =
    typeof payload.data === "object" && payload.data !== null
      ? (payload.data as Record<string, unknown>)
      : {}
  const rawId =
    typeof dataRecord.id === "string" && dataRecord.id.trim().length > 0
      ? dataRecord.id.trim()
      : typeof dataRecord.id === "number"
        ? String(dataRecord.id)
        : typeof payload.id === "string" && payload.id.trim().length > 0
          ? payload.id.trim()
          : ""

  if (rawId.length === 0 || !/^\d+$/.test(rawId)) {
    return Response.json({ ok: true, received: true })
  }

  // Carril de tarjeta: el notification_url de la preferencia trae `po` (el
  // ID de la orden) + `k` (HMAC del ID con MERCADOPAGO_WEBHOOK_SECRET).
  const url = new URL(request.url)
  const poParam = url.searchParams.get("po")
  const kParam = url.searchParams.get("k")
  if (poParam !== null || kParam !== null) {
    const po = poParam ?? ""
    const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() ?? ""
    if (
      !esOrderIdValido(po) ||
      !verifyCardNotificationKey({ orderId: po, key: kParam, secret })
    ) {
      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          warn: `mercadopago: webhook tarjeta con clave inválida (orden ${po || "?"})`,
        })
      )
      return Response.json(
        {
          ok: false,
          error: {
            code: "invalid_notification_key",
            message: "Clave de la notificación inválida.",
          },
        },
        { status: 401 }
      )
    }
    try {
      await procesarNotificacionTarjeta({ paymentId: rawId, orderId: po })
    } catch (error) {
      // Fallo de proceso: se registra y se responde 200 — MP no reintenta
      // en balde; un pago que quedó en medio se recupera cuando el pagador
      // o el creador preguntan por la orden (relectura del webhook en el
      // reintento de MP si el fallo fue transitorio).
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          error: `mercadopago: webhook tarjeta orden ${po} pago ${rawId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        })
      )
    }
    return Response.json({ ok: true, received: true })
  }

  if (
    !validateMercadoPagoSignature({
      signatureHeader: request.headers.get("x-signature"),
      requestId: request.headers.get("x-request-id"),
      paymentId: rawId,
    })
  ) {
    // Firma inválida: no se procesa ni se consume la API de MP. No responde
    // 200 para que no se confunda con una recepción procesada.
    console.warn(
      JSON.stringify({
        ts: new Date().toISOString(),
        warn: `mercadopago: webhook con firma inválida (pago ${rawId})`,
      })
    )
    return Response.json(
      {
        ok: false,
        error: {
          code: "invalid_signature",
          message: "Firma de la notificación inválida.",
        },
      },
      { status: 401 }
    )
  }

  try {
    await processPaymentNotification({ paymentId: rawId })
  } catch (error) {
    // Fallo de proceso: se registra y se responde 200. MP reintenta las
    // notificaciones ante fallos reales de su lado; si el pago existió y la
    // orden quedó en medio, la conciliación del GET la recupera.
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `mercadopago: webhook pago ${rawId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  }

  return Response.json({ ok: true, received: true })
}
