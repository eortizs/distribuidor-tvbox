import { getClientWhatsappPhone } from "@/server/clientes/metadata"
import { runWithTenant, tenantIdOfUser } from "@/server/tenant/context"
import {
  enqueueWhatsAppForPhone,
  enqueueWhatsAppForUser,
  getWhatsAppPhoneOf,
  WHATSAPP_KIND_RENEWAL_TICKET,
} from "@/server/whatsapp/service"

import {
  resumenRenovacion,
  textoTicketRenovacion,
  type TicketRenovacionOrdenDatos,
  type TicketRenovacionResumen,
} from "@/lib/ticket-renovacion"

import { generarTicketImagen, type TicketImagenGenerado } from "./ticket-imagen"
import type { TicketCompraDatos } from "./ticket-html"

/*
 * Entrega del TICKET DE COMPRA de una renovación pagada por TRANSFERENCIA o
 * CUPÓN: el mismo mecanismo del módulo Pedidos (imagen JPEG vía `wa_outbox`
 * con adjunto; el chat muestra el ticket con su branding de inmediato)
 * aplicado a las órdenes `mp_orders` method='transferencia' cuando se
 * reclaman a `paid` (approveTransferOrder/approveClientTransferOrder) y
 * method='cupon' cuando el canje debita el saldo del comprador
 * (createCouponOrder, solo en el INSERT nuevo). Un solo disparador por
 * método cubre TODAS las vías de cada pago: transferencia (carrito de
 * /clientes, /tv3, comprobante por WhatsApp de clientes y la aprobación
 * manual del admin) y cupón (sheet, paquetes, herramienta canjear_renovacion
 * del Asistente y el interceptor de WhatsApp — todos llaman
 * createCouponOrder).
 *
 * El ticket es el COMPROBANTE DE COMPRA (estado «Pagado»): se entrega al
 * confirmarse el pago, no al aplicarse la renovación — el resultado de la
 * renovación ya avisa por campana/WhatsApp (renewal_success /
 * client_renewal). Igual que en Pedidos, el fallo es DATO: sin Chrome o sin
 * archivo, degrada al TEXTO con la misma información (el pagador nunca se
 * queda sin comprobante) y NUNCA lanza ni frena la renovación.
 *
 * El envío corre DETACHED bajo el tenant del COMPRADOR (systemPool →
 * runWithTenant): la continuación fire-and-forget puede nacer en un
 * scheduler cross-tenant o tras los awaits de la ruta HTTP y el INSERT en
 * `wa_outbox` y las lecturas de `users`/`client_metadata` necesitan el GUC
 * de tenant (§4.5, hallazgo ALS 2026-11-24).
 *
 * DESTINATARIO: quien paga. En transferencia puede ser el CLIENTE de FlujoTV
 * (órdenes `wa_cliente*`, teléfono de `client_metadata`); en cupón el pagador
 * es SIEMPRE el comprador registrado (su saldo se debita), así que la rama
 * cliente no aplica pero se conserva por simetría.
 */

/** Orígenes de órdenes creadas por CLIENTES de FlujoTV vía WhatsApp (/renovar):
 * el pagador es el cliente (no es usuario del panel; su teléfono vive en
 * `client_metadata`). Fuente local: importar de mercadopago/service sería
 * ciclo (service importa este módulo). */
function esOrdenDeCliente(origin: string | null): boolean {
  return origin === "wa_cliente" || origin === "wa_cliente_admin"
}

/** A quién llega el ticket: teléfono explícito (cliente) o vía usuario
 * (comprador registrado; `enqueueWhatsAppForUser` resuelve y suprime). */
interface DestinoTicket {
  userId: string
  /** Presente = cliente FlujoTV (envío directo por teléfono). */
  phone: string | null
}

async function resolverDestino(
  orden: TicketRenovacionOrdenDatos & { origin: string | null },
  buyerUserId: string
): Promise<DestinoTicket | null> {
  if (esOrdenDeCliente(orden.origin)) {
    const rawPhone = await getClientWhatsappPhone(orden.user_name)
    if (!rawPhone) return null
    // La cola envía con onWhatsApp: solo dígitos (el `+` opcional de
    // client_metadata no viaja).
    return { userId: buyerUserId, phone: rawPhone.replace(/\D+/g, "") }
  }
  const phone = await getWhatsAppPhoneOf(buyerUserId)
  if (!phone) return null
  return { userId: buyerUserId, phone: null }
}

function adjuntoDe(
  imagen: TicketImagenGenerado,
  nombreVisible: string
): { path: string; name: string; mime: string } {
  return { path: imagen.filePath, name: nombreVisible, mime: imagen.mime }
}

async function encolar(
  destino: DestinoTicket,
  payload: {
    title: string
    body: string
    imagen?: TicketImagenGenerado | null
    nombreVisible?: string
  }
): Promise<void> {
  const attachment = payload.imagen
    ? adjuntoDe(payload.imagen, payload.nombreVisible ?? payload.imagen.fileName)
    : null
  if (destino.phone) {
    await enqueueWhatsAppForPhone({
      userId: destino.userId,
      phone: destino.phone,
      kind: WHATSAPP_KIND_RENEWAL_TICKET,
      title: payload.title,
      body: payload.body,
      attachment,
    })
    return
  }
  await enqueueWhatsAppForUser({
    userId: destino.userId,
    notificationId: null,
    kind: WHATSAPP_KIND_RENEWAL_TICKET,
    title: payload.title,
    body: payload.body,
    attachment,
  })
}

/** Datos visibles de la pieza (copy original de FlujoTV, assets/ticket-flujotv.html). */
function datosTicket(
  resumen: TicketRenovacionResumen,
  instante: Date
): TicketCompraDatos {
  const fecha = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(instante)
  const hora = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(instante)
  return {
    titulo: "Ticket de compra",
    subtitulo: "Gracias por seguir con nosotros",
    fecha,
    hora,
    folio: resumen.folio,
    cliente: resumen.cliente,
    concepto: resumen.concepto,
    metodoPago: resumen.metodoPago,
    estado: "Pagado",
    total: resumen.total,
    moneda: resumen.moneda,
    etiquetaTotal: "Total",
    tagline: "Tu entretenimiento, sin límites",
    gracias: "¡Gracias por tu preferencia!",
    equipo: "Equipo Flujo TV",
  }
}

/** Entrega en el tenant del comprador (resolución de destino + envío). */
async function entregarEnTenant(
  orden: TicketRenovacionOrdenDatos & { origin: string | null },
  buyerUserId: string
): Promise<void> {
  const destino = await resolverDestino(orden, buyerUserId)
  if (!destino) return
  const resumen = resumenRenovacion(orden)
  try {
    const imagen = await generarTicketImagen(
      datosTicket(resumen, new Date()),
      // El archivo en disco se nombra por el ID de la orden (inmutable): el
      // folio visible (concept_code) es reciclable entre órdenes y una orden
      // nueva que lo re-acuñe sobrescribiría la imagen aún referenciada por
      // una fila de cola pendiente (patrón de Pedidos).
      `ticket-${orden.id}`
    )
    await encolar(destino, {
      // El caption es SOLO el nombre del documento: la imagen ya trae toda
      // la información (folio, cliente, total, estado). El nombre visible
      // conserva el folio (solo trazabilidad; WhatsApp no lo muestra en
      // imágenes).
      title: "Ticket de compra",
      body: "",
      imagen,
      nombreVisible: `Ticket ${resumen.folio}.jpg`,
    })
    return
  } catch (error) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `tickets: renewal_ticket_fallback_texto ${orden.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  }
  await encolar(destino, {
    title: "Ticket de compra",
    body: textoTicketRenovacion(resumen),
  })
}

/**
 * Entrega el ticket de compra de una renovación YA PAGADA (transferencia
 * reclamada a `paid` o canje de cupón con débito aplicado). Fire-and-forget
 * y a prueba de todo: determina el tenant del comprador, resuelve al pagador
 * (comprador registrado o cliente de WhatsApp) y envía la imagen con
 * fallback a texto. Solo transferencias y cupones; sin comprador o sin
 * WhatsApp registrado no hace nada. El llamador la invoca detached tras el
 * pago confirmado — jamás frena ni lanza.
 */
export function entregarTicketRenovacion(
  orden: TicketRenovacionOrdenDatos & {
    method: string
    origin: string | null
    buyer_user_id: string | null
  }
): void {
  // Métodos con entrega de ticket: transferencia y cupón. El checkout de
  // Mercado Pago conserva su flujo propio (sin ticket).
  if (orden.method !== "transferencia" && orden.method !== "cupon") return
  const buyerUserId = orden.buyer_user_id
  if (!buyerUserId) return
  void (async () => {
    // Tenant del comprador (lectura systemPool, cacheada): determinista,
    // independiente del contexto del escritor.
    const tenantId = await tenantIdOfUser(buyerUserId)
    if (!tenantId) return
    await runWithTenant(tenantId, () => entregarEnTenant(orden, buyerUserId))
  })().catch((error: unknown) =>
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `tickets: renewal_ticket ${orden.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    )
  )
}
