/**
 * Pruebas de la lógica pura del TICKET DE COMPRA de renovaciones pagadas por
 * TRANSFERENCIA o CUPÓN (src/lib/ticket-renovacion.ts): etiqueta del concepto
 * (renovaciones, paquetes con meses gratis, abonos de saldo), etiqueta del
 * método de pago, folio visible (código de concepto de pago, fallback al id
 * corto), resumen del ticket y texto de respaldo cuando la imagen no se puede
 * generar. Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-ticket-renovacion.mjs
 */
import assert from "node:assert/strict"

import {
  etiquetaMetodoPago,
  etiquetaRenovacion,
  folioRenovacion,
  resumenRenovacion,
  textoTicketRenovacion,
} from "../src/lib/ticket-renovacion.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

// ── Etiqueta del concepto ───────────────────────────────────────────────────

check("renovación de 1 mes en singular", () => {
  assert.equal(etiquetaRenovacion(1, 0), "Renovación 1 mes")
})

check("renovación de varios meses en plural", () => {
  assert.equal(etiquetaRenovacion(3, 0), "Renovación 3 meses")
  assert.equal(etiquetaRenovacion(12, 0), "Renovación 12 meses")
})

check("paquete con meses gratis", () => {
  assert.equal(
    etiquetaRenovacion(3, 1),
    "Renovación 3 meses + 1 mes gratis"
  )
  assert.equal(
    etiquetaRenovacion(6, 2),
    "Renovación 6 meses + 2 meses gratis"
  )
})

check("abono de saldo (months = 0)", () => {
  assert.equal(etiquetaRenovacion(0, 0), "Abono de saldo")
})

check("valores no finutos o negativos degradan a abono", () => {
  assert.equal(etiquetaRenovacion(Number.NaN, 0), "Abono de saldo")
  assert.equal(etiquetaRenovacion(-1, 0), "Abono de saldo")
  assert.equal(etiquetaRenovacion(1, Number.NaN), "Renovación 1 mes")
  assert.equal(etiquetaRenovacion(1.7, 0), "Renovación 1 mes")
})

// ── Folio visible ───────────────────────────────────────────────────────────

check("el folio es el código de concepto de pago", () => {
  assert.equal(folioRenovacion("abc-123", "P36E"), "P36E")
  assert.equal(folioRenovacion("abc-123", "  YVFX  "), "YVFX")
})

check("sin concepto ligado el folio es el id corto de la orden", () => {
  assert.equal(
    folioRenovacion("9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d", null),
    "9A1B2C3D"
  )
  assert.equal(
    folioRenovacion("9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d", "   "),
    "9A1B2C3D"
  )
})

// ── Etiqueta del método de pago ─────────────────────────────────────────────

check("etiqueta del método: Transferencia, Cupón y Mercado Pago", () => {
  assert.equal(etiquetaMetodoPago("transferencia"), "Transferencia")
  assert.equal(etiquetaMetodoPago("cupon"), "Cupón")
  assert.equal(etiquetaMetodoPago("mercadopago"), "Mercado Pago")
  assert.equal(etiquetaMetodoPago("otro"), "Mercado Pago")
})

// ── Resumen del ticket ──────────────────────────────────────────────────────

check("el resumen arma folio, cliente, concepto, método, total y moneda", () => {
  const resumen = resumenRenovacion({
    id: "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
    method: "transferencia",
    user_name: "tv3baltazar",
    months: 1,
    bonus_months: 0,
    amount: 100,
    currency: "MXN",
    concept_code: "GBD8",
  })
  assert.deepEqual(resumen, {
    folio: "GBD8",
    cliente: "tv3baltazar",
    concepto: "Renovación 1 mes",
    metodoPago: "Transferencia",
    total: "100.00",
    moneda: "MXN",
  })
})

check("canje con CUPÓN: método etiquetado y folio = id corto (sin concepto)", () => {
  const resumen = resumenRenovacion({
    id: "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
    method: "cupon",
    user_name: "tv3jamartinez",
    months: 12,
    bonus_months: 2,
    amount: 1200,
    currency: "MXN",
    concept_code: null,
  })
  assert.equal(resumen.metodoPago, "Cupón")
  assert.equal(resumen.folio, "9A1B2C3D")
  assert.equal(resumen.concepto, "Renovación 12 meses + 2 meses gratis")
})

check("importe con centavos y moneda vacía cae a MXN", () => {
  const resumen = resumenRenovacion({
    id: "x",
    method: "transferencia",
    user_name: "tv3x",
    months: 12,
    bonus_months: 0,
    amount: 1234.5,
    currency: "",
    concept_code: null,
  })
  assert.equal(resumen.total, "1234.50")
  assert.equal(resumen.moneda, "MXN")
  assert.equal(resumen.folio, "X")
})

check("importe negativo se sujeta a cero", () => {
  const resumen = resumenRenovacion({
    id: "x",
    method: "transferencia",
    user_name: "tv3x",
    months: 1,
    bonus_months: 0,
    amount: -5,
    currency: "MXN",
    concept_code: "ZZZZ",
  })
  assert.equal(resumen.total, "0.00")
})

// ── Texto de respaldo (fallback sin imagen) ─────────────────────────────────

check("el texto de respaldo trae la MISMA información del ticket", () => {
  const texto = textoTicketRenovacion({
    folio: "P36E",
    cliente: "tv3danygonz",
    concepto: "Renovación 3 meses + 1 mes gratis",
    metodoPago: "Transferencia",
    total: "500.00",
    moneda: "MXN",
  })
  for (const linea of [
    "Ticket de compra",
    "Folio: P36E",
    "Cliente: tv3danygonz",
    "Concepto: Renovación 3 meses + 1 mes gratis",
    "Método de pago: Transferencia",
    "Estado: Pagado",
    "Total: $500.00 MXN",
    "¡Gracias por tu preferencia!",
  ]) {
    assert.ok(texto.includes(linea), `falta: ${linea}`)
  }
})

check("el texto de respaldo cita el método CUPÓN para un canje", () => {
  const texto = textoTicketRenovacion({
    folio: "9A1B2C3D",
    cliente: "tv3jamartinez",
    concepto: "Renovación 1 mes",
    metodoPago: "Cupón",
    total: "100.00",
    moneda: "MXN",
  })
  assert.ok(texto.includes("Método de pago: Cupón"))
  assert.ok(!texto.includes("Transferencia"))
})

console.log(`ticket-renovacion: ${passed} pruebas OK`)
