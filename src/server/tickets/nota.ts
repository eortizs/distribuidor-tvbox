import { pool } from "@/server/db"
import { cantidadTexto, totalDeLineas, type NotaDigitalLinea } from "@/lib/nota-digital"
import { findTenantById } from "@/server/tenant/context"
import { puntosDeOrden } from "@/server/recompensas/service"

import {
  generarTicketEsmeraldaImagen,
  generarTicketImagen,
  type TicketImagenGenerado,
} from "./ticket-imagen"
import {
  TICKET_ESMERALDA_COPY,
  TICKET_ESMERALDA_SLUG,
  type TicketEsmeraldaDatos,
} from "./ticket-esmeralda-html"
import type { TicketCompraDatos } from "./ticket-html"

import type { PaymentOrder } from "@/server/links-pago/repository"

/*
 * Ticket de compra del módulo Pedidos (órdenes `payment_orders` con
 * `origin='nota'`): datos del PEDIDO → imagen JPEG. Es la fuente ÚNICA de las
 * dos vías de entrega — el WhatsApp al pagador cuando el depósito se
 * concilia (`links-pago/notify.ts`) y el botón «Ver ticket» del panel
 * (`GET /api/nota-digital/ticket`) — para que ambas pinten EXACTAMENTE el
 * mismo documento.
 *
 * Template por tenant: el negocio esmeralda usa el diseño de
 * `assets/ticket-esmeralda.html` con la TABLA DE PRODUCTOS desglosada
 * (renglones congelados de `nota_digital_items`); el resto de tenants
 * conserva el ticket de FlujoTV (resumen, sin desglose).
 *
 * El TOTAL es SIEMPRE `order.amountMxn` (lo depositado): el subtotal se
 * calcula con la suma de renglones ya redondeados y coincide al centavo por
 * construcción; si alguna vez no coincidiera, manda el monto de la orden.
 * Los pedidos no guardan desglose de impuestos, así que el ticket de
 * esmeralda omite la fila de IVA.
 */

const ZONA = "America/Mexico_City"

/** Instante del ticket: cuándo se confirmó el pago (o cuándo se creó). */
function instanteDelTicket(order: PaymentOrder): Date {
  const iso = order.resolvedAt ?? order.createdAt
  const fecha = new Date(iso)
  return Number.isFinite(fecha.getTime()) ? fecha : new Date()
}

/** «28 de noviembre de 2026», en hora de México (determinista). */
function fechaLarga(fecha: Date): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(fecha)
}

/** «28/11/2026», en hora de México (determinista, sin separadores del locale). */
function fechaCorta(fecha: Date): string {
  const partes = new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(fecha)
  const valor = (tipo: string) =>
    partes.find((parte) => parte.type === tipo)?.value ?? ""
  return `${valor("day")}/${valor("month")}/${valor("year")}`
}

/** «10:14», en hora de México (determinista). */
function hora(fecha: Date): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: ZONA,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(fecha)
}

/** Nombre del CLIENTE: cliente ligado a la orden (registro local del
 *  negocio), si no el nombre de perfil del pagador, si no genérico. */
async function clienteDelTicket(order: PaymentOrder): Promise<string> {
  if (order.clientId) {
    const result = await pool
      .query<{ name: string }>(
        `SELECT name FROM clients WHERE id = $1::uuid`,
        [order.clientId]
      )
      .catch(() => ({ rows: [] as { name: string }[] }))
    const nombre = result.rows[0]?.name?.trim()
    if (nombre) return nombre
  }
  return order.payerName?.trim() || "Cliente"
}

/** Concepto del ticket de FlujoTV a partir de los renglones de la comanda. */
function conceptoDelTicket(lineas: NotaDigitalLinea[]): string {
  if (lineas.length === 0) return "Compra"
  if (lineas.length === 1) return lineas[0].nombre || "Compra"
  return `${lineas.length} artículos`
}

/** Método de pago del ticket: Tarjeta cuando el carril de Checkout Pro
 *  confirmó la orden (webhook de MP); Transferencia en los demás casos. */
function metodoPagoDelTicket(order: PaymentOrder): string {
  return order.cardPaymentId ? "Tarjeta" : "Transferencia"
}

/** Datos del ticket de ESMERALDA: el pedido desglosado renglón por renglón. */
export function datosTicketEsmeralda(
  order: PaymentOrder,
  lineas: NotaDigitalLinea[],
  puntosGanados: number | null = null
): TicketEsmeraldaDatos {
  const instante = instanteDelTicket(order)
  // El TOTAL es SIEMPRE el monto de la orden (lo depositado). El subtotal es
  // la suma de renglones ya redondeados y coincide al centavo por
  // construcción; si alguna vez no cuadrara (renglón mutado, orden legacy),
  // manda el monto depositado y se deja traza: un comprobante con un
  // subtotal que no suma al total sería un error contable visible.
  const suma = lineas.length > 0 ? totalDeLineas(lineas) : order.amountMxn
  const cuadra = Math.abs(suma - order.amountMxn) <= 0.005
  if (!cuadra) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `tickets: subtotal_no_cuadra ${order.code}: renglones=${suma} orden=${order.amountMxn}`,
      })
    )
  }
  return {
    ...TICKET_ESMERALDA_COPY,
    fechaLarga: fechaLarga(instante),
    fechaCorta: fechaCorta(instante),
    hora: hora(instante),
    folio: order.code,
    items: lineas.map((linea) => ({
      cantidad: cantidadTexto(linea.cantidad),
      // La promoción aplicada viaja en el nombre del renglón: el ticket es
      // el comprobante y debe explicar por qué el importe es menor.
      nombre: linea.promocion ? `${linea.nombre} (${linea.promocion})` : linea.nombre,
      precioUnitario: linea.precioUnitario,
      subtotal: linea.importeLinea,
    })),
    subtotal: cuadra ? suma : order.amountMxn,
    iva: null,
    total: order.amountMxn,
    moneda: "MXN",
    metodoPago: metodoPagoDelTicket(order),
    estado: "Pagado",
    puntosGanados,
  }
}

/** Datos del ticket de FlujoTV (resto de tenants): resumen sin desglose. */
export async function datosTicketFlujo(
  order: PaymentOrder,
  lineas: NotaDigitalLinea[],
  puntosGanados: number | null = null
): Promise<TicketCompraDatos> {
  const instante = instanteDelTicket(order)
  return {
    titulo: "Ticket de compra",
    subtitulo: "Gracias por seguir con nosotros",
    fecha: fechaLarga(instante),
    hora: hora(instante),
    folio: order.code,
    cliente: await clienteDelTicket(order),
    concepto: conceptoDelTicket(lineas),
    metodoPago: metodoPagoDelTicket(order),
    estado: "Pagado",
    total: order.amountMxn.toFixed(2),
    moneda: "MXN",
    etiquetaTotal: "Total",
    tagline: order.creatorUsername?.trim() || "SPEILink",
    gracias: "¡Gracias por tu compra!",
    equipo: "SPEILink",
    puntosGanados,
  }
}

/**
 * Imagen del ticket de una nota YA PAGADA. Elige el template por tenant
 * (esmeralda → diseño con tabla de productos; resto → FlujoTV) y la deja en
 * `storage/tickets/ticket-<orderId>.jpg`. Lanza si no hay Chrome o la captura
 * falla: el llamador degrada al texto de la nota desglosada.
 *
 * El archivo en disco se nombra por el ID (inmutable): el CÓDIGO de la orden
 * es reciclable (único solo entre activas) y una orden nueva que lo re-acuñe
 * sobrescribiría la imagen aún referenciada por una fila de cola pendiente —
 * el pagador viejo recibiría el ticket equivocado.
 */
export async function generarTicketDeNota(
  order: PaymentOrder,
  lineas: NotaDigitalLinea[]
): Promise<TicketImagenGenerado> {
  // El ticket es el COMPROBANTE DEL PAGO CONFIRMADO: los dos llamadores
  // (depósito conciliado y aprobación manual) re-leen la orden ya pagada. La
  // guardia evita que un llamador futuro imprima «Pagado» sobre una orden que
  // no lo está.
  if (order.status !== "paid") {
    throw new Error(`ticket_orden_no_pagada:${order.status}`)
  }
  if (lineas.length === 0) {
    // Los renglones se congelan con la orden: sin ninguno, el ticket saldría
    // con la tabla vacía. Se entrega igual (el pago es real y el comprobante
    // debe existir) pero se deja traza para diagnosticar.
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        error: `tickets: ticket_sin_renglones ${order.code}`,
      })
    )
  }
  const nombreBase = `ticket-${order.id}`
  const tenant = await findTenantById(order.tenantId).catch(() => null)
  // Puntos ganados (Recompensas): lectura BEST-EFFORT del ledger — las dos
  // vías (WhatsApp y «Ver ticket») pintan el MISMO documento porque ambos
  // pasan por aquí, no por parámetros desde un solo disparador.
  const abono = await puntosDeOrden(order.id)
  const puntosGanados = abono && abono.puntos > 0 ? abono.puntos : null
  if (tenant?.slug === TICKET_ESMERALDA_SLUG) {
    return generarTicketEsmeraldaImagen(
      datosTicketEsmeralda(order, lineas, puntosGanados),
      nombreBase
    )
  }
  return generarTicketImagen(
    await datosTicketFlujo(order, lineas, puntosGanados),
    nombreBase
  )
}
