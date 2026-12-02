/**
 * Pruebas de la lógica pura del canal del PAGADOR de un link de pago
 * (src/lib/links-pago.ts): cada link se solicita y se paga por separado.
 * Cubre el texto prellenado con el código del link (`paymentOrderRequestText`)
 * y su lectura (`parsePaymentOrderRequestAmount`, `findPaymentOrderCodeTokens`,
 * `isPaymentLinkCode`), la elección de la orden cuando varias comparten
 * la palabra del concepto de pago
 * (`desambiguarComprobantePorConcepto`: código del caption, importe leído y
 * teléfono del pagador ligado) y el DESCUBRIMIENTO completo del comprobante
 * (`descubrirOrdenDelComprobante`: palabra impresa, código del caption y la
 * nota digital ligada al teléfono, que manda sobre un link que ese número
 * nunca recibió). Corre con Node directo (Node 24 elimina tipos al importar
 * .ts):
 *
 *   node scripts/test-links-pago-pagador.mjs
 */
import assert from "node:assert/strict"

import {
  decidirComprobanteDeOtroTelefono,
  desambiguarComprobantePorConcepto,
  descubrirOrdenDelComprobante,
  findPaymentOrderCodeTokens,
  isPaymentLinkCode,
  linksCompetentesConNotas,
  MAX_PAYMENT_ORDER_CODE_TOKENS,
  normalizePaymentOrderPayerName,
  notasPendientesDelTelefono,
  parsePaymentOrderRequestAmount,
  PAYMENT_ORDER_PAYER_NAME_MAX,
  paymentOrderRequestText,
} from "../src/lib/links-pago.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

/** Orden activa mínima con la forma que usa el canal del pagador. */
function orden(code, note, amountMxn, payerPhone = null, status = "pending") {
  return { id: `id-${code}`, code, note, amountMxn, status, payerPhone }
}

/* ----------------------- texto de la solicitud --------------------------- */

check("la solicitud lleva el importe y el CÓDIGO del link", () => {
  assert.equal(
    paymentOrderRequestText(100, "LZQF"),
    "Solicito un link de pago por $100.00 MXN (código LZQF)"
  )
  assert.equal(
    paymentOrderRequestText(1500.5, "AA73"),
    "Solicito un link de pago por $1500.50 MXN (código AA73)"
  )
})

check("el monto de la solicitud se sigue leyendo del texto nuevo", () => {
  assert.equal(parsePaymentOrderRequestAmount(paymentOrderRequestText(100, "LZQF")), 100)
  assert.equal(parsePaymentOrderRequestAmount(paymentOrderRequestText(1500.5, "AA73")), 1500.5)
  assert.equal(parsePaymentOrderRequestAmount(paymentOrderRequestText(11.13, "MXN2")), 11.13)
})

check("las formas antiguas sin código siguen leyéndose", () => {
  assert.equal(parsePaymentOrderRequestAmount("Solicito un link de pago por $500.00 MXN"), 500)
  assert.equal(parsePaymentOrderRequestAmount("Solicito una orden de pago por 1,500.50"), 1500.5)
  assert.equal(parsePaymentOrderRequestAmount("Solicito una liga de pago por 500,50 MXN"), 500.5)
  assert.equal(parsePaymentOrderRequestAmount("Solicito un link de pago por 500"), 500)
})

check("un texto que no es solicitud o con monto inválido no da monto", () => {
  assert.equal(parsePaymentOrderRequestAmount("Hola, buenos días"), null)
  assert.equal(parsePaymentOrderRequestAmount("Solicito un link de pago por $0"), null)
  assert.equal(parsePaymentOrderRequestAmount(""), null)
})

/* ----------------------------- código del link --------------------------- */

check("forma del código: 4 caracteres del alfabeto sin 0/O/1/I", () => {
  for (const code of ["LZQF", "AA73", "G5KE", "GBAR", "CRBM", "2345"]) {
    assert.equal(isPaymentLinkCode(code), true, code)
  }
  for (const code of ["LZQI", "LZQO", "LZQ0", "LZQ1", "LZQ", "LZQFA", "", "LZ F"]) {
    assert.equal(isPaymentLinkCode(code), false, code)
  }
})

check("el único token con forma de código de la solicitud es SU código", () => {
  const casos = [
    [100, "LZQF"],
    [2345, "CHAT"],
    [10, "TEST"],
    [50000, "MXN2"],
    [11.13, "PAG2"],
    [1500.5, "AA73"],
  ]
  for (const [amountMxn, code] of casos) {
    const tokens = findPaymentOrderCodeTokens(paymentOrderRequestText(amountMxn, code))
    assert.deepEqual(tokens, [code], `${amountMxn} ${code}`)
  }
})

check("tokens: mayúsculas, pegados en texto y sin duplicados", () => {
  assert.deepEqual(findPaymentOrderCodeTokens("lzqf"), ["LZQF"])
  assert.deepEqual(findPaymentOrderCodeTokens("Pago de LZQF, gracias. lzqf GBAR"), [
    "LZQF",
    "GBAR",
  ])
})

check("tokens: palabras con letras ambiguas o de otra longitud no cuentan", () => {
  assert.deepEqual(findPaymentOrderCodeTokens("HOLA LINK PAGO CODIGO MXN"), [])
  assert.deepEqual(findPaymentOrderCodeTokens("1000 2345 00 100"), ["2345"])
  assert.deepEqual(findPaymentOrderCodeTokens(""), [])
})

check("tokens: tope por mensaje", () => {
  const codes = ["AAAA", "BBBB", "CCCC", "DDDD", "EEEE", "FFFF", "GGGG"]
  assert.equal(MAX_PAYMENT_ORDER_CODE_TOKENS, 5)
  assert.deepEqual(findPaymentOrderCodeTokens(codes.join(" ")), codes.slice(0, 5))
})

/* ------------------ comprobante entre varias de la misma palabra ---------- */

const PHONE = "525500000001"
const OTRO = "525500000002"

function elegir(coincidentes, extra = {}) {
  return desambiguarComprobantePorConcepto({
    coincidentes,
    importeTexto: null,
    tokens: [],
    phone: PHONE,
    ...extra,
  })
}

check("sin coincidentes no hay orden ni ambigüedad", () => {
  assert.deepEqual(elegir([]), { order: null, ambiguo: false, via: null })
})

check("una sola coincidente es la orden", () => {
  const a = orden("GBAR", "ELDA", 100)
  assert.deepEqual(elegir([a]), { order: a, ambiguo: false, via: "unica" })
})

check("misma palabra, distinto importe: el importe leído elige", () => {
  const a = orden("GBAR", "ELDA", 1100)
  const b = orden("CRBM", "ELDA", 200)
  assert.deepEqual(elegir([a, b], { importeTexto: "$200.00" }), {
    order: b,
    ambiguo: false,
    via: "importe",
  })
  assert.deepEqual(elegir([a, b], { importeTexto: "1,100.00" }), {
    order: a,
    ambiguo: false,
    via: "importe",
  })
})

check("misma palabra e importe, sin más señales: ambiguo (jamás se arriesga)", () => {
  const a = orden("GBAR", "ELDA", 100)
  const b = orden("CRBM", "ELDA", 100)
  const r = elegir([a, b], { importeTexto: "100" })
  assert.equal(r.ambiguo, true)
  assert.equal(r.order, null)
})

check("misma palabra e importe: el código del caption elige", () => {
  const a = orden("GBAR", "ELDA", 100)
  const b = orden("CRBM", "ELDA", 100)
  assert.deepEqual(elegir([a, b], { importeTexto: "100", tokens: ["CRBM"] }), {
    order: b,
    ambiguo: false,
    via: "codigo",
  })
  assert.deepEqual(elegir([a, b], { importeTexto: "100", tokens: ["GBAR", "ZZZZ"] }), {
    order: a,
    ambiguo: false,
    via: "codigo",
  })
})

check("el código explícito del caption manda sobre el importe", () => {
  const a = orden("GBAR", "ELDA", 100)
  const b = orden("CRBM", "ELDA", 200)
  assert.deepEqual(elegir([a, b], { importeTexto: "100", tokens: ["CRBM"] }), {
    order: b,
    ambiguo: false,
    via: "codigo",
  })
})

check("misma palabra e importe: el teléfono ligado a UNA sola elige", () => {
  const a = orden("GBAR", "ELDA", 100, PHONE)
  const b = orden("CRBM", "ELDA", 100)
  assert.deepEqual(elegir([a, b], { importeTexto: "100" }), {
    order: a,
    ambiguo: false,
    via: "telefono",
  })
  assert.deepEqual(elegir([a, { ...b, payerPhone: PHONE }], { importeTexto: "100", phone: "525500000003" }), {
    order: null,
    ambiguo: true,
    via: null,
  })
  const ligada = orden("CRBM", "ELDA", 100, PHONE)
  const tercera = elegir([orden("GBAR", "ELDA", 100), ligada], { importeTexto: "100" })
  assert.equal(tercera.order, ligada)
  assert.equal(tercera.via, "telefono")
})

check("el teléfono de OTRO pagador no elige", () => {
  const a = orden("GBAR", "ELDA", 100, OTRO)
  const b = orden("CRBM", "ELDA", 100)
  assert.equal(elegir([a, b], { importeTexto: "100" }).ambiguo, true)
  assert.deepEqual(elegir([a, b], { importeTexto: "100", phone: OTRO }), {
    order: a,
    ambiguo: false,
    via: "telefono",
  })
})

check("un teléfono ligado a varias coincidentes sigue siendo ambiguo", () => {
  const a = orden("GBAR", "ELDA", 100, PHONE)
  const b = orden("CRBM", "ELDA", 100, PHONE)
  assert.equal(elegir([a, b], { importeTexto: "100" }).ambiguo, true)
})

check("importe ilegible: el teléfono o el código del caption deciden", () => {
  const a = orden("GBAR", "ELDA", 100, PHONE)
  const b = orden("CRBM", "ELDA", 100)
  assert.deepEqual(elegir([a, b], { importeTexto: null }), {
    order: a,
    ambiguo: false,
    via: "telefono",
  })
  assert.deepEqual(elegir([a, b], { importeTexto: null, tokens: ["CRBM"] }), {
    order: b,
    ambiguo: false,
    via: "codigo",
  })
  assert.equal(elegir([b, orden("LZQF", "ELDA", 250)], { importeTexto: null }).ambiguo, true)
})

check("importe que no calza con ninguna: ambiguo salvo código del caption", () => {
  const a = orden("GBAR", "ELDA", 100, PHONE)
  const b = orden("CRBM", "ELDA", 100, PHONE)
  assert.equal(elegir([a, b], { importeTexto: "150" }).ambiguo, true)
  assert.deepEqual(elegir([a, b], { importeTexto: "150", tokens: ["CRBM"] }), {
    order: b,
    ambiguo: false,
    via: "codigo",
  })
})

check("una hermana en verificación ligada al teléfono responde su estado", () => {
  const a = orden("GBAR", "ELDA", 100, PHONE, "verifying")
  const b = orden("CRBM", "ELDA", 100)
  assert.deepEqual(elegir([a, b], { importeTexto: "100" }), {
    order: a,
    ambiguo: false,
    via: "telefono",
  })
})

check("tres coincidentes: solo una ligada al teléfono elige a esa", () => {
  const a = orden("GBAR", "ELDA", 100, PHONE)
  const b = orden("CRBM", "ELDA", 100)
  const c = orden("LZQF", "ELDA", 100, OTRO)
  assert.deepEqual(elegir([a, b, c], { importeTexto: "100" }), {
    order: a,
    ambiguo: false,
    via: "telefono",
  })
  assert.deepEqual(elegir([a, c, b], { importeTexto: "100", phone: OTRO }), {
    order: c,
    ambiguo: false,
    via: "telefono",
  })
  assert.equal(
    elegir([a, b, c], { importeTexto: "100", phone: "525500000003" }).ambiguo,
    true
  )
})

check("el importe de la solicitud no cuenta como código (ni en el caption)", () => {
  assert.deepEqual(findPaymentOrderCodeTokens("Solicito un link de pago por $2345.00 MXN (código CHAT)"), [
    "CHAT",
  ])
  assert.deepEqual(findPaymentOrderCodeTokens("Solicito un link de pago por 2345 GBAR"), [
    "GBAR",
  ])
  // Fuera de una solicitud los dígitos siguen siendo tokens (códigos numéricos).
  assert.deepEqual(findPaymentOrderCodeTokens("2345 GBAR"), ["2345", "GBAR"])
})

check("el nombre del pagador se recorta y colapsa espacios; vacío → null", () => {
  assert.equal(normalizePaymentOrderPayerName("  Juan   Pérez  "), "Juan Pérez")
  assert.equal(normalizePaymentOrderPayerName("Ana\nLópez\tGarcía"), "Ana López García")
  assert.equal(normalizePaymentOrderPayerName("   "), null)
  assert.equal(normalizePaymentOrderPayerName(""), null)
  assert.equal(normalizePaymentOrderPayerName(null), null)
  assert.equal(normalizePaymentOrderPayerName(undefined), null)
  assert.equal(normalizePaymentOrderPayerName(42), null)
})

check("el nombre del pagador respeta el tope sin partir pares sustitutos", () => {
  const limite = "a".repeat(PAYMENT_ORDER_PAYER_NAME_MAX)
  assert.equal(normalizePaymentOrderPayerName(`${limite}bc`), limite)
  const emojis = "😀".repeat(PAYMENT_ORDER_PAYER_NAME_MAX)
  assert.equal(normalizePaymentOrderPayerName(`${emojis}😀`), emojis)
  assert.equal(normalizePaymentOrderPayerName(`${"a".repeat(79)} bc`), "a".repeat(79))
})

check("el nombre del pagador descarta controles, bidi e invisibles", () => {
  assert.equal(normalizePaymentOrderPayerName("Juan\u0000\u001b Pérez"), "Juan Pérez")
  assert.equal(normalizePaymentOrderPayerName("Ana\u202eLópez"), "AnaLópez")
  assert.equal(normalizePaymentOrderPayerName("A\u200bb\u2066"), "Ab")
  assert.equal(normalizePaymentOrderPayerName("\ufeff"), null)
  assert.equal(normalizePaymentOrderPayerName("👩‍🍳 Cocinera"), "👩‍🍳 Cocinera")
})

/* ------------- comprobante de un teléfono con nota pendiente -------------- */

/** Cobro activo mínimo con origen, como lo entrega el canal al descubrimiento. */
function cobro(code, origin, extra = {}) {
  const { note = null, payerPhone = null, status = "pending", amountMxn = 100 } = extra
  return { id: `id-${code}`, code, note, amountMxn, status, payerPhone, origin }
}

const NOTA = "525500000010"

/**
 * Descubrimiento con la lista de links por palabra armada como lo hace el
 * canal: los links activos cuyo ancla (`note`) contiene el concepto impreso.
 */
function descubrir(pending, extra = {}) {
  const { conceptoImpreso = null, tokens = [], phone = NOTA, importeTexto = null } = extra
  const porPalabra = conceptoImpreso
    ? pending.filter(
        (order) =>
          order.origin === "link" &&
          (order.note ?? order.code).toLowerCase().includes(conceptoImpreso.toLowerCase())
      )
    : []
  return descubrirOrdenDelComprobante({
    pending,
    tokens,
    conceptoImpreso,
    importeTexto,
    phone,
    porPalabra,
  })
}

check("notas pendientes del teléfono: solo nota, pendiente y de ese número", () => {
  const propia = cobro("PXV3", "nota", { payerPhone: NOTA })
  const enVerificacion = cobro("PXV4", "nota", { payerPhone: NOTA, status: "verifying" })
  const ajena = cobro("PXV5", "nota", { payerPhone: PHONE })
  const link = cobro("GBAR", "link", { note: "ELDA", payerPhone: NOTA })
  const qr = cobro("QR01", "qr", { payerPhone: NOTA })
  assert.deepEqual(
    notasPendientesDelTelefono([ajena, enVerificacion, propia, link, qr], NOTA),
    [propia]
  )
  assert.deepEqual(notasPendientesDelTelefono([propia], PHONE), [])
  assert.deepEqual(notasPendientesDelTelefono([], NOTA), [])
})

check("links competentes: sin notas pendientes compiten todos", () => {
  const a = cobro("GBAR", "link", { note: "ELDA" })
  const b = cobro("CRBM", "link", { note: "ELDA", payerPhone: NOTA })
  assert.deepEqual(linksCompetentesConNotas([a, b], [], NOTA), [a, b])
})

check("links competentes: con nota pendiente solo los ligados a ese teléfono", () => {
  const ligado = cobro("GBAR", "link", { note: "ELDA", payerPhone: NOTA })
  const suelto = cobro("CRBM", "link", { note: "ELDA" })
  const deOtro = cobro("LZQF", "link", { note: "ELDA", payerPhone: PHONE })
  const notas = [cobro("PXV3", "nota", { payerPhone: NOTA })]
  assert.deepEqual(linksCompetentesConNotas([ligado, suelto, deOtro], notas, NOTA), [ligado])
  assert.deepEqual(linksCompetentesConNotas([suelto, deOtro], notas, NOTA), [])
  // Desde OTRO teléfono (sin notas pendientes propias) el link suelto sí compite.
  const sinNotas = notasPendientesDelTelefono([...notas, deOtro], PHONE)
  assert.deepEqual(sinNotas, [])
  assert.deepEqual(linksCompetentesConNotas([suelto], sinNotas, PHONE), [suelto])
  // El ligado a OTRO teléfono compite desde ese teléfono.
  assert.deepEqual(
    linksCompetentesConNotas([deOtro], sinNotas, PHONE),
    [deOtro]
  )
})

check("caso 4HHC/PXV3: la nota del teléfono manda sobre el link de la misma palabra", () => {
  const linkDeAyer = cobro("4HHX", "link", { note: "Ruben" })
  const nota = cobro("PXV3", "nota", { payerPhone: NOTA })
  const r = descubrir([linkDeAyer, nota], { conceptoImpreso: "ruben", importeTexto: "100.00" })
  assert.equal(r.order, nota)
  assert.equal(r.via, "nota")
  assert.equal(r.cedidos, 1)
  assert.equal(r.coincidentes, 0)
  assert.equal(r.ambiguo, false)
  assert.equal(r.pedirFolio, false)
  assert.equal(r.por, null)
})

check("sin nota en el teléfono, la palabra impresa descubre el link como siempre", () => {
  const link = cobro("4HHX", "link", { note: "Ruben" })
  const r = descubrir([link], { conceptoImpreso: "ruben" })
  assert.equal(r.order, link)
  assert.equal(r.via, "concepto")
  assert.equal(r.por, "unica")
  assert.equal(r.cedidos, 0)
  assert.equal(r.coincidentes, 1)
  // También desde un teléfono que solo tiene la nota EN VERIFICACIÓN: su
  // comprobante ya entró, ya no necesita la preferencia.
  const enVerificacion = cobro("PXV4", "nota", { payerPhone: NOTA, status: "verifying" })
  const r2 = descubrir([link, enVerificacion], { conceptoImpreso: "ruben" })
  assert.equal(r2.order, link)
  assert.equal(r2.cedidos, 0)
})

check("el link de la misma palabra ligado al teléfono gana: dos señales de acuerdo", () => {
  const ligado = cobro("GBAR", "link", { note: "ELDA", payerPhone: NOTA })
  const suelto = cobro("CRBM", "link", { note: "ELDA" })
  const nota = cobro("PXV3", "nota", { payerPhone: NOTA })
  const r = descubrir([ligado, suelto, nota], { conceptoImpreso: "elda" })
  assert.equal(r.order, ligado)
  assert.equal(r.via, "concepto")
  assert.equal(r.por, "unica")
  assert.equal(r.cedidos, 1)
  assert.equal(r.coincidentes, 1)
})

check("el código explícito del caption elige al link aunque haya nota pendiente", () => {
  const link = cobro("GBAR", "link", { note: "ELDA" })
  const nota = cobro("PXV3", "nota", { payerPhone: NOTA })
  const r = descubrir([link, nota], { conceptoImpreso: "ruben", tokens: ["GBAR"] })
  assert.equal(r.order, link)
  assert.equal(r.via, "codigo")
})

check("nota del teléfono: sin concepto legible, por folio escrito y con varias", () => {
  const nota = cobro("PXV3", "nota", { payerPhone: NOTA })
  assert.equal(descubrir([nota]).order, nota)
  assert.equal(descubrir([nota]).via, "nota")

  const otra = cobro("PXV4", "nota", { payerPhone: NOTA })
  const varias = descubrir([nota, otra], { conceptoImpreso: "ruben" })
  assert.equal(varias.order, null)
  assert.equal(varias.pedirFolio, true)
  assert.equal(varias.cedidos, 0)

  // El folio escrito es el desambiguador explícito (paso de código).
  const porFolio = descubrir([nota, otra], { tokens: ["PXV4"] })
  assert.equal(porFolio.order, otra)
  assert.equal(porFolio.via, "codigo")
  assert.equal(porFolio.pedirFolio, false)

  // La nota de OTRO teléfono no se atribuye por teléfono (solo por su código
  // explícito, y entonces el canal la manda a revisión manual: pagador distinto).
  const ajena = cobro("PXV5", "nota", { payerPhone: PHONE })
  const porCodigoAjena = descubrir([ajena], { tokens: ["PXV5"] })
  assert.equal(porCodigoAjena.order, ajena)
  assert.equal(porCodigoAjena.via, "codigo")
  assert.equal(descubrir([ajena]).order, null)
  assert.equal(descubrir([ajena]).pedirFolio, false)
})

check("la palabra ambigua entre dos links ligados cae a la nota del teléfono", () => {
  const a = cobro("GBAR", "link", { note: "ELDA", payerPhone: NOTA })
  const b = cobro("CRBM", "link", { note: "ELDA", payerPhone: NOTA })
  const nota = cobro("PXV3", "nota", { payerPhone: NOTA })
  const r = descubrir([a, b, nota], { conceptoImpreso: "elda", importeTexto: "100" })
  assert.equal(r.ambiguo, true)
  assert.equal(r.order, nota)
  assert.equal(r.via, "nota")
  assert.equal(r.cedidos, 0)
  assert.equal(r.coincidentes, 2)
})

check("sin notas, la ambigüedad de palabra sigue pidiendo el código", () => {
  const a = cobro("GBAR", "link", { note: "ELDA", payerPhone: NOTA })
  const b = cobro("CRBM", "link", { note: "ELDA", payerPhone: NOTA })
  const r = descubrir([a, b], { conceptoImpreso: "elda", importeTexto: "100" })
  assert.equal(r.ambiguo, true)
  assert.equal(r.order, null)
  assert.equal(r.pedirFolio, false)
})

check("las órdenes del QR fijo no participan en la palabra ni en el folio", () => {
  const qr = cobro("2345", "qr", { note: "Ruben", payerPhone: NOTA })
  const link = cobro("GBAR", "link", { note: "Ruben" })
  const r = descubrir([qr, link], { conceptoImpreso: "ruben" })
  assert.equal(r.order, link)
  // Sin palabra ni código, un teléfono que solo tiene QR no elige nada (lo
  // atiende el pago libre del canal).
  assert.equal(descubrir([qr]).order, null)
})

/* ---------- comprobante de otro teléfono que el ligado (caso G76C) -------- */

check("quien identifica la orden por código o palabra se vuelve el pagador (pendiente)", () => {
  assert.equal(decidirComprobanteDeOtroTelefono({ via: "codigo", status: "pending" }), "religar")
  assert.equal(decidirComprobanteDeOtroTelefono({ via: "concepto", status: "pending" }), "religar")
})

check("una orden ya en verificación conserva al pagador de su comprobante validado", () => {
  assert.equal(decidirComprobanteDeOtroTelefono({ via: "codigo", status: "verifying" }), "replay")
  assert.equal(decidirComprobanteDeOtroTelefono({ via: "concepto", status: "verifying" }), "replay")
})

check("sin señal propia del remitente se conserva la revisión manual", () => {
  assert.equal(decidirComprobanteDeOtroTelefono({ via: "nota", status: "pending" }), "manual")
  assert.equal(decidirComprobanteDeOtroTelefono({ via: null, status: "pending" }), "manual")
  assert.equal(decidirComprobanteDeOtroTelefono({ via: null, status: "verifying" }), "manual")
})

check("caso G76C: el cobrador abre su link y el pagador envía el comprobante con la palabra", () => {
  const cobrador = "525540049353"
  const pagador = "525577977359"
  const link = cobro("G76C", "link", { note: "Test", payerPhone: cobrador, amountMxn: 10 })
  const r = descubrir([link], {
    conceptoImpreso: "Test",
    importeTexto: "10.00",
    phone: pagador,
  })
  assert.equal(r.order, link)
  assert.equal(r.via, "concepto")
  assert.notEqual(link.payerPhone, pagador)
  assert.equal(decidirComprobanteDeOtroTelefono({ via: r.via, status: link.status }), "religar")
})

check("caso G76C con el código en el caption: identifica igual y religa", () => {
  const cobrador = "525540049353"
  const pagador = "525577977359"
  const link = cobro("G76C", "link", { note: "Test", payerPhone: cobrador, amountMxn: 10 })
  const r = descubrir([link], {
    conceptoImpreso: "Jose Luis",
    tokens: ["G76C"],
    phone: pagador,
  })
  assert.equal(r.order, link)
  assert.equal(r.via, "codigo")
  assert.equal(decidirComprobanteDeOtroTelefono({ via: r.via, status: link.status }), "religar")
})

check("sin palabra ni código, un teléfono distinto al ligado no descubre la orden", () => {
  const cobrador = "525540049353"
  const pagador = "525577977359"
  const link = cobro("G76C", "link", { note: "Test", payerPhone: cobrador, amountMxn: 10 })
  const r = descubrir([link], {
    conceptoImpreso: "Jose Luis",
    importeTexto: "10.00",
    phone: pagador,
  })
  // El canal no atribuye a ciegas: sin la palabra del link ni su código, el
  // comprobante de otro teléfono no se liga a ninguna orden.
  assert.equal(r.order, null)
  assert.equal(r.ambiguo, false)
})

console.log(`\n${passed} pruebas OK`)
