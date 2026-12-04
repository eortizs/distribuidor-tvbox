/**
 * Pruebas del carril de TARJETA (Mercado Pago Checkout Pro) de la nota
 * digital del módulo Pedidos (src/lib/pedidos-tarjeta.ts), más el método de
 * pago del ticket (src/server/tickets/nota.ts):
 *
 *  1. Parser del menú de método: SOLO el dígito aislado (1/2), con
 *     espacios/puntos tolerados; rechaza «12», «2 tarjetas», «$2» y texto.
 *  2. external_reference `po_<orderId>` y su inverso.
 *  3. Cuerpo de la preferencia: sin `purpose` (bloquea tarjetas),
 *     exclusiones de medios NO tarjeta, unit_price EXACTO, expiración en
 *     formato de MP con offset de CDMX, notification_url autenticada.
 *  4. HMAC del notification_url (k) y su verificación en tiempo constante.
 *  5. decideCardPayment: confirm / ignore / unexpected (el cuerpo de la
 *     notificación de MP no es fuente de verdad; el pago releído manda).
 *  6. Textos deterministas del menú y de las respuestas.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-pedidos-tarjeta.mjs
 */
import assert from "node:assert/strict"
import { register } from "node:module"

// El hook resuelve los imports internos SIN extensión y el alias `@/` de los
// módulos TS (patrón del repo). ANTES del import dinámico.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

const {
  buildCardPreferenceBody,
  cardExternalReference,
  cardNotificationKey,
  cardNotificationUrl,
  decideCardPayment,
  esOrderIdValido,
  parseCardExternalReference,
  parseMetodoPagoConCodigo,
  parseMetodoPagoElegido,
  menuMetodoPagoTexto,
  recordatorioTarjetaPendiente,
  respuestaLinkTarjetaTexto,
  textoNotaPagadaConTarjeta,
  textoTarjetaNoDisponible,
  textoVariasNotasMetodo,
  vigenciaHorasTarjeta,
  PEDIDOS_TARJETA_VIGENCIA_HORAS_DEFAULT,
  verifyCardNotificationKey,
} = await import("../src/lib/pedidos-tarjeta.ts")

let passed = 0
function check(name, run) {
  run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

const ORDER_ID = "11111111-1111-4111-8111-111111111111"
const SECRET = "secreto-de-webhook-de-prueba"
const SITE = "https://distribuidor-tvbox.people-ia.com/"

/* ------------------------- parser del menú ------------------------------- */

check("parseMetodoPagoElegido acepta el dígito aislado con espacios/puntos", () => {
  for (const text of ["1", "2", " 1 ", " 2", "1.", "2. ", ".2", "1 ,", "2,"]) {
    const metodo = parseMetodoPagoElegido(text)
    assert.ok(metodo === "1" || metodo === "2", `falló con ${JSON.stringify(text)}`)
  }
  assert.equal(parseMetodoPagoElegido(" 2 "), "2")
  assert.equal(parseMetodoPagoElegido("1."), "1")
})

check("parseMetodoPagoElegido rechaza todo lo que no es la elección", () => {
  for (const text of [
    "",
    " ",
    "12",
    "21",
    "0",
    "3",
    "$2",
    "2 tarjetas",
    "opción 2",
    "opcion 2",
    "1 2",
    "tarjeta",
    "hola",
    "2 hola",
    "22.",
    "a2",
  ]) {
    assert.equal(
      parseMetodoPagoElegido(text),
      null,
      `debía rechazar ${JSON.stringify(text)}`
    )
  }
})

check("parseMetodoPagoConCodigo acepta «ABCD 2» y «2 ABCD» (guía de varias)", () => {
  assert.equal(parseMetodoPagoConCodigo("ABCD 2"), "2")
  assert.equal(parseMetodoPagoConCodigo("abcd 2"), "2")
  assert.equal(parseMetodoPagoConCodigo("2 ABCD"), "2")
  assert.equal(parseMetodoPagoConCodigo("ABCD 1."), "1")
  assert.equal(parseMetodoPagoConCodigo(" ABC7, 2 "), "2")
  for (const text of [
    "ABCD",
    "ABCD 22",
    "ABCD 2 tarjetas",
    "ABCD12",
    "12 2",
    "AB 2",
    "$2 ABCD",
  ]) {
    assert.equal(
      parseMetodoPagoConCodigo(text),
      null,
      `debía rechazar ${JSON.stringify(text)}`
    )
  }
})

/* --------------------- external_reference y su inverso -------------------- */

check("cardExternalReference produce po_<orderId> y el inverso lo recupera", () => {
  const ref = cardExternalReference(ORDER_ID)
  assert.equal(ref, `po_${ORDER_ID}`)
  assert.ok(ref.length < 64, "la external_reference debe caber en MP (<64)")
  assert.equal(parseCardExternalReference(ref), ORDER_ID)
})

check("parseCardExternalReference normaliza mayúsculas y rechaza basura", () => {
  assert.equal(
    parseCardExternalReference(`po_${ORDER_ID.toUpperCase()}`),
    ORDER_ID
  )
  assert.equal(parseCardExternalReference("po_"), null)
  assert.equal(parseCardExternalReference("po_no-es-uuid"), null)
  assert.equal(parseCardExternalReference(ORDER_ID), null)
  assert.equal(parseCardExternalReference(null), null)
  assert.equal(parseCardExternalReference(42), null)
  assert.equal(parseCardExternalReference({ po: ORDER_ID }), null)
})

check("esOrderIdValido distingue uuid de basura", () => {
  assert.ok(esOrderIdValido(ORDER_ID))
  assert.ok(!esOrderIdValido(""))
  assert.ok(!esOrderIdValido("abc"))
  assert.ok(!esOrderIdValido(`${ORDER_ID}-extra`))
})

/* ---------------------------- HMAC de la URL ------------------------------ */

check("cardNotificationUrl firma el orderId y verifyCardNotificationKey valida", () => {
  const url = cardNotificationUrl({ siteUrl: SITE, orderId: ORDER_ID, secret: SECRET })
  assert.ok(url.startsWith("https://distribuidor-tvbox.people-ia.com/api/mercadopago/webhook?po="))
  const parsed = new URL(url)
  assert.equal(parsed.pathname, "/api/mercadopago/webhook")
  const k = parsed.searchParams.get("k")
  assert.equal(k, cardNotificationKey(ORDER_ID, SECRET))
  assert.ok(/^[0-9a-f]{64}$/.test(k), "la k debe ser hex sha256")
  assert.ok(verifyCardNotificationKey({ orderId: ORDER_ID, key: k, secret: SECRET }))
  assert.ok(
    verifyCardNotificationKey({ orderId: ORDER_ID, key: k.toUpperCase(), secret: SECRET })
  )
})

check("verifyCardNotificationKey rechaza clave/orden/secret equivocados", () => {
  const k = cardNotificationKey(ORDER_ID, SECRET)
  assert.ok(
    !verifyCardNotificationKey({ orderId: ORDER_ID, key: k, secret: "otro-secret" })
  )
  assert.ok(
    !verifyCardNotificationKey({
      orderId: "22222222-2222-4222-8222-222222222222",
      key: k,
      secret: SECRET,
    })
  )
  assert.ok(
    !verifyCardNotificationKey({
      orderId: ORDER_ID,
      key: "0".repeat(64),
      secret: SECRET,
    })
  )
  assert.ok(!verifyCardNotificationKey({ orderId: ORDER_ID, key: k, secret: null }))
  assert.ok(!verifyCardNotificationKey({ orderId: ORDER_ID, key: null, secret: SECRET }))
  assert.ok(!verifyCardNotificationKey({ orderId: ORDER_ID, key: "", secret: "" }))
  assert.ok(!verifyCardNotificationKey({ orderId: ORDER_ID, key: "zz-no-hex", secret: SECRET }))
})

/* ------------------------- cuerpo de la preferencia ------------------------ */

const NOW = new Date("2026-12-04T12:00:00.000Z")

function cuerpoBase(ttlHours = 24) {
  return buildCardPreferenceBody({
    order: { id: ORDER_ID, code: "AB7D", amountMxn: 145.5 },
    siteUrl: SITE,
    secret: SECRET,
    now: NOW,
    ttlHours,
  })
}

check("la preferencia cobra el monto EXACTO (sin engrose de comisión)", () => {
  const body = cuerpoBase()
  assert.equal(Array.isArray(body.items), true)
  assert.equal(body.items.length, 1)
  const item = body.items[0]
  assert.equal(item.id, "AB7D")
  assert.equal(item.title, "Nota digital AB7D")
  assert.equal(item.quantity, 1)
  assert.equal(item.unit_price, 145.5)
  assert.equal(item.currency_id, "MXN")
  // Sin `purpose`: wallet_purchase bloquea tarjetas.
  assert.equal("purpose" in body, false)
})

check("la preferencia excluye todo medio NO tarjeta", () => {
  const body = cuerpoBase()
  const pm = body.payment_methods
  // Los tipos van en excluded_payment_types (ticket/atm/bank_transfer son
  // payment TYPE ids de MP); account_money NO se excluye: la API responde
  // 400 «account_money cannot be excluded».
  const tipos = pm.excluded_payment_types.map((t) => t.id)
  assert.deepEqual([...tipos].sort(), ["atm", "bank_transfer", "ticket"])
  assert.equal("excluded_payment_methods" in pm, false)
})

check("la preferencia lleva reference, notificación autenticada y metadata", () => {
  const body = cuerpoBase()
  assert.equal(body.external_reference, `po_${ORDER_ID}`)
  const notification = body.notification_url
  assert.ok(notification.includes(`/api/mercadopago/webhook?po=${ORDER_ID}&k=`))
  assert.ok(
    verifyCardNotificationKey({
      orderId: ORDER_ID,
      key: new URL(notification).searchParams.get("k"),
      secret: SECRET,
    })
  )
  assert.deepEqual(body.metadata, {
    order_id: ORDER_ID,
    code: "AB7D",
    origin: "nota",
    lane: "pedidos_tarjeta",
  })
})

check("la preferencia NO expira (expires deja Pagar deshabilitado en la app MP)", () => {
  const body = cuerpoBase(6)
  assert.equal("expires" in body, false)
  assert.equal("expiration_date_from" in body, false)
  assert.equal("expiration_date_to" in body, false)
  assert.ok(!JSON.stringify(body).includes("-06:00"))
  // Los parámetros extra se aceptan y se ignoran sin romper el cuerpo.
  const basico = buildCardPreferenceBody({
    order: { id: ORDER_ID, code: "AB7D", amountMxn: 145.5 },
    siteUrl: SITE,
    secret: SECRET,
    now: NOW,
  })
  assert.equal("expires" in basico, false)
})

/* --------------------------- decideCardPayment ---------------------------- */

function pagoBase(extra = {}) {
  return {
    status: "approved",
    external_reference: `po_${ORDER_ID}`,
    transaction_amount: 145.5,
    currency_id: "MXN",
    operation_type: "regular_payment",
    ...extra,
  }
}

function ordenBase(extra = {}) {
  return { id: ORDER_ID, status: "pending", amountMxn: 145.5, ...extra }
}

check("pago válido y orden pending → confirm", () => {
  assert.equal(decideCardPayment({ payment: pagoBase(), order: ordenBase() }), "confirm")
})

check("pago no aprobado / en proceso → ignore (el pagador puede reintentar)", () => {
  assert.equal(
    decideCardPayment({ payment: pagoBase({ status: "rejected" }), order: ordenBase() }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase({ status: "in_process" }), order: ordenBase() }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase({ status: "pending" }), order: ordenBase() }),
    "ignore"
  )
})

check("importe distinto, otra moneda o reference ajena → ignore", () => {
  assert.equal(
    decideCardPayment({
      payment: pagoBase({ transaction_amount: 145.49 }),
      order: ordenBase(),
    }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({
      payment: pagoBase({ transaction_amount: 100 }),
      order: ordenBase({ amountMxn: 145.5 }),
    }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase({ currency_id: "USD" }), order: ordenBase() }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({
      payment: pagoBase({ external_reference: "po_22222222-2222-4222-8222-222222222222" }),
      order: ordenBase(),
    }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase({ external_reference: null }), order: ordenBase() }),
    "ignore"
  )
  // Importe con error binario flotante debe seguir calzando a centavos.
  assert.equal(
    decideCardPayment({
      payment: pagoBase({ transaction_amount: 145.5 + 0.0000001 }),
      order: ordenBase(),
    }),
    "confirm"
  )
})

check("pago tipo DEPÓSITO aprobado → ignore (riel de los verificadores)", () => {
  assert.equal(
    decideCardPayment({
      payment: pagoBase({
        operation_type: "money_transfer",
        status_detail: "accredited",
      }),
      order: ordenBase(),
    }),
    "ignore"
  )
  assert.equal(
    decideCardPayment({
      payment: pagoBase({
        operation_type: "account_fund",
        status_detail: "accredited",
      }),
      order: ordenBase(),
    }),
    "ignore"
  )
})

check("pago aprobado sobre orden NO pending → unexpected (reembolso manual)", () => {
  assert.equal(
    decideCardPayment({ payment: pagoBase(), order: ordenBase({ status: "paid" }) }),
    "unexpected"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase(), order: ordenBase({ status: "verifying" }) }),
    "unexpected"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase(), order: ordenBase({ status: "rejected" }) }),
    "unexpected"
  )
  assert.equal(
    decideCardPayment({ payment: pagoBase(), order: ordenBase({ status: "cancelled" }) }),
    "unexpected"
  )
})

check("pago rechazado sobre orden resuelta → ignore (no molesta)", () => {
  assert.equal(
    decideCardPayment({
      payment: pagoBase({ status: "rejected" }),
      order: ordenBase({ status: "paid" }),
    }),
    "ignore"
  )
})

/* ------------------------------- vigencia --------------------------------- */

check("vigenciaHorasTarjeta: default 24 y acotada", () => {
  assert.equal(vigenciaHorasTarjeta(undefined), PEDIDOS_TARJETA_VIGENCIA_HORAS_DEFAULT)
  assert.equal(vigenciaHorasTarjeta(""), PEDIDOS_TARJETA_VIGENCIA_HORAS_DEFAULT)
  assert.equal(vigenciaHorasTarjeta("abc"), PEDIDOS_TARJETA_VIGENCIA_HORAS_DEFAULT)
  assert.equal(vigenciaHorasTarjeta("12"), 12)
  assert.equal(vigenciaHorasTarjeta("1"), 1)
  assert.equal(vigenciaHorasTarjeta("0"), 1)
  assert.equal(vigenciaHorasTarjeta("9999"), 168)
  assert.equal(vigenciaHorasTarjeta("24.7"), 25)
})

/* --------------------------------- textos --------------------------------- */

check("el menú presenta las dos opciones con código e importe", () => {
  const menu = menuMetodoPagoTexto({ code: "AB7D", amountMxn: 145.5 })
  assert.ok(menu.includes("AB7D"))
  assert.ok(menu.includes("$145.50 MXN"))
  assert.ok(menu.includes("1") && menu.includes("2"))
  assert.ok(menu.toLowerCase().includes("transferencia"))
  assert.ok(menu.toLowerCase().includes("tarjeta"))
})

check("el texto del enlace entrega el init_point (invitado, sin vencimiento)", () => {
  const texto = respuestaLinkTarjetaTexto({
    order: { code: "AB7D", amountMxn: 145.5 },
    initPoint: "https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=123",
  })
  assert.ok(texto.includes("https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=123"))
  assert.ok(texto.includes("AB7D"))
  assert.ok(texto.includes("$145.50 MXN"))
  assert.ok(!texto.includes("sigue vigente"))
  assert.ok(!texto.toLowerCase().includes("vence"), "sin expiración en MP no se promete vencimiento")
  // El pagador sin cuenta de MP sabe que puede pagar como invitado.
  assert.ok(texto.includes("No necesitas tener cuenta de Mercado Pago"))
  assert.ok(texto.includes("cualquier banco"))
  const reenvio = respuestaLinkTarjetaTexto({
    order: { code: "AB7D", amountMxn: 145.5 },
    initPoint: "https://mpago.la/abc",
    reenvio: true,
  })
  assert.ok(reenvio.includes("sigue vigente"))
  assert.ok(reenvio.includes("https://mpago.la/abc"))
})

check("los textos honestos y el recordatorio mencionan el riel SPEI", () => {
  const noDisponible = textoTarjetaNoDisponible({ code: "AB7D", amountMxn: 145.5 })
  assert.ok(noDisponible.includes("AB7D"))
  assert.ok(noDisponible.includes("1"))
  const pagada = textoNotaPagadaConTarjeta({ code: "AB7D", amountMxn: 145.5 })
  assert.ok(pagada.toLowerCase().includes("pagada"))
  assert.ok(pagada.includes("tarjeta"))
  assert.ok(pagada.includes("AB7D"))
  const varias = textoVariasNotasMetodo()
  assert.ok(varias.includes("2"))
  assert.ok(varias.toLowerCase().includes("código"))
  const recordatorio = recordatorioTarjetaPendiente({ code: "AB7D", amountMxn: 145.5 })
  assert.ok(recordatorio.includes("AB7D"))
  assert.ok(recordatorio.includes("*2*"))
  assert.ok(recordatorio.includes("*1*"))
})

/* ------------------- método de pago del ticket (nota.ts) ------------------- */

// El módulo del ticket importa el pool (creación perezosa: sin conexión).
// Un URL dummy solo para pasar la aserción de carga; nada consulta.
process.env.DATABASE_URL ||= "postgres://dummy:@localhost:1/dummy"

const ticket = await import("../src/server/tickets/nota.ts")

function ordenTicket(extra = {}) {
  return {
    id: ORDER_ID,
    code: "AB7D",
    tenantId: ORDER_ID,
    creatorUserId: ORDER_ID,
    clientId: null,
    clientName: null,
    creatorUsername: "negocio",
    amountMxn: 145.5,
    note: null,
    origin: "nota",
    status: "paid",
    bank: { bank: "Mercado Pago", account: "002180700000000000", holder: "Negocio" },
    payerPhone: "+5215512345678",
    payerName: "Ana",
    linkOpenedAt: null,
    payerBoundAt: null,
    payerNudgedAt: null,
    ticketFileId: null,
    ticketSha256: null,
    scanStatus: null,
    scanResult: null,
    resolvedAt: "2026-12-04T12:00:00.000Z",
    rejectionReason: null,
    createdAt: "2026-12-04T11:00:00.000Z",
    mpPaymentId: null,
    mpDepositAt: null,
    verifyingSince: null,
    depositNextCheckAt: null,
    depositChecks: 0,
    depositEscalatedAt: null,
    cardPreferenceId: null,
    cardInitPoint: null,
    cardExpiresAt: null,
    cardRequestedAt: null,
    cardPaymentId: null,
    cardPaidAt: null,
    cardPaymentMethod: null,
    ...extra,
  }
}

check("el ticket dice Tarjeta cuando la orden se pagó con tarjeta", () => {
  const transferencia = ticket.datosTicketEsmeralda(ordenTicket(), [])
  assert.equal(transferencia.metodoPago, "Transferencia")
  const tarjeta = ticket.datosTicketEsmeralda(
    ordenTicket({ cardPaymentId: "192890736672", cardPaidAt: "2026-12-04T12:00:00.000Z" }),
    []
  )
  assert.equal(tarjeta.metodoPago, "Tarjeta")
})

console.log(`\npedidos-tarjeta: ${passed} pruebas OK`)
