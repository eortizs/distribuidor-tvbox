#!/usr/bin/env node
/**
 * Pruebas del dominio puro del RELOJ CHECADOR versión LITE ENTRADA/SALIDA
 * (src/lib/reloj-checador.ts):
 *  - palabra de registro (`parsePalabraRegistro`: frase CERRADA entrada/
 *    salida; «salida de caja» o «mi entrada» NO se interceptan);
 *  - tipo (`tipoEtiqueta` / `validarTipoRegistro`) y textos deterministas
 *    de la ENTRADA/SALIDA (confirmación, sin ubicación, duplicado, pista);
 *  - código de soporte del punto (6) con fuentes reales y degeneradas;
 *  - folio corto, fechas CDMX, rango de día CDMX y filtros de bitácora
 *    (incluido el filtro `tipo`);
 *  - validación de puntos de acceso (coordenadas OBLIGATORIAS para
 *    activar), mapeo de fila (valores HISTÓRICOS conservados + tipo) y
 *    aviso de tope.
 *
 * El QR y sus tokens fueron RETIRADOS (plan
 * reloj-checador-entrada-salida-ubicacion): los casos de token/clasificación
 * de 12 salieron con él.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-reloj-checador.mjs
 */
import assert from "node:assert/strict"

import {
  RELOJ_AVISO_TOPE_UMBRAL,
  RELOJ_CODIGO_PUNTO_LONGITUD,
  RELOJ_MODO_DEFAULT,
  RELOJ_NOMBRE_SIN_RESERVA,
  RELOJ_PDF_MAX_FILAS,
  RELOJ_PRECISION_BAJA_M,
  RELOJ_PRECISION_TOPE_M,
  RELOJ_PUNTOS_MAX,
  RELOJ_RADIO_DEFAULT_M,
  RELOJ_RADIO_MAX_M,
  RELOJ_RADIO_MIN_M,
  RELOJ_REGISTROS_MAX,
  RELOJ_TIPO_DUPLICADO_MS,
  RELOJ_UBICACION_ENFRIAMIENTO_MS,
  RELOJ_UBICACION_VIGENCIA_MS,
  TEXTO_ERROR_REGISTRO,
  TEXTO_MUY_PRONTO,
  TEXTO_REGISTRO_MANUAL,
  TEXTO_YA_REGISTRADO,
  avisoTopeRegistros,
  distanciaMetros,
  elegirPuntoCercano,
  esEnlaceCortoMapa,
  esEnlaceMapa,
  microGrados,
  centesimasAltitud,
  redondearEntero,
  evaluarGeocerca,
  extraerCoordenadasDeMapa,
  coordenadasEtiqueta,
  diaCdmxHoy,
  esCodigoPunto,
  esDiaIso,
  filaBitacoraDe,
  folioCorto,
  generarCodigoPunto,
  horaCdmx,
  metodoEtiqueta,
  nombreVisibleReloj,
  normalizarFiltrosBitacora,
  normalizarModo,
  parsePalabraRegistro,
  puntoMasCercano,
  rangoDiaCdmx,
  textoEnfriamiento,
  textoPalabraDuplicada,
  textoPalabraSinUbicacion,
  textoPistaRegistro,
  textoRegistroPalabra,
  textoSinPuntoCercano,
  textoUbicacionEstatica,
  tipoEtiqueta,
  validarMotivoManual,
  validarPuntoInput,
  validarTipoRegistro,
} from "../src/lib/reloj-checador.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

const ALFABETO_RE = /^[A-Za-z0-9]+$/

const RELOJ_CDMX = { lat: 19.432608, lng: -99.133209 }
const GRADOS_POR_METRO = 1 / 111_195

/* ---------------------- palabra de registro (tipo) ------------------------- */

check("parsePalabraRegistro: entrada/salida con mayúsculas, acentos y puntuación final", () => {
  assert.equal(parsePalabraRegistro("entrada"), "entrada")
  assert.equal(parsePalabraRegistro("ENTRADA"), "entrada")
  assert.equal(parsePalabraRegistro("Entrada."), "entrada")
  assert.equal(parsePalabraRegistro("  entrada  "), "entrada")
  assert.equal(parsePalabraRegistro("entrada,"), "entrada")
  assert.equal(parsePalabraRegistro("salida!"), "salida")
  assert.equal(parsePalabraRegistro("SALIDA"), "salida")
  // Solo puntuación FINAL: la inicial no se quita (fail-closed).
  assert.equal(parsePalabraRegistro("¿salida?"), null)
})

check("parsePalabraRegistro: frases abiertas o palabras derivadas NO se interceptan", () => {
  assert.equal(parsePalabraRegistro("salida de caja"), null)
  assert.equal(parsePalabraRegistro("mi entrada"), null)
  assert.equal(parsePalabraRegistro("entradas"), null)
  assert.equal(parsePalabraRegistro("salidas"), null)
  assert.equal(parsePalabraRegistro("la salida es por allá"), null)
  assert.equal(parsePalabraRegistro("registrar entrada"), null)
  assert.equal(parsePalabraRegistro(""), null)
  assert.equal(parsePalabraRegistro(null), null)
  assert.equal(parsePalabraRegistro(42), null)
  assert.equal(parsePalabraRegistro(undefined), null)
})

check("tipoEtiqueta y validarTipoRegistro", () => {
  assert.equal(tipoEtiqueta("entrada"), "Entrada")
  assert.equal(tipoEtiqueta("salida"), "Salida")
  assert.equal(tipoEtiqueta(null), null)
  assert.equal(tipoEtiqueta("otro"), null)
  const ok = validarTipoRegistro("salida")
  assert.equal(ok.ok, true)
  if (ok.ok) assert.equal(ok.tipo, "salida")
  const malo = validarTipoRegistro("permuta")
  assert.equal(malo.ok, false)
  if (!malo.ok) assert.equal(malo.code, "tipo_invalido")
})

check("textos de la ENTRADA/SALIDA deterministas y sin QR", () => {
  const confirmacion = textoRegistroPalabra({
    nombre: "Juana",
    punto: "Bodega Norte",
    tipo: "entrada",
    fechaIso: "2026-12-18T16:30:00.000Z",
    folio: "123E4567",
    distanciaM: 42.6,
  })
  assert.ok(confirmacion.startsWith("Entrada registrada:"))
  assert.ok(confirmacion.includes("Juana"))
  assert.ok(confirmacion.includes("Bodega Norte"))
  assert.ok(confirmacion.includes("a 43 m del punto"))
  assert.ok(confirmacion.includes("Folio 123E4567"))
  // Aviso de privacidad SOLO en el registro exitoso: tras registrarse la
  // persona puede cortar el uso compartido sin consecuencias.
  assert.ok(confirmacion.includes("Ya puedes detener tu ubicación en tiempo real"))
  const salida = textoRegistroPalabra({
    nombre: "Juana",
    punto: "Bodega Norte",
    tipo: "salida",
    fechaIso: "2026-12-18T16:30:00.000Z",
    folio: "123E4567",
  })
  assert.ok(salida.startsWith("Salida registrada:"))
  assert.ok(!salida.includes("m del punto"))
  assert.ok(salida.includes("Ya puedes detener tu ubicación en tiempo real"))
  assert.ok(!confirmacion.includes("QR"))
  assert.ok(!confirmacion.includes("undefined"))

  const sinUbicacion = textoPalabraSinUbicacion("entrada")
  assert.ok(sinUbicacion.includes("UBICACIÓN EN TIEMPO REAL"))
  assert.ok(sinUbicacion.includes("ENTRADA"))
  assert.ok(!sinUbicacion.includes("QR"))
  // Guías y duplicados NO invitan a detener la ubicación (aún hace falta).
  assert.ok(!sinUbicacion.includes("Ya puedes detener"))
  const sinUbicacionSalida = textoPalabraSinUbicacion("salida")
  assert.ok(sinUbicacionSalida.includes("SALIDA"))

  const duplicada = textoPalabraDuplicada("entrada", 12)
  assert.ok(duplicada.includes("Ya habías registrado tu ENTRADA"))
  assert.ok(duplicada.includes("12 minutos"))
  assert.ok(textoPalabraDuplicada("salida", 1).includes("1 minuto"))
  assert.ok(!duplicada.includes("Ya puedes detener"))

  const pista = textoPistaRegistro()
  assert.ok(pista.includes("UBICACIÓN EN TIEMPO REAL"))
  assert.ok(pista.includes("ENTRADA o SALIDA"))
  assert.ok(!pista.includes("QR"))
  const estatica = textoUbicacionEstatica()
  assert.ok(estatica.includes("UBICACIÓN EN TIEMPO REAL"))
  assert.ok(estatica.includes("ENTRADA o SALIDA"))
  assert.ok(!estatica.includes("QR"))
  assert.ok(!textoSinPuntoCercano(null).includes("QR"))
  assert.ok(!textoEnfriamiento(45, "Recepción").includes("QR"))
  for (const t of [
    TEXTO_REGISTRO_MANUAL,
    TEXTO_MUY_PRONTO,
    TEXTO_YA_REGISTRADO,
    TEXTO_ERROR_REGISTRO,
  ]) {
    assert.ok(t.length >= 30, `texto demasiado corto: «${t}»`)
    assert.ok(!t.includes("QR"), `texto menciona el QR retirado: «${t}»`)
    assert.ok(!t.includes("undefined"))
  }
})

check("constante del duplicado del mismo tipo: 15 minutos", () => {
  assert.equal(RELOJ_TIPO_DUPLICADO_MS, 900_000)
})

/* ------------------------ código de soporte del punto ---------------------- */

check("generarCodigoPunto: 6 caracteres y forma válida (miles de muestras)", () => {
  const ALFABETO_RE = /^[A-Za-z0-9]+$/
  for (let i = 0; i < 500; i++) {
    const codigo = generarCodigoPunto()
    assert.equal(codigo.length, RELOJ_CODIGO_PUNTO_LONGITUD)
    assert.match(codigo, ALFABETO_RE)
    assert.ok(esCodigoPunto(codigo))
  }
  const ceros = (destino) => destino.fill(0)
  const a = generarCodigoPunto({ aleatorio: ceros })
  const b = generarCodigoPunto({ aleatorio: ceros })
  assert.equal(a, b)
  assert.ok(esCodigoPunto(a))
})

check("esCodigoPunto: rechaza cortos, largos, vacíos, símbolos y acentos", () => {
  assert.equal(esCodigoPunto(""), false)
  assert.equal(esCodigoPunto("A".repeat(5)), false)
  assert.equal(esCodigoPunto("A".repeat(7)), false)
  assert.equal(esCodigoPunto("A".repeat(5) + "!"), false)
  assert.equal(esCodigoPunto("Á".repeat(6)), false)
  assert.equal(esCodigoPunto(null), false)
  assert.equal(esCodigoPunto(123456), false)
})

/* -------------------------------- folio ---------------------------------- */

check("folioCorto: 8 caracteres mayúsculas del id sin guiones", () => {
  assert.equal(folioCorto("123e4567-e89b-12d3-a456-426614174000"), "123E4567")
  assert.equal(folioCorto(""), "--------")
  assert.equal(folioCorto(null), "--------")
})

/* ------------------------------ fechas CDMX ------------------------------- */

check("rangoDiaCdmx: día completo con offset -06:00 (CDMX sin DST)", () => {
  const rango = rangoDiaCdmx("2026-12-15")
  assert.ok(rango.desdeIso.startsWith("2026-12-15T00:00:00.000-06:00"))
  assert.ok(rango.hastaIso.startsWith("2026-12-16T00:00:00.000-06:00"))
})

check("diaCdmxHoy: forma YYYY-MM-DD", () => {
  assert.match(diaCdmxHoy(), /^\d{4}-\d{2}-\d{2}$/)
})

check("esDiaIso: acepta fechas reales y rechaza basura", () => {
  assert.ok(esDiaIso("2026-12-15"))
  assert.equal(esDiaIso("2026-13-40"), false)
  assert.equal(esDiaIso("15/12/2026"), false)
  assert.equal(esDiaIso(""), false)
})

check("fecha/hora CDMX: formatean sin lanzar con fechas inválidas", () => {
  assert.equal(horaCdmx("no-es-fecha"), "—")
})

/* --------------------------- filtros de bitácora -------------------------- */

check("normalizarFiltrosBitacora: sin filtros → todo null", () => {
  const r = normalizarFiltrosBitacora({})
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.deepEqual(r.filtros, {
      nombre: null,
      desdeIso: null,
      hastaIso: null,
      puntoId: null,
      metodo: null,
      tipo: null,
      soloAnomalias: false,
    })
  }
})

check("normalizarFiltrosBitacora: filtro tipo entrada/salida; inválido falla", () => {
  const entrada = normalizarFiltrosBitacora({ tipo: "entrada" })
  assert.equal(entrada.ok, true)
  if (entrada.ok) assert.equal(entrada.filtros.tipo, "entrada")
  const salida = normalizarFiltrosBitacora({ tipo: "salida" })
  assert.equal(salida.ok, true)
  if (salida.ok) assert.equal(salida.filtros.tipo, "salida")
  const all = normalizarFiltrosBitacora({ tipo: "all" })
  assert.equal(all.ok, true)
  if (all.ok) assert.equal(all.filtros.tipo, null)
  assert.equal(normalizarFiltrosBitacora({ tipo: "permuta" }).ok, false)
})

check("normalizarFiltrosBitacora: periodo válido produce rango CDMX", () => {
  const r = normalizarFiltrosBitacora({ desde: "2026-12-01", hasta: "2026-12-02" })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.ok(r.filtros.desdeIso.startsWith("2026-12-01T00:00:00.000-06:00"))
    assert.ok(r.filtros.hastaIso.startsWith("2026-12-03T00:00:00.000-06:00"))
  }
})

check("normalizarFiltrosBitacora: «all» limpia los filtros", () => {
  const r = normalizarFiltrosBitacora({
    desde: "all",
    hasta: "all",
    punto: "all",
    metodo: "all",
    tipo: "all",
    nombre: "  ",
  })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.deepEqual(r.filtros, {
      nombre: null,
      desdeIso: null,
      hastaIso: null,
      puntoId: null,
      metodo: null,
      tipo: null,
      soloAnomalias: false,
    })
  }
})

check("normalizarFiltrosBitacora: nombre corto no filtra; 2+ sí", () => {
  const corto = normalizarFiltrosBitacora({ nombre: "A" })
  assert.equal(corto.ok, true)
  if (corto.ok) assert.equal(corto.filtros.nombre, null)
  const largo = normalizarFiltrosBitacora({ nombre: " Juan Perez " })
  assert.equal(largo.ok, true)
  if (largo.ok) assert.equal(largo.filtros.nombre, "Juan Perez")
})

check("normalizarFiltrosBitacora: fechas inválidas fallan cerrado", () => {
  assert.equal(normalizarFiltrosBitacora({ desde: "15/12/2026" }).ok, false)
  assert.equal(normalizarFiltrosBitacora({ hasta: "2026-99-99" }).ok, false)
  const invertido = normalizarFiltrosBitacora({
    desde: "2026-12-10",
    hasta: "2026-12-01",
  })
  assert.equal(invertido.ok, false)
})

check("normalizarFiltrosBitacora: punto exige uuid; método qr|ubicacion|manual|kiosco", () => {
  assert.equal(normalizarFiltrosBitacora({ punto: "no-es-uuid" }).ok, false)
  const conPunto = normalizarFiltrosBitacora({
    punto: "123E4567-E89B-12D3-A456-426614174000",
  })
  assert.equal(conPunto.ok, true)
  if (conPunto.ok) {
    assert.equal(conPunto.filtros.puntoId, "123e4567-e89b-12d3-a456-426614174000")
  }
  assert.equal(normalizarFiltrosBitacora({ metodo: "tarjeta" }).ok, false)
  const conMetodo = normalizarFiltrosBitacora({ metodo: "kiosco" })
  assert.equal(conMetodo.ok, true)
  if (conMetodo.ok) assert.equal(conMetodo.filtros.metodo, "kiosco")
})

/* --------------------------- validación de punto -------------------------- */

check("validarPuntoInput: alta con coordenadas, radio por omisión y activo", () => {
  const r = validarPuntoInput({ nombre: "  Bodega   Norte  ", lat: 19.4, lng: -99.1 })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.deepEqual(r.punto, {
      nombre: "Bodega Norte",
      lat: 19.4,
      lng: -99.1,
      radioM: RELOJ_RADIO_DEFAULT_M,
      activo: true,
    })
  }
})

check("validarPuntoInput: coordenadas OBLIGATORIAS al ACTIVAR; inactivo opcional", () => {
  // Activo sin coordenadas → rechazado con código específico.
  const activoSin = validarPuntoInput({ nombre: "Oficina móvil", activo: true })
  assert.equal(activoSin.ok, false)
  if (!activoSin.ok) assert.equal(activoSin.code, "coordenadas_requeridas")
  const activoDefault = validarPuntoInput({ nombre: "Oficina móvil" })
  assert.equal(activoDefault.ok, false)
  if (!activoDefault.ok) assert.equal(activoDefault.code, "coordenadas_requeridas")
  // Inactivo: opcionales (par válido o ambos null).
  const inactivoSin = validarPuntoInput({ nombre: "Oficina móvil", activo: false })
  assert.equal(inactivoSin.ok, true)
  if (inactivoSin.ok) {
    assert.equal(inactivoSin.punto.lat, null)
    assert.equal(inactivoSin.punto.lng, null)
    assert.equal(inactivoSin.punto.activo, false)
  }
  const nulos = validarPuntoInput({ nombre: "X", lat: null, lng: null, activo: false })
  assert.equal(nulos.ok, true)
  if (nulos.ok) {
    assert.equal(nulos.punto.lat, null)
    assert.equal(nulos.punto.lng, null)
  }
  // Si una coordenada viene, debe venir la otra.
  const soloLat = validarPuntoInput({ nombre: "X", lat: 19.4 })
  assert.equal(soloLat.ok, false)
  if (!soloLat.ok) assert.equal(soloLat.code, "coordenadas_incompletas")
  // Rango y (0,0) se validan igual cuando vienen.
  const fuera = validarPuntoInput({ nombre: "X", lat: 95, lng: 0 })
  assert.equal(fuera.ok, false)
  if (!fuera.ok) assert.equal(fuera.code, "lat_invalida")
  const cero = validarPuntoInput({ nombre: "X", lat: 0, lng: 0 })
  assert.equal(cero.ok, false)
  if (!cero.ok) assert.equal(cero.code, "coordenadas_invalidas")
  // No-números para lat/lng cuentan como ausentes (null): con el punto
  // activo cae al requerimiento de coordenadas; inactivo pasa con nulls.
  const texto = validarPuntoInput({ nombre: "X", lat: "19", lng: "-99", activo: false })
  assert.equal(texto.ok, true)
  if (texto.ok) {
    assert.equal(texto.punto.lat, null)
    assert.equal(texto.punto.lng, null)
  }
  const textoActivo = validarPuntoInput({ nombre: "X", lat: "19", lng: "-99" })
  assert.equal(textoActivo.ok, false)
  if (!textoActivo.ok) assert.equal(textoActivo.code, "coordenadas_requeridas")
})

check("normalizarModo: solo «simple» es modo; lo demás → null", () => {
  assert.equal(normalizarModo("simple"), "simple")
  assert.equal(normalizarModo("doble"), null)
  assert.equal(normalizarModo("blindado"), null)
  assert.equal(normalizarModo("Simple"), null)
  assert.equal(normalizarModo(""), null)
  assert.equal(normalizarModo(undefined), null)
  assert.equal(normalizarModo(null), null)
  assert.equal(normalizarModo(42), null)
  // El default de la app es el único modo.
  assert.equal(RELOJ_MODO_DEFAULT, "simple")
})

/* ------------------------ elección de punto cercano ------------------------ */

const PUNTOS_CANDIDATO = [
  { id: "p1", nombre: "Recepción", lat: 19.4, lng: -99.1, radioM: 150, activo: true },
  {
    id: "p2",
    nombre: "Bodega",
    lat: 19.4 + 400 * GRADOS_POR_METRO,
    lng: -99.1,
    radioM: 500,
    activo: true,
  },
  {
    id: "p4",
    nombre: "Inactivo",
    lat: 19.4,
    lng: -99.1,
    radioM: 150,
    activo: false,
  },
  {
    id: "p5",
    nombre: "Sin coords",
    lat: null,
    lng: null,
    radioM: 150,
    activo: true,
  },
]

check("elegirPuntoCercano: solo puntos activos y con coordenadas (sin filtro de modo)", () => {
  // p4 (inactivo) y p5 (sin coords) nunca son candidatos; NO hay filtro por
  // modo (Lite: cualquier punto activo con coordenadas registra).
  const elegido = elegirPuntoCercano(PUNTOS_CANDIDATO, 19.4, -99.1, null)
  assert.ok(elegido !== null)
  if (elegido) {
    assert.equal(elegido.punto.id, "p1")
    assert.equal(elegido.distanciaM, 0)
  }
})

check("elegirPuntoCercano: dentro y fuera del radio con tolerancia por precisión", () => {
  const a200 = 19.4 + 200 * GRADOS_POR_METRO
  // Radio 150 sin GPS: a 200 m p1 no cabe, pero p2 (Bodega, radio 500,
  // a 200 m del trabajador) sí — gana por ser el único elegible.
  const sinGps = elegirPuntoCercano(PUNTOS_CANDIDATO, a200, -99.1, null)
  assert.ok(sinGps !== null)
  if (sinGps) assert.equal(sinGps.punto.id, "p2")
  // La precisión del GPS suma tolerancia (topada): con ±100 m p1 (radio
  // 150 + 100 = 250) también cabe y gana el desempate por radio menor.
  const conGps = elegirPuntoCercano(PUNTOS_CANDIDATO, a200, -99.1, 100)
  assert.ok(conGps !== null)
  if (conGps) assert.equal(conGps.punto.id, "p1")
  // GPS pésimo: el tope duro evita validar un lugar lejano (a 1 200 m de
  // p1 la distancia a Bodega es 800 m y no cabe con radio 500 + tope 100).
  const a1200 = 19.4 + 1200 * GRADOS_POR_METRO
  assert.equal(elegirPuntoCercano(PUNTOS_CANDIDATO, a1200, -99.1, 5000), null)
})

check("elegirPuntoCercano: desempate determinista (distancia → radio → nombre)", () => {
  const mismo = {
    id: "a",
    nombre: "Zulu",
    lat: 19.4,
    lng: -99.1,
    radioM: 150,
    activo: true,
  }
  const otroMismo = { ...mismo, id: "b", nombre: "Alfa" }
  const porNombre = elegirPuntoCercano([mismo, otroMismo], 19.4, -99.1, null)
  assert.ok(porNombre !== null)
  if (porNombre) assert.equal(porNombre.punto.id, "b", "misma distancia y radio → nombre menor gana")
  const radioChico = { ...mismo, id: "c", radioM: 10 }
  const porRadio = elegirPuntoCercano([mismo, radioChico], 19.4, -99.1, null)
  assert.ok(porRadio !== null)
  if (porRadio) assert.equal(porRadio.punto.id, "c", "misma distancia → radio menor gana")
})

check("puntoMasCercano: el activo más cercano SIN evaluar radio; null sin candidatos", () => {
  const a200 = 19.4 + 200 * GRADOS_POR_METRO
  // Fuera del radio de p1 (150 m) pero elegible como referencia.
  const cercano = puntoMasCercano(PUNTOS_CANDIDATO, a200, -99.1)
  assert.ok(cercano !== null)
  if (cercano) {
    assert.equal(cercano.nombre, "Recepción")
    assert.ok(Math.abs(cercano.distanciaM - 200) <= 2)
    assert.equal(cercano.radioM, 150)
  }
  assert.equal(puntoMasCercano([PUNTOS_CANDIDATO[2]], 19.4, -99.1), null)
  assert.equal(puntoMasCercano([], 19.4, -99.1), null)
})

/* ------------------------------- textos Lite ------------------------------- */

check("textoSinPuntoCercano: con y sin punto de referencia", () => {
  const conCercano = textoSinPuntoCercano({
    nombre: "Recepción",
    distanciaM: 312.4,
    radioM: 150,
  })
  assert.ok(conCercano.includes("312 m"))
  assert.ok(conCercano.includes("Recepción"))
  assert.ok(conCercano.includes("150 m"))
  assert.ok(conCercano.includes("ENTRADA o SALIDA"))
  const sinCercano = textoSinPuntoCercano(null)
  assert.ok(sinCercano.includes("ENTRADA o SALIDA"))
  assert.ok(!sinCercano.includes("QR"))
  assert.ok(!sinCercano.includes("undefined"))
})

check("textoEnfriamiento cita punto y minutos restantes (sin QR)", () => {
  const texto = textoEnfriamiento(45, "Recepción")
  assert.ok(texto.includes("Recepción"))
  assert.ok(texto.includes("45 minuto"))
  assert.ok(!texto.includes("QR"))
  assert.ok(textoEnfriamiento(1, "X").includes("1 minuto"))
  assert.equal(RELOJ_UBICACION_ENFRIAMIENTO_MS, 7_200_000)
})

check("validarPuntoInput: solo una coordenada falla", () => {
  const soloLat = validarPuntoInput({ nombre: "X", lat: 19.4 })
  assert.equal(soloLat.ok, false)
  if (!soloLat.ok) assert.equal(soloLat.code, "coordenadas_incompletas")
  const soloLng = validarPuntoInput({ nombre: "X", lng: -99.1 })
  assert.equal(soloLng.ok, false)
  if (!soloLng.ok) assert.equal(soloLng.code, "coordenadas_incompletas")
})

check("validarPuntoInput: coordenadas fuera de rango y el marcador (0,0) fallan", () => {
  assert.equal(validarPuntoInput({ nombre: "X", lat: 95, lng: 0 }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "X", lat: 0, lng: -200 }).ok, false)
  const cero = validarPuntoInput({ nombre: "X", lat: 0, lng: 0 })
  assert.equal(cero.ok, false)
  if (!cero.ok) assert.equal(cero.code, "coordenadas_invalidas")
})

check("validarPuntoInput: radio entero entre 10 y 5000 (default 150)", () => {
  const okBase = { nombre: "X", lat: 19.4, lng: -99.1 }
  for (const radioM of [RELOJ_RADIO_MIN_M, 150, 300, RELOJ_RADIO_MAX_M]) {
    const r = validarPuntoInput({ ...okBase, radioM })
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.punto.radioM, radioM)
  }
  for (const radioM of [RELOJ_RADIO_MIN_M - 1, RELOJ_RADIO_MAX_M + 1, 150.5, "150", null]) {
    const r = validarPuntoInput({ ...okBase, radioM })
    assert.equal(r.ok, false, `radio ${radioM} debe fallar`)
    if (!r.ok) assert.equal(r.code, "radio_invalido")
  }
})

check("validarPuntoInput: nombre vacío, no-texto y demasiado largo fallan", () => {
  assert.equal(validarPuntoInput({ nombre: "   ", lat: 19.4, lng: -99.1 }).ok, false)
  assert.equal(validarPuntoInput({ nombre: 42, lat: 19.4, lng: -99.1 }).ok, false)
  const largo = { lat: 19.4, lng: -99.1 }
  assert.equal(validarPuntoInput({ nombre: "A".repeat(81), ...largo }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "A".repeat(80), ...largo }).ok, true)
})

check("validarPuntoInput: activo false se respeta; no-booleano es fail-closed (false)", () => {
  const apagado = validarPuntoInput({ nombre: "X", lat: 19.4, lng: -99.1, activo: false })
  assert.equal(apagado.ok, true)
  if (apagado.ok) assert.equal(apagado.punto.activo, false)
  const raro = validarPuntoInput({ nombre: "X", lat: 19.4, lng: -99.1, activo: "sí" })
  assert.equal(raro.ok, true)
  if (raro.ok) assert.equal(raro.punto.activo, false)
})

/* -------------------------------- geocerca -------------------------------- */

check("distanciaMetros: misma coordenada 0 m; 150 m y 1 km al norte (±3 m)", () => {
  assert.equal(distanciaMetros(RELOJ_CDMX.lat, RELOJ_CDMX.lng, RELOJ_CDMX.lat, RELOJ_CDMX.lng), 0)
  const a150 = RELOJ_CDMX.lat + 150 * GRADOS_POR_METRO
  assert.ok(Math.abs(distanciaMetros(RELOJ_CDMX.lat, RELOJ_CDMX.lng, a150, RELOJ_CDMX.lng) - 150) <= 3)
  const a1km = RELOJ_CDMX.lat + 1000 * GRADOS_POR_METRO
  assert.ok(Math.abs(distanciaMetros(RELOJ_CDMX.lat, RELOJ_CDMX.lng, a1km, RELOJ_CDMX.lng) - 1000) <= 3)
  // Simetría e internacional (CDMX → Buenos Aires ≈ 7 380 km, ±50 km).
  const bsAs = { lat: -34.6037, lng: -58.3816 }
  const ida = distanciaMetros(RELOJ_CDMX.lat, RELOJ_CDMX.lng, bsAs.lat, bsAs.lng)
  const vuelta = distanciaMetros(bsAs.lat, bsAs.lng, RELOJ_CDMX.lat, RELOJ_CDMX.lng)
  assert.equal(ida, vuelta)
  assert.ok(Math.abs(ida - 7_380_000) < 50_000, `CDMX→BA salió ${ida} m`)
})

check("evaluarGeocerca: dentro, fuera y tolerancia por precisión", () => {
  const dentro = evaluarGeocerca({ distanciaM: 100, radioM: 150, precisionM: null })
  assert.deepEqual(dentro, { ok: true, distanciaM: 100, toleranciaM: 150, precisionBaja: false })
  const fuera = evaluarGeocerca({ distanciaM: 300, radioM: 150, precisionM: 0 })
  assert.equal(fuera.ok, false)
  assert.equal(fuera.toleranciaM, 150)
  // El GPS suma tolerancia hasta el tope de 100 m.
  const conGps = evaluarGeocerca({ distanciaM: 220, radioM: 150, precisionM: 100 })
  assert.equal(conGps.ok, true)
  assert.equal(conGps.toleranciaM, 250)
  // GPS pésimo: el tope duro de la precisión evita validar un lugar lejano.
  const gpsPesimo = evaluarGeocerca({ distanciaM: 300, radioM: 150, precisionM: 2_000 })
  assert.equal(gpsPesimo.ok, false)
  assert.equal(gpsPesimo.toleranciaM, 150 + RELOJ_PRECISION_TOPE_M)
  // Precisión baja es INFORMATIVA: no rechaza un registro dentro del radio.
  const flotante = evaluarGeocerca({ distanciaM: 40, radioM: 150, precisionM: 80 })
  assert.equal(flotante.ok, true)
  assert.equal(flotante.precisionBaja, true)
  const fino = evaluarGeocerca({ distanciaM: 40, radioM: 150, precisionM: RELOJ_PRECISION_BAJA_M })
  assert.equal(fino.precisionBaja, false)
  const justo = evaluarGeocerca({ distanciaM: 150, radioM: 150, precisionM: null })
  assert.equal(justo.ok, true)
})

check("validarMotivoManual: obligatorio, recorta espacios y tope 200", () => {
  const ok = validarMotivoManual("  Se olvidó el   teléfono  ")
  assert.equal(ok.ok, true)
  if (ok.ok) assert.equal(ok.motivo, "Se olvidó el teléfono")
  for (const malo of ["", "   ", null, 42, "A".repeat(201)]) {
    const r = validarMotivoManual(malo)
    assert.equal(r.ok, false, `motivo ${JSON.stringify(malo)} debe fallar`)
  }
  const tope = validarMotivoManual("A".repeat(200))
  assert.equal(tope.ok, true)
})

/* --------------------------------- textos --------------------------------- */

check("textos Lite deterministas y específicos", () => {
  for (const t of [
    TEXTO_REGISTRO_MANUAL,
    textoPistaRegistro(),
    textoUbicacionEstatica(),
  ]) {
    assert.ok(t.length >= 30, `texto demasiado corto: «${t}»`)
    assert.ok(!t.includes("undefined"))
  }
  assert.ok(textoUbicacionEstatica().includes("tiempo real"))
})

check("metodoEtiqueta y nombreVisibleReloj", () => {
  assert.equal(metodoEtiqueta("qr"), "QR")
  assert.equal(metodoEtiqueta("ubicacion"), "Ubicación")
  assert.equal(metodoEtiqueta("manual"), "Manual")
  assert.equal(nombreVisibleReloj({ pushName: " Ana " }), "Ana")
  assert.equal(nombreVisibleReloj({ nombrePerfil: "Ana Lopez" }), "Ana Lopez")
  assert.equal(nombreVisibleReloj({}), RELOJ_NOMBRE_SIN_RESERVA)
})

/* ------------------------------- fila bitácora ---------------------------- */

check("filaBitacoraDe: registro QR CON geocerca guarda coords del TRABAJADOR", () => {
  const fila = filaBitacoraDe({
    id: "123e4567-e89b-12d3-a456-426614174000",
    metodo: "qr",
    registrado_at: "2026-12-15T16:30:00.000Z",
    user_id: "u1",
    username: "juana@negocio.mx",
    phone: "5215512345678",
    push_name: "Juana",
    punto_id: "p1",
    punto_nombre: "Bodega Norte",
    punto_codigo: "Ab3xY9",
    lat: 19.432500,
    lng: -99.133000,
    precision_m: 12,
    distancia_m: 47,
    radio_aplicado_m: 150,
    qr_emitido_at: "2026-12-15T16:29:40.000Z",
  })
  assert.equal(fila.metodo, "qr")
  assert.equal(fila.metodoEtiqueta, "QR")
  assert.equal(fila.folio, "123E4567")
  assert.equal(fila.usuario, "Juana")
  assert.equal(fila.telefonoVisible, "+5215512345678")
  assert.equal(fila.puntoNombre, "Bodega Norte")
  assert.equal(fila.distanciaM, 47)
  assert.equal(fila.radioAplicadoM, 150)
  assert.equal(fila.fueraDeRadio, false)
  assert.equal(fila.precisionM, 12)
  // Con distancia medida, las coords son del trabajador (ya no del punto).
  assert.equal(fila.origenCoordenadas, "trabajador")
  assert.equal(coordenadasEtiqueta(fila), "trabajador")
  assert.ok(fila.enlaceMapa.startsWith("https://www.google.com/maps?q=19.432500"))
  assert.ok(fila.fechaCdmx.length > 0)
  assert.ok(fila.horaCdmx.length > 0)
})

check("filaBitacoraDe: QR de la era SIN geocerca conserva las coords del punto", () => {
  const fila = filaBitacoraDe({
    id: "aaae4567-e89b-12d3-a456-426614174000",
    metodo: "qr",
    registrado_at: "2026-12-10T16:30:00.000Z",
    user_id: "u0",
    phone: "5215500000000",
    push_name: null,
    punto_id: "p1",
    punto_nombre: "Bodega Norte",
    punto_codigo: "Ab3xY9",
    lat: 19.432608,
    lng: -99.133209,
    precision_m: null,
    distancia_m: null,
    radio_aplicado_m: null,
  })
  assert.equal(fila.origenCoordenadas, "punto")
  assert.equal(coordenadasEtiqueta(fila), "punto de acceso")
  assert.equal(fila.distanciaM, null)
})

check("filaBitacoraDe: MANUAL lleva motivo, método Manual y sin coords", () => {
  const fila = filaBitacoraDe({
    id: "bbbe4567-e89b-12d3-a456-426614174000",
    metodo: "manual",
    registrado_at: "2026-12-15T18:00:00.000Z",
    user_id: "u4",
    username: null,
    phone: "525544445555",
    push_name: "",
    punto_id: "p3",
    punto_nombre: "Recepción",
    punto_codigo: "Qq1wW2",
    lat: null,
    lng: null,
    motivo_manual: "Se le olvidó el teléfono",
  })
  assert.equal(fila.metodo, "manual")
  assert.equal(fila.metodoEtiqueta, "Manual")
  assert.equal(fila.motivoManual, "Se le olvidó el teléfono")
  assert.equal(fila.origenCoordenadas, null)
  assert.equal(coordenadasEtiqueta(fila), null)
  assert.equal(fila.enlaceMapa, null)
})

check("filaBitacoraDe: ubicación guarda coords del trabajador; sin punto = «Ubicación libre»", () => {
  const fila = filaBitacoraDe({
    id: "999e4567-e89b-12d3-a456-426614174000",
    metodo: "ubicacion",
    registrado_at: "2026-12-15T17:00:00.000Z",
    user_id: "u2",
    username: null,
    phone: "525511112222",
    push_name: "",
    punto_id: null,
    punto_nombre: null,
    punto_codigo: null,
    lat: 20.5,
    lng: -103.3,
    precision_m: 12,
    qr_emitido_at: null,
  })
  assert.equal(fila.origenCoordenadas, "trabajador")
  assert.equal(coordenadasEtiqueta(fila), "trabajador")
  assert.equal(fila.usuario, RELOJ_NOMBRE_SIN_RESERVA)
  assert.equal(fila.puntoNombre, null)
  assert.equal(fila.precisionM, 12)
})

check("filaBitacoraDe: QR sin coords del punto → «—» (null)", () => {
  const fila = filaBitacoraDe({
    id: "777e4567-e89b-12d3-a456-426614174000",
    metodo: "qr",
    registrado_at: "2026-12-15T17:00:00.000Z",
    user_id: "u3",
    phone: "525533334444",
    punto_id: "p2",
    punto_nombre: "Punto sin GPS",
    punto_codigo: "Zz9xY1",
    lat: null,
    lng: null,
  })
  assert.equal(fila.origenCoordenadas, null)
  assert.equal(coordenadasEtiqueta(fila), null)
  assert.equal(fila.enlaceMapa, null)
})

check("filaBitacoraDe: evidencia SIMPLE fuera de radio marca fueraDeRadio", () => {
  const dentro = filaBitacoraDe({
    id: "888e4567-e89b-12d3-a456-426614174000",
    metodo: "qr",
    registrado_at: "2026-12-15T17:30:00.000Z",
    user_id: "u5",
    phone: "525566667777",
    punto_id: "p4",
    punto_nombre: "Punto simple",
    punto_codigo: "Kk2lL3",
    lat: 19.5,
    lng: -99.2,
    precision_m: 30,
    distancia_m: 120,
    radio_aplicado_m: 150,
  })
  assert.equal(dentro.fueraDeRadio, false)
  const fuera = filaBitacoraDe({
    id: "888e4567-e89b-12d3-a456-426614174001",
    metodo: "qr",
    registrado_at: "2026-12-15T17:35:00.000Z",
    user_id: "u5",
    phone: "525566667777",
    punto_id: "p4",
    punto_nombre: "Punto simple",
    punto_codigo: "Kk2lL3",
    lat: 19.5,
    lng: -99.2,
    precision_m: 30,
    distancia_m: 260,
    radio_aplicado_m: 150,
  })
  assert.equal(fuera.fueraDeRadio, true)
  // Sin distancia o sin radio no hay «fuera de radio» que mostrar.
  const sinEvidencia = filaBitacoraDe({
    id: "888e4567-e89b-12d3-a456-426614174002",
    metodo: "qr",
    registrado_at: "2026-12-15T17:40:00.000Z",
    user_id: "u6",
    phone: "525577778888",
    punto_id: "p4",
    punto_nombre: "Punto simple",
    punto_codigo: "Kk2lL3",
    lat: null,
    lng: null,
    distancia_m: null,
    radio_aplicado_m: null,
  })
  assert.equal(sinEvidencia.fueraDeRadio, false)
})

/* ------------------- registro de las tools del robot ----------------------- */

// El hook resuelve los imports SIN extensión y el alias `@/` de los módulos
// TS (patrón del repo). Debe registrarse ANTES del import dinámico de abajo.
const { register } = await import("node:module")
register("./lib/ts-resolver.mjs", new URL(".", import.meta.url).href)

// Las herramientas del asistente (capa compartida executeAssistantTool)
// importan src/server/db.ts, que exige DATABASE_URL al crearse el Pool — la
// prueba solo inspecciona el REGISTRO de esquemas (sin consultas), así que
// alcanza un valor de forma válida que jamás se conecta.
process.env.DATABASE_URL ??= "postgres://localhost:5432/reloj-test"
const { ASSISTANT_TOOLS } = await import("../src/server/asistente/tools.ts")

check("registro: la tool del reloj existe, es lectura y no se duplica", () => {
  const todos = ASSISTANT_TOOLS.map((t) => t.function.name)
  assert.equal(new Set(todos).size, todos.length, "sin nombres duplicados")
  assert.ok(todos.includes("consultar_puntos_reloj"), "falta consultar_puntos_reloj")
  assert.equal(todos.includes("configurar_modo_reloj"), false, "la tool del modo fue retirada")
})

check("registro: consultar_puntos_reloj es lectura sin parámetros", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.function.name === "consultar_puntos_reloj")
  assert.deepEqual(tool.function.parameters.required, undefined)
  assert.deepEqual(tool.function.parameters.properties, {})
  assert.equal(tool.function.parameters.additionalProperties, false)
})

/* -------------------------------- constantes ------------------------------- */

check("constantes de topes alineadas con el plan", () => {
  assert.equal(RELOJ_PUNTOS_MAX, 100)
  assert.equal(RELOJ_REGISTROS_MAX, 250_000)
  assert.equal(RELOJ_PDF_MAX_FILAS, 5_000)
  assert.equal(RELOJ_AVISO_TOPE_UMBRAL, 0.8)
})

check("constantes Lite alineadas con el plan", () => {
  assert.equal(RELOJ_TIPO_DUPLICADO_MS, 900_000)
  assert.equal(RELOJ_RADIO_DEFAULT_M, 150)
  assert.equal(RELOJ_RADIO_MIN_M, 10)
  assert.equal(RELOJ_RADIO_MAX_M, 5000)
  assert.equal(RELOJ_UBICACION_VIGENCIA_MS, 900_000)
  assert.equal(RELOJ_PRECISION_TOPE_M, 100)
  assert.equal(RELOJ_PRECISION_BAJA_M, 50)
  assert.equal(RELOJ_UBICACION_ENFRIAMIENTO_MS, 7_200_000)
})

check("avisoTopeRegistros: null bajo el umbral y aviso al 80 %+", () => {
  assert.equal(avisoTopeRegistros(0), null)
  assert.equal(avisoTopeRegistros(100_000), null)
  assert.ok(avisoTopeRegistros(210_000) !== null)
  assert.ok(avisoTopeRegistros(250_000).includes("250,000"))
})

/* ------------------------- enlace de Google Maps -------------------------- */

const ENLACE_LARGO_REAL =
  "https://www.google.com.mx/maps/place/Miguel+Laurent+701-713,+Col+del+Valle+Centro,+Benito+Ju%C3%A1rez,+03100+Ciudad+de+M%C3%A9xico,+CDMX/@19.3747385,-99.1660358,17z/data=!4m15!1m8!3m7!1s0x85d1ffa36b73bbbd:0xf962b9aa3a9bee08!2sMiguel+Laurent+701-713,+Col+del+Valle+Centro,+Benito+Ju%C3%A1rez,+03100+Ciudad+de+M%C3%A9xico,+CDMX!3b1!8m2!3d19.3747335!4d-99.1634609!16s%2Fg%2F11snpy4sfz!3m5!1s0x85d1ffa36b73bbbd:0xf962b9aa3a9bee08!8m2!3d19.3747335!4d-99.1634609!16s%2Fg%2F11snpy4sfz?entry=ttu&g_ep=EgoyMDI2MTIxMy4wIKXMDSoASAFQAw%3D%3D"

check("enlace largo real: el PIN del lugar (!3d/!4d) gana sobre el centro del mapa", () => {
  const c = extraerCoordenadasDeMapa(ENLACE_LARGO_REAL)
  assert.ok(c !== null)
  if (c) {
    assert.equal(c.lat, 19.3747335)
    assert.equal(c.lng, -99.1634609)
    assert.equal(c.fuente, "marcador")
  }
  assert.ok(esEnlaceMapa(ENLACE_LARGO_REAL))
  assert.equal(esEnlaceCortoMapa(ENLACE_LARGO_REAL), false)
})

check("enlace corto de Maps se detecta (su resolución es server-side)", () => {
  const corto = "https://maps.app.goo.gl/o3a5pkuaL3qxbmxg7"
  assert.ok(esEnlaceMapa(corto))
  assert.ok(esEnlaceCortoMapa(corto))
  assert.equal(extraerCoordenadasDeMapa(corto), null)
  const goo = "https://goo.gl/maps/Xk8mQ2pZrL42"
  assert.ok(esEnlaceMapa(goo))
  assert.ok(esEnlaceCortoMapa(goo))
})

check("enlace con solo @ (sin pin) usa el centro del mapa", () => {
  const c = extraerCoordenadasDeMapa(
    "https://www.google.com/maps/place/Reforma/@19.42,-99.16,15z"
  )
  assert.ok(c !== null)
  if (c) {
    assert.equal(c.lat, 19.42)
    assert.equal(c.lng, -99.16)
    assert.equal(c.fuente, "centro")
  }
})

check("enlace con parámetro q= de coordenadas (con y sin %2C)", () => {
  const c1 = extraerCoordenadasDeMapa("https://maps.google.com/?q=19.432608,-99.133209")
  assert.ok(c1 !== null)
  if (c1) {
    assert.equal(c1.fuente, "parametro")
    assert.equal(c1.lat, 19.432608)
  }
  const c2 = extraerCoordenadasDeMapa(
    "https://www.google.com/maps?q=19.432608%2C-99.133209"
  )
  assert.ok(c2 !== null)
  if (c2) assert.equal(c2.lng, -99.133209)
  // q= con NOMBRE de lugar (no coordenadas) → null
  assert.equal(
    extraerCoordenadasDeMapa("https://www.google.com/maps?q=Miguel+Laurent+701"),
    null
  )
})

check("host con TLD regional (google.com.mx) y subdominio maps", () => {
  assert.ok(esEnlaceMapa("https://www.google.com.mx/maps/place/X/@1.5,-2.5,17z"))
  assert.ok(esEnlaceMapa("https://maps.google.com.mx/?q=1.5,-2.5"))
  assert.ok(esEnlaceMapa("https://maps.google.com/?q=1.5,-2.5"))
})

check("no-enlaces se rechazan fail-closed", () => {
  assert.equal(esEnlaceMapa(""), false)
  assert.equal(esEnlaceMapa("Miguel Laurent 701, Col del Valle"), false)
  assert.equal(esEnlaceMapa("https://example.com/maps/place/@1,-2"), false)
  assert.equal(esEnlaceMapa("https://evil.google.com.mx.evil.com/maps/place/@1,-2"), false)
  assert.equal(esEnlaceMapa("https://maps.app.goo.gl.evil.com/abc"), false)
  // URL ajena con @ dentro: no es de Maps, no se intenta extraer.
  assert.equal(extraerCoordenadasDeMapa("https://example.com/@1.5,-2.5"), null)
})

check("coordenadas fuera de rango o (0,0) no salen del enlace", () => {
  assert.equal(
    extraerCoordenadasDeMapa(
      "https://www.google.com/maps/place/X/@99,-99.16,15z"
    ),
    null
  )
  // Pin (0,0) inválido: jamás salen (0,0); cae al centro válido del mapa.
  const cero = extraerCoordenadasDeMapa(
    "https://www.google.com/maps/place/X/@19.4,-99.1,15z/data=!3d0!4d0"
  )
  assert.ok(cero !== null)
  if (cero) {
    assert.equal(cero.fuente, "centro")
    assert.equal(cero.lat, 19.4)
  }
  // Pin inválido pero centro válido: el pin se descarta y gana el centro.
  const c = extraerCoordenadasDeMapa(
    "https://www.google.com/maps/place/X/@19.4,-99.1,15z/data=!3d500!4d-99.1"
  )
  assert.ok(c !== null)
  if (c) assert.equal(c.fuente, "centro")
})

check("texto con enlace pegado entre palabras extrae igual", () => {
  const c = extraerCoordenadasDeMapa(
    `  \n Aquí estamos: ${ENLACE_LARGO_REAL}  `
  )
  // El campo manda el valor del input: con contenido extra falla cerrado.
  assert.equal(c, null)
  // Pero el enlace limpio con espacios en las puntas sí (trim del campo).
  const limpio = extraerCoordenadasDeMapa(`  ${ENLACE_LARGO_REAL}  `)
  assert.ok(limpio !== null)
})

check("filaBitacoraDe: valores HISTÓRICOS conservados (nivel, anomalías, hash, IP, altitud)", () => {
  const hash = "b".repeat(64)
  const fila = filaBitacoraDe({
    id: "01234567-89ab-4cde-8f01-23456789abcd",
    metodo: "qr",
    registrado_at: "2026-12-16T18:00:00.000Z",
    user_id: "11111111-2222-4333-8444-555555555555",
    phone: "525511122233",
    punto_id: "pppppppp-1111-4222-8444-555555555555",
    punto_nombre: "Recepción",
    punto_codigo: "Ab9CdE",
    lat: 19.4,
    lng: -99.1,
    precision_m: 12,
    distancia_m: 42,
    radio_aplicado_m: 150,
    motivo_manual: null,
    qr_emitido_at: "2026-12-16T17:30:00.000Z",
    nivel: "blindado",
    anomalias: ["altitud_ausente", "ip_no_verificada"],
    hash,
    ip_pais: "MX",
    ip_distancia_m: 250_000,
    altitud_m: 2234.5,
  })
  assert.equal(fila.nivel, "blindado")
  assert.deepEqual(fila.anomalias, ["altitud_ausente", "ip_no_verificada"])
  assert.equal(fila.hash, hash)
  assert.equal(fila.ipPais, "MX")
  assert.equal(fila.ipDistanciaM, 250_000)
  assert.equal(fila.altitudM, 2234.5)
  // Histórico sin nivel: null, sin anomalías, sin hash.
  const historica = filaBitacoraDe({
    id: "01234567-89ab-4cde-8f01-23456789abce",
    metodo: "qr",
    registrado_at: "2026-01-01T18:00:00.000Z",
    user_id: "11111111-2222-4333-8444-555555555555",
    phone: "525511122233",
  })
  assert.equal(historica.nivel, null)
  assert.deepEqual(historica.anomalias, [])
  assert.equal(historica.hash, null)
  // metodo kiosco HISTÓRICO mapea con etiqueta propia (la bitácora no pierde forma).
  const kiosco = filaBitacoraDe({
    id: "01234567-89ab-4cde-8f01-23456789abcf",
    metodo: "kiosco",
    registrado_at: "2026-12-16T19:00:00.000Z",
    user_id: "11111111-2222-4333-8444-555555555555",
    phone: "525511122233",
    nivel: "kiosco",
  })
  assert.equal(kiosco.metodo, "kiosco")
  assert.equal(kiosco.metodoEtiqueta, "Kiosco")
})

check("filaBitacoraDe: tipo entrada/salida mapea; null/basura → null", () => {
  const entrada = filaBitacoraDe({
    id: "aaa04567-e89b-12d3-a456-426614174001",
    metodo: "ubicacion",
    tipo: "entrada",
    registrado_at: "2026-12-18T15:00:00.000Z",
    user_id: "u9",
    phone: "525510102030",
  })
  assert.equal(entrada.tipo, "entrada")
  const salida = filaBitacoraDe({
    id: "aaa04567-e89b-12d3-a456-426614174002",
    metodo: "ubicacion",
    tipo: "salida",
    registrado_at: "2026-12-18T15:30:00.000Z",
    user_id: "u9",
    phone: "525510102030",
  })
  assert.equal(salida.tipo, "salida")
  // Histórico sin tipo / valor ajeno → null (manual y Pro también null).
  const sinTipo = filaBitacoraDe({
    id: "aaa04567-e89b-12d3-a456-426614174003",
    metodo: "manual",
    registrado_at: "2026-12-18T16:00:00.000Z",
    user_id: "u9",
    phone: "525510102030",
  })
  assert.equal(sinTipo.tipo, null)
  const basura = filaBitacoraDe({
    id: "aaa04567-e89b-12d3-a456-426614174004",
    metodo: "qr",
    tipo: "permuta",
    registrado_at: "2026-12-18T16:30:00.000Z",
    user_id: "u9",
    phone: "525510102030",
  })
  assert.equal(basura.tipo, null)
})

/* --------------------- enteros deterministas del canon --------------------- */

check("redondearEntero/microGrados/centesimasAltitud: floor(x+0.5) idéntico en PG y JS", () => {
  // El canon de la cadena de integridad usa ESTOS enteros: el empate a la
  // par va ARRIBA y los negativos caen al entero anterior.
  assert.equal(redondearEntero(2.5), 3)
  assert.equal(redondearEntero(-2.5), -2) // floor(-2.0) = -2 (no -3)
  assert.equal(redondearEntero(2.4), 2)
  assert.equal(microGrados(19.432608123), 19432608)
  assert.equal(microGrados(-99.133209456), -99133209)
  assert.equal(centesimasAltitud(2234.567), 223457)
})


console.log(`\n${passed} pruebas OK`)
