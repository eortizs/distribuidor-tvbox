/**
 * Pruebas puras del QR de afiliación (src/lib/recompensas-afiliacion.ts).
 * Corre con Node directo:
 *
 *   node scripts/test-recompensas-afiliacion.mjs
 */
import assert from "node:assert/strict"

import { register } from "node:module"

register("./lib/ts-resolver.mjs", import.meta.url)

const { AFILIACION_VERSION, buildAfiliacionWaLink, parseSolicitudAfiliacion, textoBienvenidaAfiliacion, textoSolicitudAfiliacion, textoYaEresMiembro } = await import(
  "../src/lib/recompensas-afiliacion.ts"
)

let passed = 0
function check(name, run) {
  run()
  passed += 1
}

// --- textoSolicitudAfiliacion -----------------------------------------------
check("la solicitud prellenada lleva el nombre del negocio", () => {
  assert.equal(
    textoSolicitudAfiliacion("Miscelánea Lupita"),
    "Hola, quiero unirme al programa de recompensas de Miscelánea Lupita."
  )
})

check("nombre vacío cae a genérico sin romper", () => {
  assert.equal(
    textoSolicitudAfiliacion("   "),
    "Hola, quiero unirme al programa de recompensas de nuestro negocio."
  )
})

check("la solicitud prellenada viaja sin puntuación de oración", () => {
  // El parser la trata como continuación: con ella, el mensaje que el propio
  // sistema prellenó no se reconocería y ese QR jamás afiliaría.
  assert.equal(
    textoSolicitudAfiliacion("Abarrotes Lupita, S.A."),
    "Hola, quiero unirme al programa de recompensas de Abarrotes Lupita S A."
  )
  assert.equal(
    textoSolicitudAfiliacion("Tortas ¡La Mejor!"),
    "Hola, quiero unirme al programa de recompensas de Tortas La Mejor."
  )
  // Un nombre que SOLO tenía puntuación cae al genérico.
  assert.equal(
    textoSolicitudAfiliacion("?!.,"),
    "Hola, quiero unirme al programa de recompensas de nuestro negocio."
  )
})

check("ida y vuelta: el mensaje que el sistema prellena siempre pasa su propio parser", () => {
  for (const nombre of [
    "Miscelánea Lupita",
    "Abarrotes Lupita, S.A.",
    "Farmacia Guadalajara: Sucursal Centro",
    "Tortas ¡La Mejor!",
    "Café S.A. de C.V.",
    "¿Qué Rico?  Lonchería",
    "   ",
    "?!.,",
    "Café ☕ Lupita",
    "x".repeat(120),
    // Par suplente justo en el corte de 80: no debe quedar partido.
    `${"y".repeat(79)}😀z`,
  ]) {
    const generado = textoSolicitudAfiliacion(nombre)
    assert.ok(
      parseSolicitudAfiliacion(generado) !== null,
      `el mensaje prellenado debe reconocerse para ${JSON.stringify(nombre)}: ${generado}`
    )
    // El enlace wa.me se arma con encodeURIComponent.
    assert.doesNotThrow(() => encodeURIComponent(generado))
  }
})

// --- parseSolicitudAfiliacion (frase cerrada) -------------------------------
check("acepta la frase exacta", () => {
  const texto = "Hola, quiero unirme al programa de recompensas de Miscelánea Lupita."
  assert.equal(parseSolicitudAfiliacion(texto), texto)
})

check("tolera mayúsculas y acentos", () => {
  assert.equal(
    parseSolicitudAfiliacion("HOLA, QUIERO UNIRME AL PROGRAMA DE RECOMPENSAS DE LA CAFETERÍA."),
    "HOLA, QUIERO UNIRME AL PROGRAMA DE RECOMPENSAS DE LA CAFETERÍA."
  )
})

check("tolera espacios múltiples y puntuación final variada", () => {
  const texto = "hola,  quiero unirme al programa de recompensas de Abarrotes Don Lu"
  assert.ok(parseSolicitudAfiliacion(texto))
  assert.ok(
    parseSolicitudAfiliacion(
      "Hola, quiero unirme al programa de recompensas de Tienda La Esperanza!"
    )
  )
  assert.ok(
    parseSolicitudAfiliacion(
      "Hola, quiero unirme al programa de recompensas de Tienda La Esperanza."
    )
  )
})

check("rechaza cualquier otra cosa (fail-closed)", () => {
  assert.equal(parseSolicitudAfiliacion(""), null)
  assert.equal(parseSolicitudAfiliacion("   "), null)
  assert.equal(parseSolicitudAfiliacion("1"), null)
  assert.equal(parseSolicitudAfiliacion("PUNTOS"), null)
  assert.equal(parseSolicitudAfiliacion("BAJA"), null)
  assert.equal(parseSolicitudAfiliacion("quiero unirme al programa"), null)
  assert.equal(parseSolicitudAfiliacion("Hola, quiero unirme al programa de recompensas"), null)
  assert.equal(parseSolicitudAfiliacion("Hola, quiero información del programa de recompensas de X."), null)
  assert.equal(parseSolicitudAfiliacion("Hola, quiero unirme al programa de puntos de X."), null)
  // Nombre con puntuación de oración adentro = continuación, no un negocio.
  assert.equal(parseSolicitudAfiliacion("Hola, quiero unirme al programa de recompensas de X, y mandar un pago."), null)
  // Un nombre con palabras extra pero sin puntuación puede calzar (el
  // nombre es la única variable; el texto exacto queda en la bitácora).
  assert.ok(
    parseSolicitudAfiliacion(
      "Hola, quiero unirme al programa de recompensas de X y también mandar un pago"
    )
  )
  // Sin nombre legible: solo símbolos.
  assert.equal(parseSolicitudAfiliacion("Hola, quiero unirme al programa de recompensas de ***."), null)
  // Texto excesivo: no es la frase.
  assert.equal(parseSolicitudAfiliacion(`${"a".repeat(201)}`), null)
})

check("rechaza una continuación tras un punto (fail-closed)", () => {
  assert.equal(
    parseSolicitudAfiliacion(
      "Hola, quiero unirme al programa de recompensas de la tiendita. Gracias"
    ),
    null
  )
  // La frase sola, con o sin punto final, sigue siendo la frase.
  assert.ok(
    parseSolicitudAfiliacion(
      "Hola, quiero unirme al programa de recompensas de la tiendita."
    )
  )
  assert.ok(
    parseSolicitudAfiliacion(
      "Hola, quiero unirme al programa de recompensas de la tiendita"
    )
  )
})

// --- buildAfiliacionWaLink ---------------------------------------------------
check("el enlace wa.me lleva la solicitud prellenada", () => {
  const link = buildAfiliacionWaLink({
    number: "5215512345678",
    negocio: "Miscelánea Lupita",
  })
  assert.ok(link.startsWith("https://wa.me/5215512345678?text="))
  assert.ok(
    link.includes(
      encodeURIComponent("Hola, quiero unirme al programa de recompensas de Miscelánea Lupita.")
    )
  )
})

// --- textos de respuesta ------------------------------------------------------
check("la bienvenida es la v2 + la línea del aviso de privacidad", () => {
  const texto = textoBienvenidaAfiliacion({
    negocio: "Miscelánea Lupita",
    puntos: 12,
    mxnPorPunto: 10,
    programaActivo: true,
    privacidadUrl: "https://recompensas.club/privacidad",
  })
  const base = texto.split("\n\nConsulta nuestro")[0]
  assert.ok(base.includes("Bienvenido(a)"))
  assert.ok(base.includes("por cada $10.00 compras 1 punto"))
  assert.ok(base.includes("Tu saldo hoy: *12 puntos*"))
  assert.ok(base.includes("BAJA"))
  assert.equal(
    texto.endsWith(
      "Consulta nuestro *Aviso de Privacidad*: https://recompensas.club/privacidad"
    ),
    true
  )
})

check("bienvenida sin URL de privacidad degrada a la v2 pura", () => {
  const texto = textoBienvenidaAfiliacion({
    negocio: "Miscelánea Lupita",
    puntos: 0,
    mxnPorPunto: 10,
    programaActivo: false,
    privacidadUrl: "",
  })
  assert.ok(texto.includes("Bienvenido(a)"))
  assert.ok(!texto.includes("Aviso de Privacidad"))
  // Programa apagado: sin promesas de regla concreta.
  assert.ok(!texto.includes("por cada"))
})

check("la respuesta idempotente reusa el texto real de saldo", () => {
  const texto = textoYaEresMiembro({
    negocio: "Miscelánea Lupita",
    puntos: 12,
    mxnPorPunto: 10,
  })
  assert.ok(texto.startsWith("Ya estás dentro del *Plan de Lealtad* de Miscelánea Lupita. 🎉"))
  assert.ok(texto.includes("Tienes *12 puntos* en Miscelánea Lupita"))
  assert.ok(texto.includes("Escribe *RECOMPENSAS*"))
})

check("la versión del alta es v2-qr", () => {
  assert.equal(AFILIACION_VERSION, "v2-qr")
})

console.log(`\n${passed} pruebas de afiliación por QR pasaron.`)
