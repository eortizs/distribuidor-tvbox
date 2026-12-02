/**
 * Pruebas del CONCEPTO DE PAGO LIBRE en transferencias (2026-11-29,
 * metodología de Pedidos/links):
 *
 * 1. `evaluarCondiciones` en modo "completo" (renovaciones) con
 *    `conceptCode: ""`: la condición de código DESAPARECE — un comprobante
 *    sin concepto o con otro concepto ya no rechaza (solo cuentan fecha del
 *    mes, importe y beneficiario). El modo con código se conserva (replay
 *    del criterio histórico).
 * 2. `elegirConceptoSinCodigo`: atribución sin código impreso — concepto
 *    único gana; con varios, el importe leído desambigua contra el precio de
 *    licencia (exacto a centavos); ambigüedad → fail-closed.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-verificar-concepto-libre.mjs
 */
import assert from "node:assert/strict"

import {
  elegirConceptoSinCodigo,
  evaluarCondiciones,
  sinSignoDeCargo,
} from "../src/server/transferencias/verificar.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

const AHORA = new Date("2026-11-15T12:00:00")
const datosValidos = (extras = {}) => ({
  fecha: "2026-11-14",
  hora: "10:30",
  concepto: "Pago de renta noviembre",
  importe: "100.00",
  moneda: "MXN",
  beneficiario: "Enrique Ortiz",
  emisor: "Cliente",
  ...extras,
})

// ── Concepto libre en la validación (renovaciones, modo "completo") ────────

check("sin concepto evaluado: el comprobante NO trae concepto y pasa", () => {
  const checks = evaluarCondiciones({
    datos: datosValidos({ concepto: null }),
    conceptCode: "",
    amountMxn: 100,
    holderName: "Enrique Ortiz",
    now: AHORA,
  })
  assert.ok(checks.every((check) => check.passed), JSON.stringify(checks))
  assert.ok(!checks.some((check) => check.key === "codigo"))
})

check("sin concepto evaluado: concepto AJENO ya no rechaza", () => {
  const checks = evaluarCondiciones({
    datos: datosValidos({ concepto: "Jose Luis" }),
    conceptCode: "",
    amountMxn: 100,
    holderName: "Enrique Ortiz",
    now: AHORA,
  })
  assert.ok(checks.every((check) => check.passed), JSON.stringify(checks))
})

check("las condiciones restantes siguen evaluándose (fecha/importe/beneficiario)", () => {
  const llaves = evaluarCondiciones({
    datos: datosValidos(),
    conceptCode: "",
    amountMxn: 100,
    holderName: "Enrique Ortiz",
    now: AHORA,
  }).map((check) => check.key)
  assert.deepEqual(llaves.sort(), ["beneficiario", "fecha", "importe"])
})

check("importe faltante sigue rechazando en renovaciones", () => {
  const checks = evaluarCondiciones({
    datos: datosValidos({ importe: "50.00" }),
    conceptCode: "",
    amountMxn: 100,
    holderName: "Enrique Ortiz",
    now: AHORA,
  })
  const importe = checks.find((check) => check.key === "importe")
  assert.equal(importe.passed, false)
})

check("fecha fuera del mes sigue rechazando en renovaciones", () => {
  const checks = evaluarCondiciones({
    datos: datosValidos({ fecha: "2026-10-20" }),
    conceptCode: "",
    amountMxn: 100,
    holderName: "Enrique Ortiz",
    now: AHORA,
  })
  const fecha = checks.find((check) => check.key === "fecha")
  assert.equal(fecha.passed, false)
})

check("modo con código (histórico): el concepto sigue evaluándose", () => {
  const checks = evaluarCondiciones({
    datos: datosValidos({ concepto: "pago PVNE" }),
    conceptCode: "PVNE",
    amountMxn: 100,
    now: AHORA,
    modo: "pago_libre",
  })
  const codigo = checks.find((check) => check.key === "codigo")
  assert.ok(codigo, "la condición de código debe existir con conceptCode")
  assert.equal(codigo.passed, true)
})

// ── Atribución sin código ──────────────────────────────────────────────────

check("concepto ÚNICO se atribuye sin importar el importe leído", () => {
  const conceptos = [{ code: "AAAA" }]
  const resultado = elegirConceptoSinCodigo({
    conceptos,
    precioDe: () => 100,
    importeTexto: "999.99",
  })
  assert.equal(resultado.concept, conceptos[0])
  assert.equal(resultado.ambigua, false)
})

check("varios conceptos: el importe leído desambigua (único que coincide)", () => {
  const a = { code: "AAAA" }
  const b = { code: "BBBB" }
  const c = { code: "CCCC" }
  const resultado = elegirConceptoSinCodigo({
    conceptos: [a, b, c],
    precioDe: (concept) =>
      concept.code === "AAAA" ? 100 : concept.code === "BBBB" ? 150 : 500,
    importeTexto: "$150.00",
  })
  assert.equal(resultado.concept, b)
  assert.equal(resultado.ambigua, false)
})

check("varios conceptos con el MISMO precio → ambiguo (fail-closed)", () => {
  const a = { code: "AAAA" }
  const b = { code: "BBBB" }
  const resultado = elegirConceptoSinCodigo({
    conceptos: [a, b],
    precioDe: () => 100,
    importeTexto: "100.00",
  })
  assert.equal(resultado.concept, null)
  assert.equal(resultado.ambigua, true)
})

check("importe ilegible con varios conceptos → ambiguo", () => {
  const resultado = elegirConceptoSinCodigo({
    conceptos: [{ code: "AAAA" }, { code: "BBBB" }],
    precioDe: () => 100,
    importeTexto: null,
  })
  assert.equal(resultado.concept, null)
  assert.equal(resultado.ambigua, true)
})

check("importe que no coincide con ningún precio → ambiguo", () => {
  const resultado = elegirConceptoSinCodigo({
    conceptos: [{ code: "AAAA" }, { code: "BBBB" }],
    precioDe: () => 100,
    importeTexto: "77.77",
  })
  assert.equal(resultado.concept, null)
  assert.equal(resultado.ambigua, true)
})

check("precio desconocido (null) no coincide pero un único concepto gana", () => {
  const conceptos = [{ code: "AAAA" }, { code: "BBBB" }]
  const resultado = elegirConceptoSinCodigo({
    conceptos,
    precioDe: (concept) => (concept.code === "AAAA" ? null : 150),
    importeTexto: "150.00",
  })
  assert.equal(resultado.concept, conceptos[1])
  assert.equal(resultado.ambigua, false)
})

check("sin conceptos activos → nada atribuido, sin ambigüedad", () => {
  const resultado = elegirConceptoSinCodigo({
    conceptos: [],
    precioDe: () => 100,
    importeTexto: "100.00",
  })
  assert.equal(resultado.concept, null)
  assert.equal(resultado.ambigua, false)
})

check("tolerancia a centavos del importe leído", () => {
  const conceptos = [{ code: "AAAA" }, { code: "BBBB" }]
  const resultado = elegirConceptoSinCodigo({
    conceptos,
    precioDe: (concept) => (concept.code === "AAAA" ? 100 : 200),
    importeTexto: "99.99",
  })
  assert.equal(resultado.concept, conceptos[0])
})

// ── Importe impreso con el SIGNO del cargo (caso 2BUP: BBVA «$ -5.00») ─────

check("sinSignoDeCargo quita el menos del cargo saliente y nada más", () => {
  assert.equal(sinSignoDeCargo("-5.00"), "5.00")
  assert.equal(sinSignoDeCargo("-$5.00"), "5.00")
  assert.equal(sinSignoDeCargo("$ -5.00"), "5.00")
  assert.equal(sinSignoDeCargo("−5.00"), "5.00", "menos Unicode U+2212")
  assert.equal(sinSignoDeCargo("–5.00"), "5.00", "guion U+2013")
  assert.equal(sinSignoDeCargo("－5.00"), "5.00", "menos de ancho completo")
  assert.equal(sinSignoDeCargo("5.00-"), "5.00")
  assert.equal(sinSignoDeCargo("5.00"), "5.00")
  assert.equal(sinSignoDeCargo("$5.00"), "$5.00")
  assert.equal(sinSignoDeCargo("Prueba"), "Prueba")
  assert.equal(sinSignoDeCargo(""), "")
  assert.equal(sinSignoDeCargo("-"), "-")
  assert.equal(sinSignoDeCargo(null), null)
})

const DATOS_2BUP = {
  fecha: "2026-12-02",
  hora: "08:20",
  concepto: "Prueba",
  importe: "-5.00",
  moneda: null,
  beneficiario: "Enrique",
  emisor: "ENRIQUE ORTIZ SEGURA",
}

check("caso 2BUP: el cargo con signo pasa la validación de importe exacto", () => {
  const checks = evaluarCondiciones({
    datos: DATOS_2BUP,
    conceptCode: "",
    amountMxn: 5,
    modo: "pago_libre",
  })
  const importe = checks.find((check) => check.key === "importe")
  assert.equal(importe.passed, true, JSON.stringify(importe))
  assert.ok(checks.every((check) => check.passed))
})

check("2BUP con menos Unicode y con el símbolo del banco también pasa", () => {
  for (const leido of ["−5.00", "-$5.00", "$ -5.00", "5.00-"]) {
    const checks = evaluarCondiciones({
      datos: { ...DATOS_2BUP, importe: leido },
      conceptCode: "",
      amountMxn: 5,
      modo: "pago_libre",
    })
    const importe = checks.find((check) => check.key === "importe")
    assert.equal(importe.passed, true, `${leido}: ${JSON.stringify(importe)}`)
  }
})

check("el signo no relaja la exactitud: fuera de la tolerancia del banco sigue rechazando", () => {
  // ±0.01 es la tolerancia documentada (redondeo del banco: 99.99 vs 100).
  assert.equal(
    evaluarCondiciones({
      datos: { ...DATOS_2BUP, importe: "-4.99" },
      conceptCode: "",
      amountMxn: 5,
      modo: "pago_libre",
    }).find((check) => check.key === "importe").passed,
    true
  )
  for (const leido of ["-4.98", "-5.02", "-500,00", "-5.0A", "50.00"]) {
    const checks = evaluarCondiciones({
      datos: { ...DATOS_2BUP, importe: leido },
      conceptCode: "",
      amountMxn: 5,
      modo: "pago_libre",
    })
    assert.equal(
      checks.find((check) => check.key === "importe").passed,
      false,
      leido
    )
  }
})

check("en renovaciones (importe ≥) el cargo con signo cuenta por su magnitud", () => {
  const checks = evaluarCondiciones({
    datos: datosValidos({ importe: "-100.00" }),
    conceptCode: "",
    amountMxn: 100,
    holderName: "Enrique Ortiz",
    now: AHORA,
  })
  assert.ok(checks.every((check) => check.passed), JSON.stringify(checks))
})

check("elegirConceptoSinCodigo desambigua con el importe impreso con signo", () => {
  const conceptos = [{ code: "AAAA" }, { code: "BBBB" }]
  const resultado = elegirConceptoSinCodigo({
    conceptos,
    precioDe: (concept) => (concept.code === "AAAA" ? 100 : 5),
    importeTexto: "-5.00",
  })
  assert.equal(resultado.concept, conceptos[1])
  assert.equal(resultado.ambigua, false)
})

console.log(`verificar-concepto-libre: ${passed} pruebas OK`)
