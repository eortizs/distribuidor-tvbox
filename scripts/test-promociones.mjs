/**
 * Pruebas del dominio puro de PROMOCIONES y COMBOS
 * (src/lib/promociones.ts): tipo NxM (2x1/3x2 y formas rechazadas), cupos de
 * unidades, vigencia, estado calculado en los 5 motivos, aplicación del
 * descuento con y sin tope de cupo, renglones de artículo/combo, precio de
 * lista y ahorro, y validación de promotions y combos.
 *
 * Corre con Node directo (Node 24 elimina tipos al importar .ts):
 *
 *   node scripts/test-promociones.mjs
 */
import assert from "node:assert/strict"

const {
  PROMOCION_TIPOS,
  PROMOCION_UNIDADES_MAX,
  COMBO_MAX_ITEMS,
  COMBO_NOMBRE_MAX,
  aplicarPromocion,
  ahorroDeCombo,
  descripcionTipoPromocion,
  dentroDeVigencia,
  ejemploPromocion,
  esUuidPromocion,
  estadoPromocion,
  etiquetaPromocion,
  lineaDeArticulo,
  lineaDeCombo,
  motivoPromocionEtiqueta,
  parsearTipoPromocion,
  precioListaDeCombo,
  textoCupo,
  textoVigencia,
  unidadesRestantes,
  validarComboInput,
  validarPromocionInput,
} = await import("../src/lib/promociones.ts")

const UUID_A = "11111111-1111-4111-8111-111111111111"
const UUID_B = "22222222-2222-4222-8222-222222222222"

let passed = 0

function check(nombre, run) {
  run()
  passed += 1
}

/* ------------------------------- tipo NxM -------------------------------- */

check("tipo: 2x1 y 3x2 válidos", () => {
  assert.deepEqual(parsearTipoPromocion("2x1"), { lleva: 2, paga: 1 })
  assert.deepEqual(parsearTipoPromocion("3x2"), { lleva: 3, paga: 2 })
})

check("tipo: acepta espacios, mayúsculas y signos × y *", () => {
  assert.deepEqual(parsearTipoPromocion(" 2 X 1 "), { lleva: 2, paga: 1 })
  assert.deepEqual(parsearTipoPromocion("3×2"), { lleva: 3, paga: 2 })
  assert.deepEqual(parsearTipoPromocion("2*1"), { lleva: 2, paga: 1 })
})

check("tipo: objeto { lleva, paga }", () => {
  assert.deepEqual(parsearTipoPromocion({ lleva: 4, paga: 3 }), {
    lleva: 4,
    paga: 3,
  })
})

check("tipo: rechaza 1x1, paga >= lleva, decimales y fuera de rango", () => {
  assert.equal(parsearTipoPromocion("1x1"), null)
  assert.equal(parsearTipoPromocion("2x2"), null)
  assert.equal(parsearTipoPromocion("2x3"), null)
  assert.equal(parsearTipoPromocion("2.5x1"), null)
  assert.equal(parsearTipoPromocion("11x10"), null)
  assert.equal(parsearTipoPromocion("0x0"), null)
  assert.equal(parsearTipoPromocion("dos por uno"), null)
  assert.equal(parsearTipoPromocion(null), null)
  assert.equal(parsearTipoPromocion(21), null)
  assert.equal(parsearTipoPromocion({ lleva: 2 }), null)
})

check("tipo: etiqueta y descripción", () => {
  assert.equal(etiquetaPromocion(2, 1), "2x1")
  assert.equal(descripcionTipoPromocion({ lleva: 2, paga: 1 }), "Lleva 2 y paga 1")
  assert.equal(descripcionTipoPromocion({ lleva: 4, paga: 3 }), "Lleva 4 y paga 3")
  assert.equal(PROMOCION_TIPOS.length, 2)
  assert.equal(ejemploPromocion({ lleva: 3, paga: 2 }), "Ejemplo: 3 artículos → el cliente paga 2")
})

/* --------------------------------- cupos --------------------------------- */

check("cupo: sin límite cuando unidadesMax es null", () => {
  assert.equal(unidadesRestantes({ unidadesMax: null, unidadesUsadas: 40 }), null)
})

check("cupo: restantes nunca negativo", () => {
  assert.equal(unidadesRestantes({ unidadesMax: 100, unidadesUsadas: 40 }), 60)
  assert.equal(unidadesRestantes({ unidadesMax: 100, unidadesUsadas: 100 }), 0)
  assert.equal(unidadesRestantes({ unidadesMax: 100, unidadesUsadas: 140 }), 0)
})

check("cupo: decimales de milesima", () => {
  assert.equal(unidadesRestantes({ unidadesMax: 2.5, unidadesUsadas: 1.25 }), 1.25)
})

/* ------------------------------- vigencia -------------------------------- */

check("vigencia: sin fechas siempre vigente", () => {
  assert.equal(dentroDeVigencia({ desde: null, hasta: null }, "2026-12-06"), true)
})

check("vigencia: hoy dentro y en los bordes", () => {
  const promo = { desde: "2026-12-01", hasta: "2026-12-31" }
  assert.equal(dentroDeVigencia(promo, "2026-12-06"), true)
  assert.equal(dentroDeVigencia(promo, "2026-12-01"), true)
  assert.equal(dentroDeVigencia(promo, "2026-12-31"), true)
  assert.equal(dentroDeVigencia(promo, "2026-11-30"), false)
  assert.equal(dentroDeVigencia(promo, "2027-01-01"), false)
})

check("vigencia: solo «hasta»", () => {
  assert.equal(dentroDeVigencia({ desde: null, hasta: "2026-12-31" }, "2026-12-31"), true)
  assert.equal(dentroDeVigencia({ desde: null, hasta: "2026-12-31" }, "2027-01-01"), false)
})

/* --------------------------------- estado -------------------------------- */

const promoBase = {
  activa: true,
  desde: null,
  hasta: null,
  unidadesMax: 100,
  unidadesUsadas: 10,
}

check("estado: activa con cupo", () => {
  const estado = estadoPromocion(promoBase, { hoyIso: "2026-12-06" })
  assert.deepEqual(estado, { disponible: true, motivo: "ok", unidadesRestantes: 90 })
})

check("estado: pausada gana sobre todo", () => {
  const estado = estadoPromocion(
    { ...promoBase, activa: false, unidadesUsadas: 100 },
    { hoyIso: "2026-12-06", articuloActivo: false }
  )
  assert.equal(estado.motivo, "pausada")
  assert.equal(estado.disponible, false)
})

check("estado: artículo archivado", () => {
  const estado = estadoPromocion(promoBase, {
    hoyIso: "2026-12-06",
    articuloActivo: false,
  })
  assert.equal(estado.motivo, "articulo_archivado")
})

check("estado: fuera de vigencia", () => {
  const estado = estadoPromocion(
    { ...promoBase, hasta: "2026-11-30" },
    { hoyIso: "2026-12-06" }
  )
  assert.equal(estado.motivo, "fuera_de_vigencia")
})

check("estado: cupo agotado", () => {
  const estado = estadoPromocion(
    { ...promoBase, unidadesUsadas: 100 },
    { hoyIso: "2026-12-06" }
  )
  assert.equal(estado.motivo, "cupo_agotado")
  assert.equal(estado.unidadesRestantes, 0)
})

check("estado: etiquetas visibles", () => {
  assert.equal(motivoPromocionEtiqueta("ok"), "Activa")
  assert.equal(motivoPromocionEtiqueta("cupo_agotado"), "Cupo agotado")
  assert.equal(motivoPromocionEtiqueta("fuera_de_vigencia"), "Fuera de vigencia")
})

/* ------------------------------ aplicación ------------------------------- */

check("2x1 sin tope: 2 → paga 1", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 2,
    lleva: 2,
    paga: 1,
    unidadesRestantes: null,
  })
  assert.equal(r.unidadesCubiertas, 2)
  assert.equal(r.unidadesBonificadas, 1)
  assert.equal(r.unidadesCobradas, 1)
  assert.equal(r.importeBruto, 20)
  assert.equal(r.importe, 10)
  assert.equal(r.ahorro, 10)
})

check("2x1 sin tope: 5 → paga 3 (2 grupos + 1 suelto)", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 5,
    lleva: 2,
    paga: 1,
    unidadesRestantes: null,
  })
  assert.equal(r.unidadesBonificadas, 2)
  assert.equal(r.unidadesCobradas, 3)
  assert.equal(r.importe, 30)
})

check("2x1: 1 unidad no aplica descuento", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 1,
    lleva: 2,
    paga: 1,
    unidadesRestantes: null,
  })
  assert.equal(r.unidadesBonificadas, 0)
  assert.equal(r.importe, 10)
  assert.equal(r.ahorro, 0)
})

check("3x2 sin tope: 6 → paga 4", () => {
  const r = aplicarPromocion({
    precioUnitario: 25,
    cantidad: 6,
    lleva: 3,
    paga: 2,
    unidadesRestantes: null,
  })
  assert.equal(r.unidadesBonificadas, 2)
  assert.equal(r.unidadesCobradas, 4)
  assert.equal(r.importeBruto, 150)
  assert.equal(r.importe, 100)
})

check("3x2: 7 → 2 grupos + 1 suelto = paga 5", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 7,
    lleva: 3,
    paga: 2,
    unidadesRestantes: null,
  })
  assert.equal(r.unidadesBonificadas, 2)
  assert.equal(r.unidadesCobradas, 5)
})

check("cupo: solo las primeras unidades del cupo entran (2x1, cupo 3, línea de 5)", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 5,
    lleva: 2,
    paga: 1,
    unidadesRestantes: 3,
  })
  // Entran 3 (regala 1) y las otras 2 se cobran a lista: paga 4 de 5.
  assert.equal(r.unidadesCubiertas, 3)
  assert.equal(r.unidadesBonificadas, 1)
  assert.equal(r.unidadesCobradas, 4)
  assert.equal(r.importe, 40)
  assert.equal(r.importeBruto, 50)
  assert.equal(r.ahorro, 10)
})

check("cupo: 1 unidad restante no regala nada", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 4,
    lleva: 2,
    paga: 1,
    unidadesRestantes: 1,
  })
  assert.equal(r.unidadesCubiertas, 1)
  assert.equal(r.unidadesBonificadas, 0)
  assert.equal(r.importe, 40)
})

check("cupo agotado (0) cobra a precio de lista", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 4,
    lleva: 2,
    paga: 1,
    unidadesRestantes: 0,
  })
  assert.equal(r.unidadesCubiertas, 0)
  assert.equal(r.importe, 40)
  assert.equal(r.ahorro, 0)
})

check("cantidades fraccionarias: 2.5 kg en 2x1 regala 1", () => {
  const r = aplicarPromocion({
    precioUnitario: 20,
    cantidad: 2.5,
    lleva: 2,
    paga: 1,
    unidadesRestantes: null,
  })
  assert.equal(r.unidadesBonificadas, 1)
  assert.equal(r.unidadesCobradas, 1.5)
  assert.equal(r.importeBruto, 50)
  assert.equal(r.importe, 30)
})

check("precio con centavos: redondeo sin error binario", () => {
  const r = aplicarPromocion({
    precioUnitario: 0.1,
    cantidad: 3,
    lleva: 2,
    paga: 1,
    unidadesRestantes: null,
  })
  assert.equal(r.importeBruto, 0.3)
  assert.equal(r.importe, 0.2)
})

check("cantidad inválida no rompe", () => {
  const r = aplicarPromocion({
    precioUnitario: 10,
    cantidad: 0,
    lleva: 2,
    paga: 1,
    unidadesRestantes: null,
  })
  assert.equal(r.importe, 0)
  assert.equal(r.unidadesBonificadas, 0)
})

/* ------------------------------- renglones ------------------------------- */

check("línea de artículo sin promoción", () => {
  const linea = lineaDeArticulo({
    sku: "COCA",
    nombre: "Coca cola",
    um: "pieza",
    precioUnitario: 10,
    cantidad: 3,
  })
  assert.equal(linea.importeLinea, 30)
  assert.equal(linea.promocion, null)
  assert.equal(linea.importeBruto, null)
  assert.equal(linea.unidadesBonificadas, 0)
})

check("línea de artículo con promoción", () => {
  const linea = lineaDeArticulo({
    sku: "COCA",
    nombre: "Coca cola",
    um: "pieza",
    precioUnitario: 10,
    cantidad: 4,
    promocion: { lleva: 2, paga: 1, unidadesRestantes: null },
  })
  assert.equal(linea.importeLinea, 20)
  assert.equal(linea.promocion, "2x1")
  assert.equal(linea.importeBruto, 40)
  assert.equal(linea.unidadesBonificadas, 2)
})

check("línea de combo", () => {
  const linea = lineaDeCombo({ nombre: "Combo familiar", precio: 120, cantidad: 2 })
  assert.equal(linea.sku, "COMBO")
  assert.equal(linea.um, "paquete")
  assert.equal(linea.importeLinea, 240)
  assert.equal(linea.promocion, null)
})

check("precio de lista y ahorro del combo", () => {
  const lista = precioListaDeCombo([
    { precioUnitario: 10, cantidad: 2 },
    { precioUnitario: 25.5, cantidad: 1 },
  ])
  assert.equal(lista, 45.5)
  assert.equal(ahorroDeCombo(lista, 40), 5.5)
  assert.equal(ahorroDeCombo(lista, 60), -14.5)
})

/* --------------------------- validación: promoción ------------------------ */

check("promoción válida mínima (2x1 sin cupo ni vigencia)", () => {
  const v = validarPromocionInput({ articuloId: UUID_A, tipo: "2x1" })
  assert.equal(v.ok, true)
  assert.deepEqual(v.valor, {
    articuloId: UUID_A,
    lleva: 2,
    paga: 1,
    unidadesMax: null,
    desde: null,
    hasta: null,
    activa: true,
  })
})

check("promoción con cupo y vigencia", () => {
  const v = validarPromocionInput({
    articuloId: UUID_A,
    tipo: "3x2",
    unidadesMax: "100",
    hasta: "2026-12-31",
    activa: false,
  })
  assert.equal(v.ok, true)
  assert.equal(v.valor.unidadesMax, 100)
  assert.equal(v.valor.hasta, "2026-12-31")
  assert.equal(v.valor.desde, null)
  assert.equal(v.valor.activa, false)
})

check("promoción: cupo vacío = sin límite; alias unidades_max y cupo", () => {
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", unidadesMax: "" }).valor?.unidadesMax, null)
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", unidades_max: 5 }).valor?.unidadesMax, 5)
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", cupo: 2.5 }).valor?.unidadesMax, 2.5)
})

check("promoción: tipo por lleva/paga", () => {
  const v = validarPromocionInput({ articuloId: UUID_A, lleva: 3, paga: 2 })
  assert.equal(v.ok, true)
  assert.equal(v.valor.lleva, 3)
})

check("promoción: rechaza artículo inválido, tipo inválido y cupo inválido", () => {
  assert.equal(validarPromocionInput({ articuloId: "no-uuid", tipo: "2x1" }).code, "articulo_invalido")
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "1x1" }).code, "tipo_invalido")
  assert.equal(validarPromocionInput({ articuloId: UUID_A }).code, "tipo_invalido")
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", unidadesMax: 0 }).code, "cupo_invalido")
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", unidadesMax: -3 }).code, "cupo_invalido")
  assert.equal(validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", unidadesMax: "muchos" }).code, "cupo_invalido")
  assert.equal(
    validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", unidadesMax: PROMOCION_UNIDADES_MAX + 1 }).code,
    "cupo_invalido"
  )
  assert.equal(validarPromocionInput(null).code, "invalid_request")
  assert.equal(validarPromocionInput([]).code, "invalid_request")
})

check("promoción: fechas inválidas y desordenadas", () => {
  assert.equal(
    validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", hasta: "31-12-2026" }).code,
    "fechas_invalidas"
  )
  assert.equal(
    validarPromocionInput({ articuloId: UUID_A, tipo: "2x1", hasta: "2026-02-30" }).code,
    "fechas_invalidas"
  )
  const invertidas = validarPromocionInput({
    articuloId: UUID_A,
    tipo: "2x1",
    desde: "2026-12-31",
    hasta: "2026-12-01",
  })
  assert.equal(invertidas.code, "fechas_invalidas")
  assert.equal(invertidas.campo, "hasta")
})

/* ----------------------------- validación: combo -------------------------- */

const comboBase = {
  nombre: "Combo familiar",
  items: [
    { articuloId: UUID_A, cantidad: 2 },
    { articuloId: UUID_B, cantidad: 1 },
  ],
  precio: 120,
}

check("combo válido", () => {
  const v = validarComboInput(comboBase)
  assert.equal(v.ok, true)
  assert.equal(v.valor.nombre, "Combo familiar")
  assert.equal(v.valor.items.length, 2)
  assert.equal(v.valor.precio, 120)
  assert.equal(v.valor.unidadesMax, null)
  assert.equal(v.valor.activo, true)
  assert.equal(v.valor.descripcion, null)
})

check("combo: precio con coma decimal y con miles", () => {
  assert.equal(validarComboInput({ ...comboBase, precio: "120,50" }).valor?.precio, 120.5)
  assert.equal(validarComboInput({ ...comboBase, precio: "1,250.00" }).valor?.precio, 1250)
  assert.equal(validarComboInput({ ...comboBase, precio: 99.995 }).ok, false)
  assert.equal(validarComboInput({ ...comboBase, precio: "12.345" }).ok, false)
})

check("combo: nombre y descripción", () => {
  assert.equal(validarComboInput({ ...comboBase, nombre: "  " }).code, "nombre_requerido")
  assert.equal(
    validarComboInput({ ...comboBase, nombre: "x".repeat(COMBO_NOMBRE_MAX + 1) }).code,
    "nombre_invalido"
  )
  assert.equal(validarComboInput({ ...comboBase, descripcion: "  " }).valor?.descripcion, null)
  assert.equal(validarComboInput({ ...comboBase, descripcion: "Incluye vasos" }).valor?.descripcion, "Incluye vasos")
})

check("combo: items", () => {
  assert.equal(validarComboInput({ ...comboBase, items: [] }).code, "items_requeridos")
  assert.equal(validarComboInput({ ...comboBase, items: "x" }).code, "items_requeridos")
  assert.equal(
    validarComboInput({
      ...comboBase,
      items: Array.from({ length: COMBO_MAX_ITEMS + 1 }, () => ({
        articuloId: UUID_A,
        cantidad: 1,
      })),
    }).code,
    "demasiados_items"
  )
  assert.equal(
    validarComboInput({
      ...comboBase,
      items: [
        { articuloId: UUID_A, cantidad: 1 },
        { articuloId: UUID_A, cantidad: 2 },
      ],
    }).code,
    "articulo_repetido"
  )
  assert.equal(
    validarComboInput({ ...comboBase, items: [{ articuloId: "x", cantidad: 1 }] }).code,
    "articulo_invalido"
  )
  assert.equal(
    validarComboInput({ ...comboBase, items: [{ articuloId: UUID_A, cantidad: 0 }] }).code,
    "cantidad_invalida"
  )
  assert.equal(
    validarComboInput({ ...comboBase, items: [{ articuloId: UUID_A, cantidad: "1.2345" }] }).code,
    "cantidad_invalida"
  )
  assert.equal(
    validarComboInput({ ...comboBase, items: [{ articuloId: UUID_A, cantidad: 1.5 }] }).valor?.items[0].cantidad,
    1.5
  )
})

check("combo: precio inválido", () => {
  assert.equal(validarComboInput({ ...comboBase, precio: 0 }).code, "precio_invalido")
  assert.equal(validarComboInput({ ...comboBase, precio: -5 }).code, "precio_invalido")
  assert.equal(validarComboInput({ ...comboBase, precio: "gratis" }).code, "precio_invalido")
})

check("combo: cupo y vigencia", () => {
  const v = validarComboInput({
    ...comboBase,
    unidadesMax: 50,
    desde: "2026-12-01",
    hasta: "2026-12-31",
    activo: false,
  })
  assert.equal(v.ok, true)
  assert.equal(v.valor.unidadesMax, 50)
  assert.equal(v.valor.desde, "2026-12-01")
  assert.equal(v.valor.hasta, "2026-12-31")
  assert.equal(v.valor.activo, false)
  assert.equal(validarComboInput({ ...comboBase, unidadesMax: 0 }).code, "cupo_invalido")
})

/* --------------------------------- textos -------------------------------- */

check("texto de vigencia", () => {
  assert.equal(textoVigencia({ desde: null, hasta: null }), "Sin vigencia")
  assert.equal(textoVigencia({ desde: null, hasta: "2026-12-31" }), "Hasta el 2026-12-31")
  assert.equal(textoVigencia({ desde: "2026-12-01", hasta: null }), "Desde el 2026-12-01")
  assert.equal(
    textoVigencia({ desde: "2026-12-01", hasta: "2026-12-31" }),
    "Del 2026-12-01 al 2026-12-31"
  )
})

check("texto de cupo", () => {
  assert.equal(textoCupo({ unidadesMax: null, unidadesUsadas: 3 }, null), "Sin límite de unidades")
  assert.equal(textoCupo({ unidadesMax: 100, unidadesUsadas: 40 }, 60), "40 de 100 unidades")
  assert.equal(textoCupo({ unidadesMax: 100, unidadesUsadas: 100 }, 0), "100 de 100 (agotado)")
})

check("uuid", () => {
  assert.equal(esUuidPromocion(UUID_A), true)
  assert.equal(esUuidPromocion("abc"), false)
  assert.equal(esUuidPromocion(123), false)
})

console.log(`✓ ${passed} pruebas de promociones y combos`)
