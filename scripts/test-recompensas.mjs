/**
 * Pruebas del dominio puro del módulo RECOMPENSAS (src/lib/recompensas.ts):
 * cálculo de puntos en centavos enteros (floor, 0, tope), costo sugerido
 * (2×), equivalente en compras, validación de config/recompensa/ajuste
 * (fechas, modos), estadoDisponibilidad en los 5 motivos, parser de frases
 * cerradas por WhatsApp (aceptadas y rechazos) y textos con topes.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-recompensas.mjs
 */
import assert from "node:assert/strict"

const {
  calcularPuntos,
  baseAcreditacion,
  costoSugeridoEnPuntos,
  equivalenteEnCompras,
  dineroMxn,
  validarConfigInput,
  validarRecompensaInput,
  validarAjusteInput,
  normalizarTelefonoMonedero,
  estadoDisponibilidad,
  motivoDisponibilidadEtiqueta,
  parseConsultaRecompensas,
  textoSaldoRecompensas,
  textoCatalogoRecompensas,
  textoBienvenidaLealtadV2,
  textoInvitacionLealtadV2,
  RECOMPENSAS_MXN_POR_PUNTO_DEFAULT,
  RECOMPENSAS_FACTOR_SUGERIDO,
  RECOMPENSAS_PUNTOS_MAX,
} = await import("../src/lib/recompensas.ts")

const { renderTicketHtml } = await import("../src/server/tickets/ticket-html.ts")
const {
  renderTicketEsmeraldaHtml,
  TICKET_ESMERALDA_COPY,
} = await import("../src/server/tickets/ticket-esmeralda-html.ts")

let passed = 0

function check(nombre, run) {
  run()
  passed += 1
}

/* ------------------------------ cálculo ---------------------------------- */

check("puntos: $250 con divisor 10 → 25", () => {
  assert.equal(calcularPuntos(250, 10), 25)
})

check("puntos: floor — $259 con divisor 10 → 25", () => {
  assert.equal(calcularPuntos(259, 10), 25)
})

check("puntos: centavos — $9.99 con divisor 10 → 0", () => {
  assert.equal(calcularPuntos(9.99, 10), 0)
})

check("puntos: centavos exactos — $10 con divisor 10 → 1", () => {
  assert.equal(calcularPuntos(10, 10), 1)
})

check("puntos: $0.50 con divisor 0.50 → 1 (sin error binario)", () => {
  assert.equal(calcularPuntos(0.5, 0.5), 1)
})

check("puntos: $1.10 con divisor 0.10 → 11 (sin error binario)", () => {
  assert.equal(calcularPuntos(1.1, 0.1), 11)
})

check("puntos: base 0 → 0", () => {
  assert.equal(calcularPuntos(0, 10), 0)
})

check("puntos: base negativa → 0 (nunca negativo)", () => {
  assert.equal(calcularPuntos(-50, 10), 0)
})

check("puntos: divisor 0 → 0 (sin división por cero)", () => {
  assert.equal(calcularPuntos(100, 0), 0)
})

check("puntos: entradas no finitas → 0", () => {
  assert.equal(calcularPuntos(Number.NaN, 10), 0)
  assert.equal(calcularPuntos(100, Number.POSITIVE_INFINITY), 0)
})

check("baseAcreditacion: renglones bajo el monto → renglones", () => {
  assert.equal(baseAcreditacion(80, 100), 80)
})

check("baseAcreditacion: renglones sobre el monto → tope al monto", () => {
  assert.equal(baseAcreditacion(120, 100), 100)
})

check("baseAcreditacion: sin renglones → amountMxn", () => {
  assert.equal(baseAcreditacion(0, 100), 100)
})

check("baseAcreditacion: sin renglones ni monto válido → 0", () => {
  assert.equal(baseAcreditacion(0, 0), 0)
})

check("baseAcreditacion: monto negativo → 0", () => {
  assert.equal(baseAcreditacion(50, -1), 0)
})

/* --------------------------- costo sugerido ------------------------------ */

check("sugerido: $50 con divisor 10 → 10 (2× el precio)", () => {
  assert.equal(costoSugeridoEnPuntos(50, 10), 10)
  assert.equal(RECOMPENSAS_FACTOR_SUGERIDO, 2)
})

check("sugerido: ceil — $55 con divisor 10 → 11", () => {
  assert.equal(costoSugeridoEnPuntos(55, 10), 11)
})

check("sugerido: precio mínimo $0.50 con divisor 10 → 1 (mínimo 1)", () => {
  assert.equal(costoSugeridoEnPuntos(0.5, 10), 1)
})

check("sugerido: precio inválido → 1", () => {
  assert.equal(costoSugeridoEnPuntos(0, 10), 1)
  assert.equal(costoSugeridoEnPuntos(Number.NaN, 10), 1)
})

check("sugerido: respeta el tope de puntos", () => {
  const sugerido = costoSugeridoEnPuntos(1_000_000, 0.01)
  assert.ok(sugerido <= RECOMPENSAS_PUNTOS_MAX)
})

check("equivalente: 25 puntos con divisor 10 → $250", () => {
  assert.equal(equivalenteEnCompras(25, 10), 250)
})

check("equivalente: 0 puntos → 0", () => {
  assert.equal(equivalenteEnCompras(0, 10), 0)
})

check("dineroMxn: 2 decimales", () => {
  assert.equal(dineroMxn(250), "$250.00")
  assert.equal(dineroMxn(9.99), "$9.99")
})

/* ------------------------------ validación -------------------------------- */

check("config: entrada válida", () => {
  const v = validarConfigInput({ activo: true, mxnPorPunto: 10 })
  assert.ok(v.ok)
  assert.deepEqual(v.ok ? v.valor : null, { activo: true, mxnPorPunto: 10 })
})

check("config: divisor decimal aceptado", () => {
  const v = validarConfigInput({ activo: false, mxnPorPunto: "2.5" })
  assert.ok(v.ok && v.ok && v.valor.mxnPorPunto === 2.5)
})

check("config: divisor 0 rechazado", () => {
  const v = validarConfigInput({ activo: true, mxnPorPunto: 0 })
  assert.ok(!v.ok && v.code === "divisor_invalido")
})

check("config: divisor sobre el máximo rechazado", () => {
  const v = validarConfigInput({ activo: true, mxnPorPunto: 20000 })
  assert.ok(!v.ok && v.code === "divisor_invalido")
})

check("config: divisor no numérico rechazado", () => {
  const v = validarConfigInput({ activo: true, mxnPorPunto: "diez" })
  assert.ok(!v.ok && v.code === "divisor_invalido")
})

check("recompensa: alta válida indefinida (sin fechas)", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 50,
    disponibilidad: "indefinida",
  })
  assert.ok(v.ok)
  if (v.ok) {
    assert.equal(v.valor.desde, null)
    assert.equal(v.valor.hasta, null)
    assert.equal(v.valor.activa, true)
  }
})

check("recompensa: puntos fracción rechazada", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 1.5,
    disponibilidad: "indefinida",
  })
  assert.ok(!v.ok && v.code === "puntos_invalidos")
})

check("recompensa: puntos 0 rechazado", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 0,
    disponibilidad: "indefinida",
  })
  assert.ok(!v.ok && v.code === "puntos_invalidos")
})

check("recompensa: puntos sobre el tope rechazados", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: RECOMPENSAS_PUNTOS_MAX + 1,
    disponibilidad: "indefinida",
  })
  assert.ok(!v.ok && v.code === "puntos_invalidos")
})

check("recompensa: articuloId no uuid rechazado", () => {
  const v = validarRecompensaInput({
    articuloId: "no-es-uuid",
    puntos: 10,
    disponibilidad: "indefinida",
  })
  assert.ok(!v.ok && v.code === "articulo_invalido")
})

check("recompensa: modo desconocido rechazado", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 10,
    disponibilidad: "siempre",
  })
  assert.ok(!v.ok && v.code === "disponibilidad_invalida")
})

check("recompensa: modo fecha sin fechas rechazado", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 10,
    disponibilidad: "fecha",
  })
  assert.ok(!v.ok && v.code === "fechas_invalidas")
})

check("recompensa: modo fecha con desde > hasta rechazado", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 10,
    disponibilidad: "fecha",
    desde: "2026-12-31",
    hasta: "2026-12-01",
  })
  assert.ok(!v.ok && v.code === "fechas_invalidas")
})

check("recompensa: modo fecha válida con rango", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 10,
    disponibilidad: "fecha",
    desde: "2026-12-01",
    hasta: "2026-12-31",
  })
  assert.ok(v.ok)
})

check("recompensa: fecha inválida (2026-02-30) rechazada", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 10,
    disponibilidad: "fecha",
    desde: "2026-02-30",
    hasta: "2026-03-31",
  })
  assert.ok(!v.ok && v.code === "fechas_invalidas")
})

check("recompensa: modo indefinida con fechas basura ignora fechas", () => {
  const v = validarRecompensaInput({
    articuloId: "00000000-0000-4000-8000-000000000001",
    puntos: 10,
    disponibilidad: "inventario",
    desde: "no-es-fecha",
    hasta: null,
  })
  assert.ok(v.ok && v.valor.desde === null && v.valor.hasta === null)
})

check("ajuste: entrada válida", () => {
  const v = validarAjusteInput({
    phone: "52 55 1234 5678",
    delta: -5,
    motivo: " Error de captura del mostrador ",
  })
  assert.ok(v.ok)
  if (v.ok) {
    assert.equal(v.valor.phone, "525512345678")
    assert.equal(v.valor.motivo, "Error de captura del mostrador")
  }
})

check("ajuste: delta 0 rechazado", () => {
  const v = validarAjusteInput({ phone: "525512345678", delta: 0, motivo: "x" })
  assert.ok(!v.ok && v.code === "delta_invalido")
})

check("ajuste: delta fracción rechazada", () => {
  const v = validarAjusteInput({ phone: "525512345678", delta: 1.5, motivo: "x" })
  assert.ok(!v.ok && v.code === "delta_invalido")
})

check("ajuste: motivo vacío rechazado", () => {
  const v = validarAjusteInput({ phone: "525512345678", delta: 5, motivo: "   " })
  assert.ok(!v.ok && v.code === "motivo_requerido")
})

check("ajuste: motivo larguísimo rechazado", () => {
  const v = validarAjusteInput({
    phone: "525512345678",
    delta: 5,
    motivo: "a".repeat(201),
  })
  assert.ok(!v.ok && v.code === "motivo_invalido")
})

check("ajuste: teléfono corto rechazado", () => {
  const v = validarAjusteInput({ phone: "1234567", delta: 5, motivo: "x" })
  assert.ok(!v.ok && v.code === "telefono_invalido")
})

check("teléfono monedero: acepta 8–15 dígitos, rechaza lo demás", () => {
  assert.equal(normalizarTelefonoMonedero("+52 55 1234 5678"), "525512345678")
  assert.equal(normalizarTelefonoMonedero(5215512345678), "5215512345678")
  assert.equal(normalizarTelefonoMonedero("abc"), null)
  assert.equal(normalizarTelefonoMonedero("123"), null)
  assert.equal(normalizarTelefonoMonedero(null), null)
})

/* --------------------------- disponibilidad ------------------------------- */

const REC_INDEFINIDA = {
  activa: true,
  disponibilidad: "indefinida",
  desde: null,
  hasta: null,
}

check("disponibilidad: ok en indefinida", () => {
  const estado = estadoDisponibilidad(REC_INDEFINIDA, {})
  assert.deepEqual(estado, { disponible: true, motivo: "ok", stock: null })
})

check("disponibilidad: pausada gana sobre todo", () => {
  const estado = estadoDisponibilidad(
    { ...REC_INDEFINIDA, activa: false },
    { articuloActivo: true, stock: 5 }
  )
  assert.equal(estado.motivo, "pausada")
  assert.equal(estado.disponible, false)
})

check("disponibilidad: artículo archivado", () => {
  const estado = estadoDisponibilidad(REC_INDEFINIDA, { articuloActivo: false })
  assert.equal(estado.motivo, "articulo_archivado")
})

check("disponibilidad: fuera de fecha (hoy < desde)", () => {
  const estado = estadoDisponibilidad(
    { ...REC_INDEFINIDA, disponibilidad: "fecha", desde: "2099-01-01", hasta: "2099-12-31" },
    { hoyIso: "2026-12-05" }
  )
  assert.equal(estado.motivo, "fuera_de_fecha")
})

check("disponibilidad: fuera de fecha (hoy > hasta)", () => {
  const estado = estadoDisponibilidad(
    { ...REC_INDEFINIDA, disponibilidad: "fecha", desde: "2020-01-01", hasta: "2020-12-31" },
    { hoyIso: "2026-12-05" }
  )
  assert.equal(estado.motivo, "fuera_de_fecha")
})

check("disponibilidad: en fecha hoy incluido en ambos extremos", () => {
  const dentro = estadoDisponibilidad(
    { ...REC_INDEFINIDA, disponibilidad: "fecha", desde: "2026-12-05", hasta: "2026-12-05" },
    { hoyIso: "2026-12-05" }
  )
  assert.equal(dentro.motivo, "ok")
})

check("disponibilidad: sin stock en modo inventario", () => {
  const estado = estadoDisponibilidad(
    { ...REC_INDEFINIDA, disponibilidad: "inventario" },
    { stock: 0 }
  )
  assert.equal(estado.motivo, "sin_stock")
  assert.equal(estado.stock, 0)
})

check("disponibilidad: con stock en modo inventario → ok", () => {
  const estado = estadoDisponibilidad(
    { ...REC_INDEFINIDA, disponibilidad: "inventario" },
    { stock: 3 }
  )
  assert.equal(estado.motivo, "ok")
  assert.equal(estado.stock, 3)
})

check("disponibilidad: stock ignorado fuera del modo inventario", () => {
  const estado = estadoDisponibilidad(REC_INDEFINIDA, { stock: 0 })
  assert.equal(estado.motivo, "ok")
  assert.equal(estado.stock, null)
})

check("disponibilidad: etiquetas de los 5 motivos", () => {
  assert.equal(motivoDisponibilidadEtiqueta("ok"), "Disponible")
  assert.equal(motivoDisponibilidadEtiqueta("pausada"), "Pausada")
  assert.equal(motivoDisponibilidadEtiqueta("articulo_archivado"), "Artículo archivado")
  assert.equal(motivoDisponibilidadEtiqueta("sin_stock"), "Agotada")
  assert.equal(motivoDisponibilidadEtiqueta("fuera_de_fecha"), "Fuera de vigencia")
})

/* ------------------------------ parser ----------------------------------- */

check("consulta: «puntos» → saldo", () => {
  assert.equal(parseConsultaRecompensas("puntos"), "saldo")
})

check("consulta: «PUNTOS» mayúsculas → saldo", () => {
  assert.equal(parseConsultaRecompensas("PUNTOS"), "saldo")
})

check("consulta: «mis puntos» → saldo", () => {
  assert.equal(parseConsultaRecompensas("mis puntos"), "saldo")
})

check("consulta: «saldo» → saldo", () => {
  assert.equal(parseConsultaRecompensas("saldo"), "saldo")
})

check("consulta: «recompensas» → catalogo", () => {
  assert.equal(parseConsultaRecompensas("recompensas"), "catalogo")
})

check("consulta: «mis recompensas» → catalogo", () => {
  assert.equal(parseConsultaRecompensas("mis recompensas"), "catalogo")
})

check("consulta: «catálogo» con acento → catalogo", () => {
  assert.equal(parseConsultaRecompensas("catálogo"), "catalogo")
})

check("consulta: «catalogo.» con puntuación final → catalogo", () => {
  assert.equal(parseConsultaRecompensas("catalogo."), "catalogo")
})

check("consulta: «12» → null (jamás interpreta dígitos)", () => {
  assert.equal(parseConsultaRecompensas("12"), null)
})

check("consulta: «1» → null (el dígito es del menú de pago/lealtad)", () => {
  assert.equal(parseConsultaRecompensas("1"), null)
})

check("consulta: «puntos extra» → null", () => {
  assert.equal(parseConsultaRecompensas("puntos extra"), null)
})

check("consulta: «hola» → null", () => {
  assert.equal(parseConsultaRecompensas("hola"), null)
})

check("consulta: «¿cuántos puntos tengo?» → null (frase abierta)", () => {
  assert.equal(parseConsultaRecompensas("¿cuántos puntos tengo?"), null)
})

check("consulta: vacío → null", () => {
  assert.equal(parseConsultaRecompensas(""), null)
  assert.equal(parseConsultaRecompensas("   "), null)
})

check("consulta: «puntos.» puntuación final → saldo", () => {
  assert.equal(parseConsultaRecompensas("puntos."), "saldo")
})

check("default del divisor es 10", () => {
  assert.equal(RECOMPENSAS_MXN_POR_PUNTO_DEFAULT, 10)
})

/* ------------------------------- textos ----------------------------------- */

check("texto saldo: menciona puntos y equivalente", () => {
  const texto = textoSaldoRecompensas({ puntos: 25, mxnPorPunto: 10, negocio: "Miscelánea" })
  assert.ok(texto.includes("25 puntos"))
  assert.ok(texto.includes("$250.00"))
  assert.ok(texto.includes("RECOMPENSAS"))
})

check("texto saldo: 0 puntos sin invitación a catálogo", () => {
  const texto = textoSaldoRecompensas({ puntos: 0, mxnPorPunto: 10 })
  assert.ok(!texto.includes("RECOMPENSAS"))
})

check("texto catálogo: lista renglones y marca no disponibles", () => {
  const texto = textoCatalogoRecompensas(
    [
      { nombre: "Café grande", puntos: 50, disponible: true },
      { nombre: "Refresco", puntos: 30, disponible: false },
    ],
    { negocio: "Miscelánea" }
  )
  assert.ok(texto.includes("Café grande — 50 puntos"))
  assert.ok(texto.includes("Refresco — 30 puntos (no disponible)"))
  assert.ok(texto.includes("mostrador"))
})

check("texto catálogo: vacío → mensaje amable", () => {
  const texto = textoCatalogoRecompensas([], {})
  assert.ok(texto.includes("no hay recompensas"))
})

check("texto catálogo: respeta el tope de 2500 chars", () => {
  const items = Array.from({ length: 300 }, (_, i) => ({
    nombre: `Producto número ${i} con un nombre suficientemente largo`,
    puntos: 10 + i,
    disponible: true,
  }))
  const texto = textoCatalogoRecompensas(items, {})
  assert.ok(texto.length <= 2500)
})

check("bienvenida v2 activa: explica la regla y ya no promete «pronto»", () => {
  const texto = textoBienvenidaLealtadV2({
    negocio: "Miscelánea",
    puntos: 25,
    mxnPorPunto: 10,
    programaActivo: true,
  })
  assert.ok(texto.includes("25 puntos"))
  assert.ok(texto.includes("$10.00"))
  assert.ok(texto.includes("BAJA"))
  assert.ok(!texto.includes("pronto"))
})

check("bienvenida v2 apagada: sin promesa de regla concreta", () => {
  const texto = textoBienvenidaLealtadV2({
    negocio: "Miscelánea",
    puntos: 0,
    mxnPorPunto: 10,
    programaActivo: false,
  })
  assert.ok(texto.includes("BAJA"))
  assert.ok(!texto.includes("$10.00"))
})

check("invitación v2 activa con puntos ganados", () => {
  const texto = textoInvitacionLealtadV2({
    puntosGanados: 12,
    programaActivo: true,
    mxnPorPunto: 10,
  })
  assert.ok(texto.includes("12 puntos"))
  assert.ok(texto.includes("*1*"))
  assert.ok(texto.includes("*2*"))
})

check("invitación v2 sin puntos: menú limpio", () => {
  const texto = textoInvitacionLealtadV2({
    puntosGanados: 0,
    programaActivo: false,
    mxnPorPunto: 10,
  })
  assert.ok(!texto.includes("puntos* ("))
  assert.ok(texto.includes("*1*"))
})

check("textos: nunca pasan de 2500 chars", () => {
  const textos = [
    textoSaldoRecompensas({ puntos: RECOMPENSAS_PUNTOS_MAX, mxnPorPunto: 10 }),
    textoBienvenidaLealtadV2({ negocio: "N".repeat(300), puntos: 5, mxnPorPunto: 10, programaActivo: true }),
    textoInvitacionLealtadV2({ puntosGanados: 999999, programaActivo: true, mxnPorPunto: 10 }),
  ]
  for (const texto of textos) assert.ok(texto.length <= 2500)
})

/* --------------------- plantillas de ticket con puntos -------------------- */

const FLUJO_BASE = {
  titulo: "Ticket de compra",
  subtitulo: "Gracias",
  fecha: "5 de diciembre de 2026",
  hora: "12:00",
  folio: "TEST",
  cliente: "Cliente",
  concepto: "Compra",
  metodoPago: "Transferencia",
  estado: "Pagado",
  total: "250.00",
  moneda: "MXN",
  etiquetaTotal: "Total",
  tagline: "SPEILink",
  gracias: "¡Gracias!",
  equipo: "SPEILink",
}

check("ticket flujo: fila de puntos SOLO con abono > 0", () => {
  const con = renderTicketHtml({ ...FLUJO_BASE, puntosGanados: 25 })
  assert.match(con, /Puntos ganados/)
  assert.match(con, /\+25/)

  const sin = renderTicketHtml({ ...FLUJO_BASE, puntosGanados: 0 })
  assert.doesNotMatch(sin, /Puntos ganados/)

  const nullOp = renderTicketHtml({ ...FLUJO_BASE })
  assert.doesNotMatch(nullOp, /Puntos ganados/)
})

check("ticket esmeralda: fila de puntos en el panel de totales", () => {
  const datos = {
    ...TICKET_ESMERALDA_COPY,
    fechaLarga: "5 de diciembre de 2026",
    fechaCorta: "05/12/2026",
    hora: "12:00",
    folio: "TEST",
    tiendaNombre: "Tienda",
    tiendaLema: "Lema",
    items: [],
    subtotal: 250,
    iva: null,
    total: 250,
    moneda: "MXN",
    metodoPago: "Transferencia",
    estado: "Pagado",
  }
  const con = renderTicketEsmeraldaHtml({ ...datos, puntosGanados: 12 })
  assert.match(con, /Puntos ganados/)
  assert.match(con, /\+12/)

  const sin = renderTicketEsmeraldaHtml(datos)
  assert.doesNotMatch(sin, /Puntos ganados/)
})

console.log(`\n✅ ${passed} pruebas de recompensas OK`)
