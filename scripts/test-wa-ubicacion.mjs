#!/usr/bin/env node
/**
 * Pruebas del REGISTRO DE UBICACIÓN ENVIADA POR WHATSAPP:
 *  - dominio puro (`src/lib/wa-ubicacion.ts`): parsing de coordenadas y
 *    metadatos, enVivo, truncado sin partir pares sustitutos, enlace de mapa,
 *    textos de turno/confirmación y fecha determinista de CDMX;
 *  - extracción Baileys (`extractLocationInfo` en
 *    `src/server/whatsapp/message-utils.ts`): mensaje directo, envuelto en
 *    efímero, view-once y en tiempo real.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-wa-ubicacion.mjs
 */
import assert from "node:assert/strict"
import { register } from "node:module"

import {
  TEXTO_UBICACION_ERROR_REGISTRO,
  TEXTO_UBICACION_ILEGIBLE,
  UBICACIONES_MAX_POR_TENANT,
  UBICACION_CIERRE_VENTANA_MS,
  UBICACION_COMENTARIO_MAX,
  UBICACION_DIRECCION_MAX,
  UBICACION_NOMBRE_MAX,
  UBICACION_RETENCION_DIAS,
  enlaceMapa,
  formatearFechaCdmx,
  normalizarTextoUbicacion,
  parseUbicacion,
  textoConfirmacionUbicacion,
  textoTurnoUbicacion,
} from "../src/lib/wa-ubicacion.ts"

// El hook resuelve imports internos SIN extensión y el alias `@/` de los
// módulos TS (patrón de scripts/test-ticket-imagen.mjs). Antes del import.
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)
const { extractLocationInfo } = await import(
  "../src/server/whatsapp/message-utils.ts"
)

let passed = 0
function check(name, run) {
  run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

const PAR_SOLITARIO =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/* ------------------------------ dominio puro ------------------------------ */

check("parseUbicacion: ubicación fija válida normaliza textos y números", () => {
  const u = parseUbicacion({
    mensaje: "locationMessage",
    degreesLatitude: 19.432608,
    degreesLongitude: -99.133209,
    name: "  Casa   de   Juan  ",
    address: "Av. Juárez 12\nCentro",
    comment: "  encargo  ",
    accuracyInMeters: 12.9,
    speedInMps: 1.5,
  })
  assert.deepEqual(u, {
    tipo: "locationMessage",
    enVivo: false,
    lat: 19.432608,
    lng: -99.133209,
    nombre: "Casa de Juan",
    direccion: "Av. Juárez 12 Centro",
    comentario: "encargo",
    precisionM: 12,
    velocidadMps: 1.5,
  })
})

check("parseUbicacion: liveLocationMessage es en vivo y lee caption", () => {
  const u = parseUbicacion({
    mensaje: "liveLocationMessage",
    degreesLatitude: 19.5,
    degreesLongitude: -99.2,
    caption: "  en   camino ",
  })
  assert.equal(u.tipo, "liveLocationMessage")
  assert.equal(u.enVivo, true)
  assert.equal(u.comentario, "en camino")
  assert.equal(u.nombre, null)
})

check("parseUbicacion: locationMessage con isLive=true es en vivo", () => {
  const u = parseUbicacion({
    mensaje: "locationMessage",
    degreesLatitude: -33.4489,
    degreesLongitude: -70.6693,
    isLive: true,
  })
  assert.equal(u.tipo, "locationMessage")
  assert.equal(u.enVivo, true)
  // isLive no booleano no vuelve viva la ubicación.
  const noVivo = parseUbicacion({
    mensaje: "locationMessage",
    degreesLatitude: 10,
    degreesLongitude: 10,
    isLive: "true",
  })
  assert.equal(noVivo.enVivo, false)
})

check("parseUbicacion: rechaza coordenadas inválidas y tipos no numéricos", () => {
  const malos = [
    null,
    undefined,
    42,
    "ubicacion",
    [],
    {},
    { degreesLatitude: "19.4", degreesLongitude: -99.1 },
    { degreesLatitude: 19.4, degreesLongitude: null },
    { degreesLatitude: Number.NaN, degreesLongitude: -99.1 },
    { degreesLatitude: 19.4, degreesLongitude: Number.POSITIVE_INFINITY },
    { degreesLatitude: 90.0001, degreesLongitude: -99.1 },
    { degreesLatitude: -90.0001, degreesLongitude: -99.1 },
    { degreesLatitude: 19.4, degreesLongitude: 180.0001 },
    { degreesLatitude: 19.4, degreesLongitude: -180.0001 },
    { degreesLatitude: 0, degreesLongitude: 0 },
  ]
  for (const bruto of malos) {
    assert.equal(parseUbicacion(bruto), null, JSON.stringify(bruto))
  }
  // Límites exactos y coordenadas cerca del origen sí son válidos.
  assert.ok(parseUbicacion({ degreesLatitude: 90, degreesLongitude: 180 }))
  assert.ok(parseUbicacion({ degreesLatitude: -90, degreesLongitude: -180 }))
  assert.ok(parseUbicacion({ degreesLatitude: 0.000001, degreesLongitude: 0 }))
})

check("parseUbicacion: precisión y velocidad opcionales (negativos → null)", () => {
  const base = { degreesLatitude: 19.4, degreesLongitude: -99.1 }
  const conCero = parseUbicacion({ ...base, accuracyInMeters: 0, speedInMps: 0 })
  assert.equal(conCero.precisionM, 0)
  assert.equal(conCero.velocidadMps, 0)
  const negativos = parseUbicacion({
    ...base,
    accuracyInMeters: -5,
    speedInMps: -1,
  })
  assert.equal(negativos.precisionM, null)
  assert.equal(negativos.velocidadMps, null)
  const tipos = parseUbicacion({
    ...base,
    accuracyInMeters: "10",
    speedInMps: Number.NaN,
  })
  assert.equal(tipos.precisionM, null)
  assert.equal(tipos.velocidadMps, null)
})

check("truncado por puntos de código: no parte pares sustitutos", () => {
  const conEmojiAlBorde =
    "a".repeat(UBICACION_NOMBRE_MAX - 1) + "😀" + "x"
  const nombre = normalizarTextoUbicacion(conEmojiAlBorde, UBICACION_NOMBRE_MAX)
  assert.equal(Array.from(nombre).length, UBICACION_NOMBRE_MAX)
  assert.ok(nombre.endsWith("😀"))
  assert.equal(nombre.includes("x"), false)
  assert.equal(PAR_SOLITARIO.test(nombre), false)

  const justo = normalizarTextoUbicacion(
    "a".repeat(UBICACION_NOMBRE_MAX) + "😀",
    UBICACION_NOMBRE_MAX
  )
  assert.equal(justo, "a".repeat(UBICACION_NOMBRE_MAX))
  assert.equal(PAR_SOLITARIO.test(justo), false)

  // Limpieza de controles e invisibles + espacios colapsados.
  assert.equal(
    normalizarTextoUbicacion("  a\u0000\u200b   b\t c  ", 50),
    "a b c"
  )
  assert.equal(normalizarTextoUbicacion("   ", 50), null)
  assert.equal(normalizarTextoUbicacion(null, 50), null)

  const u = parseUbicacion({
    degreesLatitude: 19.4,
    degreesLongitude: -99.1,
    name: "n".repeat(UBICACION_NOMBRE_MAX + 40),
    address: "d".repeat(UBICACION_DIRECCION_MAX + 40),
    comment: "c".repeat(UBICACION_COMENTARIO_MAX + 40),
  })
  assert.equal(Array.from(u.nombre).length, UBICACION_NOMBRE_MAX)
  assert.equal(Array.from(u.direccion).length, UBICACION_DIRECCION_MAX)
  assert.equal(Array.from(u.comentario).length, UBICACION_COMENTARIO_MAX)
})

check("enlaceMapa: Google Maps con 6 decimales y punto decimal", () => {
  assert.equal(
    enlaceMapa(19.4326084, -99.1332086),
    "https://www.google.com/maps?q=19.432608,-99.133209"
  )
  assert.equal(
    enlaceMapa(0.5, 0.25),
    "https://www.google.com/maps?q=0.500000,0.250000"
  )
})

check("textoTurnoUbicacion: prefijo, coordenadas, etiqueta y enlace", () => {
  const u = parseUbicacion({
    degreesLatitude: 19.432608,
    degreesLongitude: -99.133209,
    name: "Casa",
    address: "Av. Juárez 12",
  })
  const fecha = "2026-12-15T21:04:00.000Z"
  const texto = textoTurnoUbicacion(u, fecha)
  assert.ok(texto.startsWith("[Ubicación enviada por el usuario]"))
  assert.ok(texto.includes("19.432608, -99.133209"))
  assert.ok(texto.includes("«Casa, Av. Juárez 12»"))
  assert.ok(texto.includes("https://www.google.com/maps?q=19.432608,-99.133209"))
  assert.ok(texto.includes("15 dic 2026"))

  const viva = parseUbicacion({
    mensaje: "liveLocationMessage",
    degreesLatitude: 19.432608,
    degreesLongitude: -99.133209,
  })
  assert.ok(textoTurnoUbicacion(viva, fecha).includes("en tiempo real"))
})

check("textoConfirmacionUbicacion: fija y en vivo (primera vez vs actualización)", () => {
  const fija = parseUbicacion({
    degreesLatitude: 19.432608,
    degreesLongitude: -99.133209,
  })
  const fecha = "2026-12-15T21:04:00.000Z"
  const confirmacionFija = textoConfirmacionUbicacion(fija, fecha)
  assert.ok(confirmacionFija.includes("Recibí tu ubicación"))
  assert.ok(confirmacionFija.includes("Quedó registrada"))
  assert.ok(
    confirmacionFija.includes(
      "https://www.google.com/maps?q=19.432608,-99.133209"
    )
  )

  const viva = parseUbicacion({
    mensaje: "liveLocationMessage",
    degreesLatitude: 19.5,
    degreesLongitude: -99.2,
  })
  const primera = textoConfirmacionUbicacion(viva, fecha, {
    primeraVezEnVivo: true,
  })
  assert.ok(primera.includes("en tiempo real"))
  assert.ok(primera.includes("no te avisaré"))
  // Aviso de privacidad: sin el reloj, genérico (sin mencionar ENTRADA/SALIDA).
  assert.ok(primera.includes("ningún otro monitoreo"))
  assert.ok(primera.includes("puedes detener el uso compartido cuando quieras"))
  assert.ok(!primera.includes("ENTRADA o SALIDA"))
  const actualizacion = textoConfirmacionUbicacion(viva, fecha, {
    primeraVezEnVivo: false,
  })
  assert.ok(actualizacion.includes("Actualicé tu ubicación"))
  // Actualización y estática: cortas, sin el aviso de privacidad.
  assert.ok(!actualizacion.includes("monitoreo"))
  assert.ok(!confirmacionFija.includes("monitoreo"))

  const primeraReloj = textoConfirmacionUbicacion(viva, fecha, {
    primeraVezEnVivo: true,
    usaReloj: true,
  })
  assert.ok(primeraReloj.includes("ENTRADA o SALIDA"))
  assert.ok(primeraReloj.includes("no hacemos ningún otro monitoreo"))
  assert.ok(
    primeraReloj.includes("puedes detener el uso compartido cuando termines")
  )
})

check("textos de error: claros, distintos y no vacíos", () => {
  assert.ok(TEXTO_UBICACION_ILEGIBLE.length > 30)
  assert.ok(TEXTO_UBICACION_ERROR_REGISTRO.length > 30)
  assert.notEqual(TEXTO_UBICACION_ILEGIBLE, TEXTO_UBICACION_ERROR_REGISTRO)
  assert.ok(TEXTO_UBICACION_ILEGIBLE.includes("No pude leer"))
  assert.ok(TEXTO_UBICACION_ERROR_REGISTRO.includes("No pude registrar"))
})

check("formatearFechaCdmx: determinista en America/Mexico_City", () => {
  const iso = "2026-12-15T21:04:00.000Z"
  assert.equal(formatearFechaCdmx(iso), "15 dic 2026, 03:04 p.m.")
  assert.equal(formatearFechaCdmx(iso), formatearFechaCdmx(iso))
  assert.equal(formatearFechaCdmx("no-es-fecha"), "—")
})

check("constantes de dominio con topes y retención esperados", () => {
  assert.equal(UBICACION_RETENCION_DIAS, 90)
  assert.equal(UBICACIONES_MAX_POR_TENANT, 5_000)
  assert.equal(UBICACION_CIERRE_VENTANA_MS, 120_000)
  assert.equal(UBICACION_NOMBRE_MAX, 120)
  assert.equal(UBICACION_DIRECCION_MAX, 240)
  assert.equal(UBICACION_COMENTARIO_MAX, 240)
})

/* --------------------------- extracción Baileys --------------------------- */

check("extractLocationInfo: mensaje directo (sin tocar jpegThumbnail)", () => {
  const miniatura = Buffer.from([1, 2, 3, 4])
  const info = extractLocationInfo({
    locationMessage: {
      degreesLatitude: 19.43,
      degreesLongitude: -99.13,
      name: "Casa",
      jpegThumbnail: miniatura,
    },
  })
  assert.equal(info?.tipo, "locationMessage")
  assert.equal(info?.campos.degreesLatitude, 19.43)
  assert.equal(info?.campos.degreesLongitude, -99.13)
  assert.equal(info?.campos.name, "Casa")
  assert.equal(info?.campos.jpegThumbnail, miniatura)
})

check("extractLocationInfo: envuelto en efímero y view-once", () => {
  const efimero = extractLocationInfo({
    ephemeralMessage: {
      message: {
        locationMessage: { degreesLatitude: 19.1, degreesLongitude: -99.1 },
      },
    },
  })
  assert.equal(efimero?.tipo, "locationMessage")
  assert.equal(efimero?.campos.degreesLatitude, 19.1)

  const viewOnce = extractLocationInfo({
    viewOnceMessage: {
      message: {
        locationMessage: { degreesLatitude: 19.2, degreesLongitude: -99.2 },
      },
    },
  })
  assert.equal(viewOnce?.tipo, "locationMessage")
  assert.equal(viewOnce?.campos.degreesLatitude, 19.2)

  const viewOnceV2 = extractLocationInfo({
    viewOnceMessageV2: {
      message: {
        locationMessage: { degreesLatitude: 19.3, degreesLongitude: -99.3 },
      },
    },
  })
  assert.equal(viewOnceV2?.tipo, "locationMessage")
  assert.equal(viewOnceV2?.campos.degreesLatitude, 19.3)
})

check("extractLocationInfo: ubicación en tiempo real", () => {
  const info = extractLocationInfo({
    liveLocationMessage: {
      degreesLatitude: 19.5,
      degreesLongitude: -99.5,
      caption: "en camino",
      sequenceNumber: 3,
    },
  })
  assert.equal(info?.tipo, "liveLocationMessage")
  assert.equal(info?.campos.caption, "en camino")
  assert.equal(info?.campos.sequenceNumber, 3)
})

check("extractLocationInfo: no-ubicación devuelve null", () => {
  assert.equal(extractLocationInfo(null), null)
  assert.equal(extractLocationInfo(undefined), null)
  assert.equal(extractLocationInfo({}), null)
  assert.equal(
    extractLocationInfo({ conversation: "hola" }),
    null
  )
  assert.equal(
    extractLocationInfo({ imageMessage: { mimetype: "image/jpeg" } }),
    null
  )
})

console.log(`\n${passed} pruebas OK`)
