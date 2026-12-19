#!/usr/bin/env node
/**
 * Pruebas puras de la BAJA por WhatsApp (palabra CANCELAR): la frase que se
 * lee como baja, el aviso de salida (DESACTIVADO hasta nuevo aviso: ningún
 * mensaje lo lleva) y la confirmación.
 * Corre con Node directo:
 *
 *   node scripts/test-whatsapp-opt-out.mjs
 */
import assert from "node:assert/strict"

import {
  AVISO_OPT_OUT_ACTIVO,
  OPT_OUT_NOTICE,
  OPT_OUT_WORD,
  conAvisoOptOut,
  conAvisoOptOutEnPrimera,
  esSolicitudDeBaja,
  textoBajaConfirmada,
} from "../src/lib/whatsapp-opt-out.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

check("la palabra sola es una baja, sin importar mayúsculas ni espacios", () => {
  assert.equal(esSolicitudDeBaja("CANCELAR"), true)
  assert.equal(esSolicitudDeBaja("cancelar"), true)
  assert.equal(esSolicitudDeBaja("Cancelar"), true)
  assert.equal(esSolicitudDeBaja("  CANCELAR \n"), true)
  assert.equal(OPT_OUT_WORD, "CANCELAR")
})

check("puntuación, acentos y variantes evidentes también se leen como baja", () => {
  assert.equal(esSolicitudDeBaja("CANCELAR."), true)
  assert.equal(esSolicitudDeBaja("¡cancelar!"), true)
  assert.equal(esSolicitudDeBaja('"CANCELAR"'), true)
  assert.equal(esSolicitudDeBaja("cancelar   mensajes"), true)
  assert.equal(esSolicitudDeBaja("CANCELAR NOTIFICACIONES"), true)
  assert.equal(esSolicitudDeBaja("CANCELAR SUSCRIPCIÓN"), true)
})

check("un texto que no es la frase cerrada jamás da de baja", () => {
  assert.equal(esSolicitudDeBaja(""), false)
  assert.equal(esSolicitudDeBaja("cancel"), false)
  assert.equal(esSolicitudDeBaja("cancelación"), false)
  assert.equal(esSolicitudDeBaja("no quiero cancelar"), false)
  assert.equal(esSolicitudDeBaja("CANCELAR LA ORDEN ABCD"), false)
  assert.equal(esSolicitudDeBaja("quiero cancelar mi pedido"), false)
  assert.equal(esSolicitudDeBaja("CANCELAR TODO MENSAJE"), false)
  assert.equal(esSolicitudDeBaja("BAJA"), false)
  assert.equal(esSolicitudDeBaja("Solicito un link de pago por $100.00 MXN (código ABCD)"), false)
})

check("con el aviso desactivado el texto sale intacto, sin el aviso", () => {
  assert.equal(AVISO_OPT_OUT_ACTIVO, false)
  const salida = conAvisoOptOut("Hola, te envío los datos.")
  assert.equal(salida, "Hola, te envío los datos.")
  assert.ok(!salida.includes(OPT_OUT_NOTICE))
  assert.ok(!salida.includes(OPT_OUT_WORD))
})

check("el aviso es idempotente y no toca textos vacíos", () => {
  const unaVez = conAvisoOptOut("Hola")
  assert.equal(conAvisoOptOut(unaVez), unaVez)
  assert.equal(conAvisoOptOut(""), "")
  assert.equal(conAvisoOptOut("   \n "), "   \n ")
})

check("con el aviso desactivado el cuerpo queda byte a byte intacto", () => {
  assert.equal(conAvisoOptOut("https://ejemplo.mx/pago\n"), "https://ejemplo.mx/pago\n")
  assert.equal(conAvisoOptOut("  A\n  B"), "  A\n  B")
})

check("en una ráfaga ningún mensaje lleva el aviso", () => {
  const [primero, concepto, clabe] = conAvisoOptOutEnPrimera([
    "Instrucciones",
    "VENTAJUANA",
    "182233040004000123",
  ])
  assert.equal(primero, "Instrucciones")
  assert.ok(!primero.includes(OPT_OUT_NOTICE))
  assert.equal(concepto, "VENTAJUANA")
  assert.equal(clabe, "182233040004000123")
})

check("una ráfaga de un solo mensaje sale intacta; la vacía no inventa nada", () => {
  assert.deepEqual(conAvisoOptOutEnPrimera(["Solo yo"]), ["Solo yo"])
  assert.deepEqual(conAvisoOptOutEnPrimera([""]), [""])
  assert.deepEqual(conAvisoOptOutEnPrimera([]), [])
})

check("la confirmación cita al negocio, no lleva el aviso y distingue la baja repetida", () => {
  const nueva = textoBajaConfirmada({ negocio: "Esmeralda", yaEstaba: false })
  const repetida = textoBajaConfirmada({ negocio: null, yaEstaba: true })
  assert.ok(nueva.startsWith("Listo: dejaste de recibir mensajes de Esmeralda"))
  assert.ok(repetida.startsWith("Ya estabas dado de baja: no recibes mensajes nuestros"))
  for (const texto of [nueva, repetida]) {
    assert.ok(!texto.includes(OPT_OUT_NOTICE))
    assert.ok(texto.includes("solo responderemos a lo que nos pidas"))
  }
})

console.log(`${passed} pruebas OK`)
