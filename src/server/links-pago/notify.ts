import { enqueueWhatsAppForPhone, WHATSAPP_KIND_PAYMENT_ORDER } from "@/server/whatsapp/service"
import { createPaymentOrderNotification } from "@/server/notifications/service"
import { runWithTenant } from "@/server/tenant/context"
import { paymentOrderConceptoVisible } from "@/lib/links-pago"
import { formatearNotaDigital } from "@/lib/nota-digital"
import { itemsDeNota } from "@/server/nota-digital/repository"
import { generarTicketDeNota } from "@/server/tickets/nota"
import { maybeInviteLoyalty } from "@/server/lealtad/service"
import { acreditarPuntosDeOrdenQuiet } from "@/server/recompensas/service"

import type { PaymentOrder } from "./repository"

/*
 * Avisos de DEPÓSITO CONFIRMADO de una orden de pago: campana al creador
 * (con espejo WhatsApp) + WhatsApp directo al pagador si su teléfono está
 * ligado. Viven en un módulo propio (sin depender del flujo de revisión del
 * comprobante) para que TODOS los confirmadores los compartan sin ciclos de
 * importación: el chequeo inmediato y el verificador en background
 * (deposit-verifier.ts) y la rama webhook de depósitos (mercadopago/
 * service.ts → deposit-check.ts). Toda confirmación lleva comprobante
 * validado por IMPORTE y depósito acreditado (el concepto de pago es libre).
 *
 * NOTA DIGITAL (módulo Pedidos): al confirmarse, el WhatsApp al pagador es
 * el TICKET DE COMPRA como IMAGEN JPEG con el PEDIDO desglosado
 * (`src/server/tickets/nota.ts`: esmeralda usa el diseño de
 * assets/ticket-esmeralda.html con tabla de productos; el resto conserva el
 * de FlujoTV). Si la generación de la imagen falla (sin Chrome, red, disco),
 * degrada al TEXTO de la nota desglosada de siempre — el pagador nunca se
 * queda sin aviso. El tendero conserva su campana «cobro confirmado»; no se
 * le reenvía la nota.
 */

function money(amount: number): string {
  return `$${amount.toFixed(2)} MXN`
}

function maskPhone(phone: string): string {
  return phone.length <= 4 ? phone : `${phone.slice(0, 3)}•••${phone.slice(-3)}`
}

/** Fecha legible de la nota, en hora de México (determinista). */
function fechaNota(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso))
}

/** Texto de la Nota Digital desglosada de una orden ya pagada. */
export async function notaDigitalTexto(order: PaymentOrder): Promise<string> {
  const lineas = await itemsDeNota(order.id).catch(() => [])
  return formatearNotaDigital({
    code: order.code,
    fecha: fechaNota(order.resolvedAt ?? order.createdAt),
    negocio: order.creatorUsername?.trim() || "tu negocio",
    lineas,
    total: order.amountMxn,
  })
}

/** Fecha y hora del depósito acreditado, en hora de México (determinista). */
function fechaDeposito(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(iso))
}

/**
 * Entrega al pagador el TICKET DE COMPRA como IMAGEN JPEG por WhatsApp (la
 * imagen se ve con el branding de inmediato en el chat; un PDF solo muestra
 * un icono) con caption de confirmación. Es la vía ÚNICA de los dos
 * confirmadores de una orden del módulo Pedidos: la confirmación automática
 * por depósito (`notifyDepositConfirmedInTenant`) y la aprobación manual del
 * creador (`resolvePaymentOrderAction`, fire-and-forget para no frenar la
 * UI). Nunca lanza: si la imagen no se puede generar, encola el TEXTO de la
 * nota desglosada de siempre.
 */
export async function entregarTicketCompraAlPagador(
  order: PaymentOrder
): Promise<void> {
  if (!order.payerPhone) return
  const lineas = await itemsDeNota(order.id).catch(() => [])
  // ACREDITACIÓN DE PUNTOS: ANTES de generar el ticket para que el documento
  // muestre los puntos ganados. Es el CUELLO ÚNICO de las tres vías de
  // confirmación (depósito, tarjeta y aprobación manual) y ya corre bajo
  // runWithTenant del tenant de la orden. La acreditación es idempotente
  // (índice único por orden) y `...Quiet` jamás lanza: un fallo del programa
  // de puntos no rompe el ticket ni el aviso.
  await acreditarPuntosDeOrdenQuiet(order)
  try {
    const imagen = await generarTicketDeNota(order, lineas)
    // Awaited: el INSERT de la invitación (abajo) debe quedar DESPUÉS del
    // ticket en `wa_outbox` — el dispatcher envía por `created_at` y la
    // invitación jamás puede adelantar al comprobante de compra.
    await enqueueWhatsAppForPhone({
      userId: order.creatorUserId,
      phone: order.payerPhone,
      kind: WHATSAPP_KIND_PAYMENT_ORDER,
      // El caption es SOLO el nombre del documento: la imagen ya trae toda
      // la información (folio, renglones, total, estado) y el texto
      // adicional sería redundancia en el chat.
      title: "Ticket de compra",
      body: "",
      attachment: {
        path: imagen.filePath,
        name: `Ticket ${order.code}.jpg`,
        mime: imagen.mime,
      },
    })
    await inviteLoyaltyQuiet(order)
    return
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `tickets: ticket_imagen_fallback_texto ${order.code}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  }
  notifyPayer(order, "Tu Nota Digital", await notaDigitalTexto(order))
  await inviteLoyaltyQuiet(order)
}

/**
 * Invitación al Plan de Lealtad, SIEMPRE después del ticket (orden
 * ticket → invitación en la cola). `maybeInviteLoyalty` ya no lanza; el
 * try/catch extra es la red de seguridad de la rama de fallback a texto.
 */
async function inviteLoyaltyQuiet(order: PaymentOrder): Promise<void> {
  try {
    await maybeInviteLoyalty(order)
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `lealtad: post_ticket ${order.code}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  }
}

/** Aviso al creador por campana (con espejo WhatsApp); nunca lanza. */
export function notifyCreator(
  order: PaymentOrder,
  title: string,
  body: string
): void {
  createPaymentOrderNotification({
    userId: order.creatorUserId,
    orderId: order.id,
    title,
    body,
  })
}

/** Confirmación DIRECTA al pagador por WhatsApp; nunca lanza. */
function notifyPayer(
  order: PaymentOrder,
  title: string,
  body: string
): void {
  if (!order.payerPhone) return
  void enqueueWhatsAppForPhone({
    userId: order.creatorUserId,
    phone: order.payerPhone,
    kind: WHATSAPP_KIND_PAYMENT_ORDER,
    title,
    body,
  })
}

/**
 * El pagador contactó (primer binding de su teléfono: recibió el código y
 * la CLABE por WhatsApp). Campana SOLO al creador — el pagador ya está en
 * el chat y su confirmación fluye por ahí. Se dispara UNA vez por orden
 * (`touchPaymentOrderPayer` devuelve true solo en el primer binding).
 */
export function notifyPayerContacted(order: PaymentOrder, phone: string): void {
  const entrega =
    order.origin === "nota"
      ? `abrió tu nota digital ${order.code} (${money(
          order.amountMxn
        )}) y recibió el importe y la CLABE.`
      : `abrió tu link ${order.code} (${money(
          order.amountMxn
        )}) y recibió el concepto de pago ${paymentOrderConceptoVisible(order)} y la CLABE.`
  notifyCreator(
    order,
    "Pagador en contacto",
    `El pagador (WhatsApp ${maskPhone(phone)}) ${entrega} Te avisaremos cuando envíe su comprobante o cuando el pago se confirme.`
  )
}

/**
 * Depósito confirmado CON comprobante validado (chequeo inmediato del
 * turno, verificador del carril 'verifying' y barrido/webhook — toda
 * confirmación pasa por el comprobante): los textos lo mencionan.
 *
 * El aviso corre bajo el tenant de la ORDEN (§4.5 2A): desde el barrido
 * cross-tenant llega bajo `runAsPlatform`, donde el GUC de tenant no existe
 * — el trigger dejaría `tenant_id` NULL y los INSERTs en `notifications`/
 * `wa_outbox` fallarían en silencio.
 */
export function notifyDepositConfirmed(order: PaymentOrder): void {
  void runWithTenant(order.tenantId, async () => {
    await notifyDepositConfirmedInTenant(order)
  }).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `links_pago: notify_deposit_confirmed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  })
}

async function notifyDepositConfirmedInTenant(
  order: PaymentOrder
): Promise<void> {
  const pagador = order.payerPhone ? ` (WhatsApp ${maskPhone(order.payerPhone)})` : ""
  // Solo la fecha: los dos textos ya dicen «acreditado en tu cuenta» (antes
  // repetían «…acreditado en tu cuenta acreditado el …»).
  const deposito = order.mpDepositAt ? ` el ${fechaDeposito(order.mpDepositAt)}` : ""
  notifyCreator(
    order,
    "Cobro confirmado por depósito",
    order.origin === "nota"
      ? `El pagador${pagador} pagó tu nota digital ${order.code} (${money(
          order.amountMxn
        )}): el comprobante pasó la validación por importe y el depósito quedó acreditado en tu cuenta${deposito}.`
      : `El pagador${pagador} de tu orden ${order.code} pagó ${money(
          order.amountMxn
        )}: el comprobante pasó la validación automática (importe) y el depósito quedó acreditado en tu cuenta${deposito}.`
  )

  if (order.origin === "nota") {
    await entregarTicketCompraAlPagador(order)
    return
  }

  notifyPayer(
    order,
    "Pago confirmado",
    `Recibimos tu comprobante y confirmamos el depósito de ${money(
      order.amountMxn
    )} en la cuenta. Tu pago quedó validado. Gracias.`
  )
}

/**
 * Pago con TARJETA confirmado por el webhook de Mercado Pago (carril de la
 * nota digital): espejo de `notifyDepositConfirmed` — campana al creador
 * (mencionando que MP le descuenta su comisión) + al pagador el TICKET JPEG
 * con método «Tarjeta» para `origin='nota'` (texto simple para otros
 * orígenes, que hoy no emiten tarjeta). El aviso corre bajo el tenant de la
 * ORDEN (§4.5 2A): el webhook llega bajo `runAsPlatform`.
 */
export function notifyCardPaymentConfirmed(order: PaymentOrder): void {
  void runWithTenant(order.tenantId, async () => {
    const pagador = order.payerPhone
      ? ` (WhatsApp ${maskPhone(order.payerPhone)})`
      : ""
    const objeto =
      order.origin === "nota" ? `tu nota digital ${order.code}` : `tu orden ${order.code}`
    notifyCreator(
      order,
      "Cobro confirmado con tarjeta",
      `El pagador${pagador} pagó ${objeto} (${money(
        order.amountMxn
      )}) con tarjeta vía Mercado Pago. La orden quedó pagada por el total: la comisión de Mercado Pago se descuenta de tu saldo.`
    )

    if (order.origin === "nota") {
      await entregarTicketCompraAlPagador(order)
      return
    }

    notifyPayer(
      order,
      "Pago confirmado",
      `Tu pago con tarjeta de ${money(order.amountMxn)} quedó confirmado. Gracias.`
    )
  }).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `links_pago: notify_card_payment_confirmed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  })
}
