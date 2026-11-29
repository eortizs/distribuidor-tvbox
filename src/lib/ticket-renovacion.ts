/**
 * Datos PUROS del TICKET DE COMPRA de una renovación pagada por TRANSFERENCIA
 * o CUPÓN (carrito de /clientes, /tv3, comprobante por WhatsApp, aprobación
 * manual del admin y canje de cupones comparten el mismo motor de órdenes
 * `mp_orders`). Vivir en `lib` sin imports de servidor permite probarlos en
 * Node directo (scripts/test-ticket-renovacion.mjs); la entrega (imagen +
 * cola WhatsApp) vive en src/server/tickets/renovacion.ts.
 */

/** Datos visibles del ticket, listos para el renderer y el texto de respaldo. */
export interface TicketRenovacionResumen {
  folio: string
  cliente: string
  concepto: string
  metodoPago: string
  total: string
  moneda: string
}

/** Campos de la orden que alimentan el ticket (subconjunto de MpOrderRow). */
export interface TicketRenovacionOrdenDatos {
  id: string
  /** Método de la orden (campo `method` de la fila): transferencia | cupon
   * (el ticket no sale para mercadopago). */
  method: string
  user_name: string
  months: number
  /** Meses gratis del paquete (0 en renovaciones individuales). */
  bonus_months: number
  amount: number
  currency: string
  /** Concepto de pago ligado (el código que el comprador escribió; null en cupones). */
  concept_code: string | null
}

/**
 * Etiqueta del CONCEPTO de la compra: «Renovación 1 mes», paquetes con meses
 * gratis («Renovación 3 meses + 1 mes gratis») y abonos de saldo (`months = 0`,
 * defensa: las transferencias de saldo no existen hoy, pero la orden lo permite).
 */
export function etiquetaRenovacion(months: number, bonusMonths: number): string {
  const meses = Number.isFinite(months) ? Math.floor(months) : 0
  if (meses <= 0) return "Abono de saldo"
  const base = `Renovación ${meses} ${meses === 1 ? "mes" : "meses"}`
  const bonus = Number.isFinite(bonusMonths) ? Math.floor(bonusMonths) : 0
  if (bonus > 0) {
    return `${base} + ${bonus} ${bonus === 1 ? "mes gratis" : "meses gratis"}`
  }
  return base
}

/** Etiqueta del MÉTODO de pago en el ticket (campo «Método de pago»). */
export function etiquetaMetodoPago(method: string): string {
  if (method === "transferencia") return "Transferencia"
  if (method === "cupon") return "Cupón"
  return "Mercado Pago"
}

/**
 * Folio visible del ticket: el CÓDIGO DE CONCEPTO de pago — el comprador lo
 * recibió y lo escribió al transferir, es su identificador natural. Sin
 * concepto ligado (órdenes de la era previa y CANJES CON CUPÓN, que no
 * acuñan concepto), el id corto de la orden.
 */
export function folioRenovacion(
  orderId: string,
  conceptCode: string | null
): string {
  const codigo = conceptCode?.trim()
  if (codigo) return codigo
  return orderId.replace(/-/g, "").slice(0, 8).toUpperCase()
}

/** Resumen del ticket a partir de la orden pagada. */
export function resumenRenovacion(
  orden: TicketRenovacionOrdenDatos
): TicketRenovacionResumen {
  return {
    folio: folioRenovacion(orden.id, orden.concept_code),
    cliente: orden.user_name,
    concepto: etiquetaRenovacion(orden.months, orden.bonus_months),
    metodoPago: etiquetaMetodoPago(orden.method),
    total: Math.max(0, orden.amount).toFixed(2),
    moneda: orden.currency || "MXN",
  }
}

/**
 * Mensaje de TEXTO de respaldo con la MISMA información del ticket: si la
 * captura de la imagen falla (sin Chrome, disco, red), el comprador nunca se
 * queda sin su comprobante de compra.
 */
export function textoTicketRenovacion(
  resumen: TicketRenovacionResumen
): string {
  return [
    "Ticket de compra",
    `Folio: ${resumen.folio}`,
    `Cliente: ${resumen.cliente}`,
    `Concepto: ${resumen.concepto}`,
    `Método de pago: ${resumen.metodoPago}`,
    "Estado: Pagado",
    `Total: $${resumen.total} ${resumen.moneda}`,
    "¡Gracias por tu preferencia!",
  ].join("\n")
}
