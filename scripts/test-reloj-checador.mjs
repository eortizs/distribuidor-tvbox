#!/usr/bin/env node
/**
 * Pruebas del dominio puro del RELOJ CHECADOR (src/lib/reloj-checador.ts):
 *  - generación uniforme de tokens (12) y códigos de punto (6) con fuentes
 *    reales y degeneradas, y forma (`esTokenReloj` / `esCodigoPunto`);
 *  - clasificación del contenido de un QR fotografiado (reloj / generador /
 *    ajeno) sin cruzar contratos;
 *  - folio corto, textos deterministas y fechas CDMX;
 *  - rango de día CDMX (offset -06:00 fijo) y filtros de bitácora;
 *  - validación de puntos de acceso, mapeo de fila y aviso de tope.
 *
 * Corre con Node directo:
 *
 *   node scripts/test-reloj-checador.mjs
 */
import assert from "node:assert/strict"

import {
  ANOMALIAS_BLOQUEANTES,
  RELOJ_CAPTURA_TTL_MS,
  RELOJ_CONSENTIMIENTO_VERSION,
  RELOJ_ENLACE_TTL_MS,
  RELOJ_INTENTOS_RETENCION_DIAS,
  RELOJ_IP_DISTANCIA_MAX_M,
  RELOJ_PRECISION_SOSPECHOSA_M,
  RELOJ_RETO_TTL_MS,
  RELOJ_SELFIE_RETENCION_DIAS,
  RELOJ_VELOCIDAD_DISTANCIA_MIN_M,
  RELOJ_VELOCIDAD_MAX_KMH,
  RELOJ_AVISO_TOPE_UMBRAL,
  RELOJ_CODIGO_PUNTO_LONGITUD,
  RELOJ_MODO_DEFAULT,
  RELOJ_NOMBRE_SIN_RESERVA,
  RELOJ_PDF_MAX_FILAS,
  RELOJ_PENDIENTE_MS,
  RELOJ_PRECISION_BAJA_M,
  RELOJ_PRECISION_TOPE_M,
  RELOJ_PUNTOS_MAX,
  RELOJ_RADIO_DEFAULT_M,
  RELOJ_RADIO_MAX_M,
  RELOJ_RADIO_MIN_M,
  RELOJ_REGISTROS_MAX,
  RELOJ_TOKEN_LONGITUD,
  RELOJ_TOKEN_USOS_MAX,
  RELOJ_UBICACION_ENFRIAMIENTO_MS,
  RELOJ_UBICACION_VIGENCIA_MS,
  RELOJ_VIGENCIA_MS,
  TEXTO_ERROR_REGISTRO,
  TEXTO_MUY_PRONTO,
  TEXTO_PISTA_REGISTRO,
  TEXTO_PUNTO_INACTIVO,
  TEXTO_PUNTO_SIN_COORDENADAS,
  TEXTO_QR_AJENO,
  TEXTO_REGISTRO_MANUAL,
  TEXTO_TOKEN_AGOTADO,
  TEXTO_TOKEN_VENCIDO,
  TEXTO_UBICACION_ESTATICA,
  TEXTO_UBICACION_REQUERIDA,
  TEXTO_YA_REGISTRADO,
  TEXTO_NO_EN_PADRON,
  TEXTO_DISPOSITIVO_NO_RECONOCIDO,
  TEXTO_CONSENTIMIENTO,
  TEXTO_ENLACE_VENCIDO,
  TEXTO_KIOSCO_NO_DISPONIBLE,
  avisoTopeRegistros,
  clasificarContenidoQr,
  distanciaMetros,
  elegirPuntoCercano,
  esEnlaceCortoMapa,
  esEnlaceMapa,
  esTokenReloj,
  esTokenEnlace,
  esTokenKiosco,
  parseRutaEnlace,
  parseRutaKiosco,
  rutaEnlace,
  rutaKiosco,
  paqueteCanonico,
  microGrados,
  centesimasAltitud,
  redondearEntero,
  evaluarAnomalias,
  validarPin,
  textoEnlaceReloj,
  textoCapturaConfirmada,
  textoKioscoPinIncorrecto,
  textoKioscoPinBloqueado,
  evaluarGeocerca,
  extraerCoordenadasDeMapa,
  coordenadasEtiqueta,
  diaCdmxHoy,
  esCodigoPunto,
  esDiaIso,
  filaBitacoraDe,
  folioCorto,
  generarCodigoPunto,
  generarTokenReloj,
  horaCdmx,
  metodoEtiqueta,
  modoEtiqueta,
  nombreVisibleReloj,
  normalizarFiltrosBitacora,
  normalizarModo,
  puntoMasCercano,
  rangoDiaCdmx,
  textoEnfriamiento,
  textoPistaRegistro,
  textoSinPuntoCercano,
  textoUbicacionEstatica,
  validarMotivoManual,
  validarPuntoInput,
  textoFueraDeRango,
  textoRegistroQr,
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

/* ------------------------- tokens y códigos de punto ---------------------- */

check("generarTokenReloj: 12 caracteres del alfabeto en miles de muestras", () => {
  for (let i = 0; i < 2_000; i++) {
    const token = generarTokenReloj()
    assert.equal(token.length, RELOJ_TOKEN_LONGITUD)
    assert.match(token, ALFABETO_RE)
    assert.ok(esTokenReloj(token))
  }
})

check("generarTokenReloj: cobertura amplia de alfabeto (sin caracteres muertos)", () => {
  const vistos = new Set()
  for (let i = 0; i < 5_000; i++) {
    for (const c of generarTokenReloj()) vistos.add(c)
  }
  // Con 60 000 caracteres sorteados, lo esperado es ver ~62*0.92 ≈ 57 distintos.
  assert.ok(vistos.size >= 50, `solo se vieron ${vistos.size} caracteres`)
})

check("generarTokenReloj: fuente degenerada (todo 255) igual termina con forma válida", () => {
  const degenerada = (destino) => destino.fill(255)
  for (let i = 0; i < 50; i++) {
    const token = generarTokenReloj({ aleatorio: degenerada })
    assert.ok(esTokenReloj(token))
  }
})

check("generarTokenReloj: fuente degenerada (todo 0) es determinista y válida", () => {
  const ceros = (destino) => destino.fill(0)
  const a = generarTokenReloj({ aleatorio: ceros })
  const b = generarTokenReloj({ aleatorio: ceros })
  assert.equal(a, b)
  assert.ok(esTokenReloj(a))
})

check("generarTokenReloj: NO exige mayúscula+minúscula (caso todo mayúsculas válido)", () => {
  const soloMayus = (destino) => {
    for (let i = 0; i < destino.length; i++) destino[i] = "A".charCodeAt(0)
    return destino
  }
  const token = generarTokenReloj({ aleatorio: soloMayus })
  assert.ok(esTokenReloj(token))
  // 65 % 62 = 3 → el alfabeto en la posición 3 es 'D': uniforme y sin sesgo.
  assert.equal(token, "DDDDDDDDDDDD")
})

check("generarCodigoPunto: 6 caracteres y forma válida", () => {
  for (let i = 0; i < 500; i++) {
    const codigo = generarCodigoPunto()
    assert.equal(codigo.length, RELOJ_CODIGO_PUNTO_LONGITUD)
    assert.ok(esCodigoPunto(codigo))
  }
})

check("esTokenReloj: rechaza cortos, largos, vacíos, símbolos y acentos", () => {
  assert.equal(esTokenReloj(""), false)
  assert.equal(esTokenReloj("ABCD"), false)
  assert.equal(esTokenReloj("A".repeat(11)), false)
  assert.equal(esTokenReloj("A".repeat(13)), false)
  assert.equal(esTokenReloj("A".repeat(11) + "!"), false)
  assert.equal(esTokenReloj("Á".repeat(12)), false)
  assert.equal(esTokenReloj("abcd-1234-xyz"), false)
  assert.equal(esTokenReloj(null), false)
  assert.equal(esTokenReloj(undefined), false)
  assert.equal(esTokenReloj(123456789012), false)
})

check("esCodigoPunto: rechaza 5 y 7 caracteres", () => {
  assert.equal(esCodigoPunto("A".repeat(5)), false)
  assert.equal(esCodigoPunto("A".repeat(7)), false)
})

/* ---------------------------- clasificación QR ---------------------------- */

check("clasificarContenidoQr: 12 base62 → reloj", () => {
  assert.equal(clasificarContenidoQr("AbC123xYz789"), "reloj")
  assert.equal(clasificarContenidoQr("aaaaaaaaaaaa"), "reloj")
  assert.equal(clasificarContenidoQr("AAAAAAAAAAAA"), "reloj")
})

check("clasificarContenidoQr: 8 con mayúscula y minúscula → generador", () => {
  assert.equal(clasificarContenidoQr("AbCdEf12"), "generador")
  assert.equal(clasificarContenidoQr("HMB2mN5v"), "generador")
})

check("clasificarContenidoQr: 8 sin los dos casos → ajeno", () => {
  assert.equal(clasificarContenidoQr("AAAAAAAA"), "ajeno")
  assert.equal(clasificarContenidoQr("aaaaaaaa"), "ajeno")
  assert.equal(clasificarContenidoQr("12345678"), "ajeno")
})

check("clasificarContenidoQr: URL, JSON, vacío y null → ajeno", () => {
  assert.equal(clasificarContenidoQr("https://spei.link/ABCD"), "ajeno")
  assert.equal(clasificarContenidoQr('{"url":"x"}'), "ajeno")
  assert.equal(clasificarContenidoQr(""), "ajeno")
  assert.equal(clasificarContenidoQr(null), "ajeno")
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
      soloAnomalias: false,
    })
  }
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

check("validarPuntoInput: alta con coordenadas, radio por omisión y activo (doble por omisión)", () => {
  const r = validarPuntoInput({ nombre: "  Bodega   Norte  ", lat: 19.4, lng: -99.1 })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.deepEqual(r.punto, {
      nombre: "Bodega Norte",
      lat: 19.4,
      lng: -99.1,
      radioM: RELOJ_RADIO_DEFAULT_M,
      activo: true,
      modo: RELOJ_MODO_DEFAULT,
    })
  }
})

check("validarPuntoInput: COORDENADAS OBLIGATORIAS en doble (fail-closed)", () => {
  const sinCoords = validarPuntoInput({ nombre: "Oficina" })
  assert.equal(sinCoords.ok, false)
  if (!sinCoords.ok) {
    assert.equal(sinCoords.code, "coordenadas_requeridas")
    assert.ok(sinCoords.error.length > 20)
  }
  const dobleExplicito = validarPuntoInput({ nombre: "Oficina", modo: "doble" })
  assert.equal(dobleExplicito.ok, false)
  if (!dobleExplicito.ok) assert.equal(dobleExplicito.code, "coordenadas_requeridas")
  assert.equal(validarPuntoInput({ nombre: "X", lat: null, lng: null }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "X", lat: "19", lng: "-99" }).ok, false)
})

check("validarPuntoInput: en SIMPLE las coordenadas son OPCIONALES", () => {
  const sinCoords = validarPuntoInput({ nombre: "Oficina móvil", modo: "simple" })
  assert.equal(sinCoords.ok, true)
  if (sinCoords.ok) {
    assert.equal(sinCoords.punto.lat, null)
    assert.equal(sinCoords.punto.lng, null)
    assert.equal(sinCoords.punto.modo, "simple")
  }
  // Si una coordenada viene, debe venir la otra (igual en simple).
  const soloLat = validarPuntoInput({ nombre: "X", modo: "simple", lat: 19.4 })
  assert.equal(soloLat.ok, false)
  if (!soloLat.ok) assert.equal(soloLat.code, "coordenadas_incompletas")
  // Rango y (0,0) se validan igual cuando vienen.
  const fuera = validarPuntoInput({ nombre: "X", modo: "simple", lat: 95, lng: 0 })
  assert.equal(fuera.ok, false)
  if (!fuera.ok) assert.equal(fuera.code, "lat_invalida")
  const cero = validarPuntoInput({ nombre: "X", modo: "simple", lat: 0, lng: 0 })
  assert.equal(cero.ok, false)
  if (!cero.ok) assert.equal(cero.code, "coordenadas_invalidas")
})

check("normalizarModo: fail-closed ante valores desconocidos", () => {
  assert.equal(normalizarModo("doble"), "doble")
  assert.equal(normalizarModo("simple"), "simple")
  assert.equal(normalizarModo("Doble"), null)
  assert.equal(normalizarModo(""), null)
  assert.equal(normalizarModo(undefined), null)
  assert.equal(normalizarModo(null), null)
  assert.equal(normalizarModo(42), null)
})

check("validarPuntoInput: modo desconocido falla cerrado", () => {
  const raro = validarPuntoInput({ nombre: "X", lat: 19.4, lng: -99.1, modo: "flexible" })
  assert.equal(raro.ok, false)
  if (!raro.ok) assert.equal(raro.code, "modo_invalido")
  assert.equal(validarPuntoInput({ nombre: "X", lat: 19.4, lng: -99.1, modo: 42 }).ok, false)
})

check("modoEtiqueta: etiquetas visibles de los dos modos", () => {
  assert.equal(modoEtiqueta("doble"), "Doble factor")
  assert.equal(modoEtiqueta("simple"), "Factor simple")
})

/* ------------------------ elección de punto cercano ------------------------ */

const PUNTOS_SIMPLE = [
  { id: "p1", nombre: "Recepción", lat: 19.4, lng: -99.1, radioM: 150, modo: "simple", activo: true },
  {
    id: "p2",
    nombre: "Bodega",
    lat: 19.4 + 400 * GRADOS_POR_METRO,
    lng: -99.1,
    radioM: 500,
    modo: "simple",
    activo: true,
  },
  {
    id: "p3",
    nombre: "Doble",
    lat: 19.4,
    lng: -99.1,
    radioM: 150,
    modo: "doble",
    activo: true,
  },
  {
    id: "p4",
    nombre: "Inactivo",
    lat: 19.4,
    lng: -99.1,
    radioM: 150,
    modo: "simple",
    activo: false,
  },
  {
    id: "p5",
    nombre: "Sin coords",
    lat: null,
    lng: null,
    radioM: 150,
    modo: "simple",
    activo: true,
  },
]

check("elegirPuntoCercano: solo puntos activos, SIMPLE y con coordenadas", () => {
  // p3 (doble), p4 (inactivo) y p5 (sin coords) nunca son candidatos.
  const elegido = elegirPuntoCercano(PUNTOS_SIMPLE, 19.4, -99.1, null)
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
  const sinGps = elegirPuntoCercano(PUNTOS_SIMPLE, a200, -99.1, null)
  assert.ok(sinGps !== null)
  if (sinGps) assert.equal(sinGps.punto.id, "p2")
  // La precisión del GPS suma tolerancia (topada): con ±100 m p1 (radio
  // 150 + 100 = 250) también cabe y gana el desempate por radio menor.
  const conGps = elegirPuntoCercano(PUNTOS_SIMPLE, a200, -99.1, 100)
  assert.ok(conGps !== null)
  if (conGps) assert.equal(conGps.punto.id, "p1")
  // GPS pésimo: el tope duro evita validar un lugar lejano (a 1 200 m de
  // p1 la distancia a Bodega es 800 m y no cabe con radio 500 + tope 100).
  const a1200 = 19.4 + 1200 * GRADOS_POR_METRO
  assert.equal(elegirPuntoCercano(PUNTOS_SIMPLE, a1200, -99.1, 5000), null)
})

check("elegirPuntoCercano: desempate determinista (distancia → radio → nombre)", () => {
  const mismo = {
    id: "a",
    nombre: "Zulu",
    lat: 19.4,
    lng: -99.1,
    radioM: 150,
    modo: "simple",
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

check("puntoMasCercano: el simple más cercano SIN evaluar radio; null sin candidatos", () => {
  const a200 = 19.4 + 200 * GRADOS_POR_METRO
  // Fuera del radio de p1 (150 m) pero elegible como referencia.
  const cercano = puntoMasCercano(PUNTOS_SIMPLE, a200, -99.1)
  assert.ok(cercano !== null)
  if (cercano) {
    assert.equal(cercano.nombre, "Recepción")
    assert.equal(cercano.modo, "simple")
    assert.ok(Math.abs(cercano.distanciaM - 200) <= 2)
    assert.equal(cercano.radioM, 150)
  }
  assert.equal(puntoMasCercano([PUNTOS_SIMPLE[2]], 19.4, -99.1), null)
  assert.equal(puntoMasCercano([], 19.4, -99.1), null)
})

/* ------------------------------ textos por modo ---------------------------- */

check("textos por modo: pista y estática distinguen doble/simple", () => {
  assert.equal(textoPistaRegistro("doble"), TEXTO_PISTA_REGISTRO)
  assert.ok(textoPistaRegistro("simple").includes("QR"))
  assert.ok(textoPistaRegistro("simple").includes("ubicación en tiempo real"))
  assert.equal(textoUbicacionEstatica("doble"), TEXTO_UBICACION_ESTATICA)
  const simple = textoUbicacionEstatica("simple")
  assert.ok(simple.includes("QR"))
  assert.ok(simple.includes("UBICACIÓN EN TIEMPO REAL"))
  for (const t of [textoPistaRegistro("simple"), textoUbicacionEstatica("simple")]) {
    assert.ok(t.length >= 30, `texto demasiado corto: «${t}»`)
    assert.ok(!t.includes("undefined"))
  }
})

check("textoSinPuntoCercano: con y sin punto de referencia", () => {
  const conCercano = textoSinPuntoCercano({
    nombre: "Recepción",
    distanciaM: 312.4,
    radioM: 150,
    modo: "simple",
  })
  assert.ok(conCercano.includes("312 m"))
  assert.ok(conCercano.includes("Recepción"))
  assert.ok(conCercano.includes("150 m"))
  const sinCercano = textoSinPuntoCercano(null)
  assert.ok(sinCercano.includes("QR"))
  assert.ok(!sinCercano.includes("undefined"))
})

check("textoEnfriamiento cita punto y minutos restantes", () => {
  const texto = textoEnfriamiento(45, "Recepción")
  assert.ok(texto.includes("Recepción"))
  assert.ok(texto.includes("45 minuto"))
  assert.ok(texto.includes("QR"))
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

check("textoRegistroQr incluye la distancia al punto cuando la hay", () => {
  const base = {
    nombre: "Juana",
    punto: "Bodega Norte",
    fechaIso: "2026-12-15T16:30:00.000Z",
    folio: "123E4567",
  }
  const conDistancia = textoRegistroQr({ ...base, distanciaM: 42.6 })
  assert.ok(conDistancia.includes("a 43 m del punto"))
  assert.ok(conDistancia.includes("Juana"))
  assert.ok(conDistancia.includes("Folio 123E4567"))
  const sinDistancia = textoRegistroQr(base)
  assert.ok(!sinDistancia.includes("m del punto"))
})

check("textoFueraDeRango cita distancia, punto y radio", () => {
  const texto = textoFueraDeRango(312.4, "Bodega Norte", 150)
  assert.ok(texto.includes("312 m"))
  assert.ok(texto.includes("Bodega Norte"))
  assert.ok(texto.includes("150 m"))
})

check("textos del doble factor deterministas y específicos", () => {
  for (const t of [
    TEXTO_UBICACION_REQUERIDA,
    TEXTO_UBICACION_ESTATICA,
    TEXTO_PUNTO_SIN_COORDENADAS,
    TEXTO_REGISTRO_MANUAL,
    TEXTO_PISTA_REGISTRO,
  ]) {
    assert.ok(t.length >= 30, `texto demasiado corto: «${t}»`)
    assert.ok(!t.includes("undefined"))
  }
  assert.ok(TEXTO_UBICACION_REQUERIDA.includes("tiempo real"))
  assert.ok(TEXTO_UBICACION_ESTATICA.includes("tiempo real"))
  assert.ok(!TEXTO_PISTA_REGISTRO.includes("undefined"))
})

check("constantes de texto no vacías y específicas", () => {
  for (const t of [
    TEXTO_TOKEN_VENCIDO,
    TEXTO_TOKEN_AGOTADO,
    TEXTO_YA_REGISTRADO,
    TEXTO_MUY_PRONTO,
    TEXTO_QR_AJENO,
    TEXTO_PUNTO_INACTIVO,
    TEXTO_ERROR_REGISTRO,
  ]) {
    assert.ok(t.length >= 30, `texto demasiado corto: «${t}»`)
  }
  assert.ok(!TEXTO_YA_REGISTRADO.includes("undefined"))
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

check("registro: las 2 tools del reloj existen y no se duplican", () => {
  const todos = ASSISTANT_TOOLS.map((t) => t.function.name)
  assert.equal(new Set(todos).size, todos.length, "sin nombres duplicados")
  for (const nombre of ["consultar_puntos_reloj", "configurar_modo_reloj"]) {
    assert.ok(todos.includes(nombre), `falta ${nombre}`)
  }
})

check("registro: configurar_modo_reloj exige modo y SIN confirmar", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.function.name === "configurar_modo_reloj")
  assert.deepEqual(tool.function.parameters.required, ["modo"])
  assert.deepEqual(tool.function.parameters.properties.modo.enum, ["doble", "simple", "blindado"])
  // Sin flag de confirmación a propósito (patrón de la casa: la petición
  // explícita del dueño ES la orden; el resultado describe qué quedó).
  assert.equal("confirmar" in tool.function.parameters.properties, false)
  assert.equal(tool.function.parameters.additionalProperties, false)
})

check("registro: consultar_puntos_reloj es lectura sin parámetros", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.function.name === "consultar_puntos_reloj")
  assert.deepEqual(tool.function.parameters.required, undefined)
  assert.deepEqual(tool.function.parameters.properties, {})
  assert.equal(tool.function.parameters.additionalProperties, false)
})

/* -------------------------------- constantes ------------------------------- */

check("constantes de topes alineadas con el plan", () => {
  assert.equal(RELOJ_TOKEN_LONGITUD, 12)
  assert.equal(RELOJ_TOKEN_USOS_MAX, 20)
  assert.equal(RELOJ_PUNTOS_MAX, 100)
  assert.equal(RELOJ_REGISTROS_MAX, 250_000)
  assert.equal(RELOJ_PDF_MAX_FILAS, 5_000)
  assert.equal(RELOJ_AVISO_TOPE_UMBRAL, 0.8)
})

check("constantes del doble factor alineadas con el plan", () => {
  // La rotación sigue en 30 s: con vigencia de 5 min conviven ~10 tokens.
  assert.equal(RELOJ_VIGENCIA_MS, 300_000)
  assert.equal(RELOJ_RADIO_DEFAULT_M, 150)
  assert.equal(RELOJ_RADIO_MIN_M, 10)
  assert.equal(RELOJ_RADIO_MAX_M, 5000)
  assert.equal(RELOJ_UBICACION_VIGENCIA_MS, 900_000)
  assert.equal(RELOJ_PRECISION_TOPE_M, 100)
  assert.equal(RELOJ_PRECISION_BAJA_M, 50)
  assert.equal(RELOJ_PENDIENTE_MS, 180_000)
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

/* ------------------- modo blindado: dominio y anomalías ------------------- */

check("normalizarModo acepta los TRES modos; desconocido → null", () => {
  assert.equal(normalizarModo("blindado"), "blindado")
  assert.equal(normalizarModo("doble"), "doble")
  assert.equal(normalizarModo("simple"), "simple")
  assert.equal(normalizarModo("flexible"), null)
  assert.equal(normalizarModo(undefined), null)
  assert.equal(modoEtiqueta("blindado"), "Blindado")
  assert.equal(modoEtiqueta("simple"), "Factor simple")
  assert.equal(modoEtiqueta("doble"), "Doble factor")
  // El default NUNCA es blindado: desplegar no debilita nada.
  assert.equal(RELOJ_MODO_DEFAULT, "doble")
})

check("validarPuntoInput: coordenadas OBLIGATORIAS en blindado (como doble)", () => {
  const sinCoords = validarPuntoInput({ nombre: "Blindado", modo: "blindado" })
  assert.equal(sinCoords.ok, false)
  if (!sinCoords.ok) assert.equal(sinCoords.code, "coordenadas_requeridas")
  const incompletas = validarPuntoInput({
    nombre: "Blindado",
    modo: "blindado",
    lat: 19.4,
  })
  assert.equal(incompletas.ok, false)
  if (!incompletas.ok) assert.equal(incompletas.code, "coordenadas_incompletas")
  const completo = validarPuntoInput({
    nombre: "Blindado",
    modo: "blindado",
    lat: 19.4,
    lng: -99.1,
    radioM: 120,
  })
  assert.equal(completo.ok, true)
  if (completo.ok) assert.equal(completo.punto.modo, "blindado")
  // El mensaje de modo inválido menciona los tres valores.
  const invalido = validarPuntoInput({ nombre: "X", modo: "otro", lat: 1, lng: 1 })
  assert.equal(invalido.ok, false)
  if (!invalido.ok) assert.match(invalido.error, /blindado/)
})

check("elegirPuntoCercano sigue siendo EXCLUSIVO de simple (blindado no registra por ubicación)", () => {
  const puntos = [
    {
      id: "1",
      nombre: "Simple",
      lat: 19.4,
      lng: -99.1,
      radioM: 150,
      modo: "simple",
      activo: true,
    },
    {
      id: "2",
      nombre: "Blindado",
      lat: 19.4,
      lng: -99.1,
      radioM: 150,
      modo: "blindado",
      activo: true,
    },
  ]
  const elegido = elegirPuntoCercano(puntos, 19.4001, -99.1001, 10)
  assert.ok(elegido !== null)
  if (elegido) assert.equal(elegido.punto.id, "1")
})

check("TTLs del blindado: 90 s enlace, 3 min captura, 60 s reto", () => {
  assert.equal(RELOJ_ENLACE_TTL_MS, 90_000)
  assert.equal(RELOJ_CAPTURA_TTL_MS, 180_000)
  assert.equal(RELOJ_RETO_TTL_MS, 60_000)
  assert.equal(RELOJ_PRECISION_SOSPECHOSA_M, 1)
  assert.equal(RELOJ_IP_DISTANCIA_MAX_M, 200_000)
  assert.equal(RELOJ_VELOCIDAD_MAX_KMH, 150)
  assert.equal(RELOJ_VELOCIDAD_DISTANCIA_MIN_M, 5_000)
  assert.equal(RELOJ_SELFIE_RETENCION_DIAS, 90)
})

const TOKEN_ENLACE = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v"
check("esTokenEnlace / esTokenKiosco: base64url de 32 bytes (43 chars)", () => {
  assert.equal(TOKEN_ENLACE.length, 43)
  assert.ok(esTokenEnlace(TOKEN_ENLACE))
  assert.ok(esTokenKiosco(TOKEN_ENLACE))
  assert.equal(esTokenEnlace(`${TOKEN_ENLACE}x`), false)
  assert.equal(esTokenEnlace(TOKEN_ENLACE.slice(1)), false)
  assert.equal(esTokenEnlace("con+simbolos/44_charsssssssssssssssssss"), false)
  assert.equal(esTokenEnlace(""), false)
  // Un token del QR (12 base62) jamás es un token de enlace.
  assert.equal(esTokenEnlace("AbC123xYz789"), false)
})

check("parseRutaEnlace / parseRutaKiosco: forma EXACTA; segmentos malos → null", () => {
  assert.equal(parseRutaEnlace(`/checar/${TOKEN_ENLACE}`), TOKEN_ENLACE)
  assert.equal(parseRutaKiosco(`/kiosco/${TOKEN_ENLACE}`), TOKEN_ENLACE)
  assert.equal(parseRutaEnlace(`/kiosco/${TOKEN_ENLACE}`), null)
  assert.equal(parseRutaKiosco(`/checar/${TOKEN_ENLACE}`), null)
  assert.equal(parseRutaEnlace("/checar/"), null)
  assert.equal(parseRutaEnlace(`/checar/${TOKEN_ENLACE}/extra`), null)
  assert.equal(parseRutaEnlace("/checar/%"), null)
  assert.equal(parseRutaEnlace(`/chequeo/${TOKEN_ENLACE}`), null)
  assert.equal(rutaEnlace(TOKEN_ENLACE), `/checar/${TOKEN_ENLACE}`)
  assert.equal(rutaKiosco(TOKEN_ENLACE), `/kiosco/${TOKEN_ENLACE}`)
})

check("paqueteCanonico: JSON determinista con enteros normalizados", () => {
  const base = {
    reto: "RETODEPRUEBA12345678",
    ts: 1_766_000_000_000,
    lat: 19.432608123,
    lng: -99.133209456,
    accuracy: 12.34,
    altitude: 2234.567,
    selfieSha256: "a".repeat(64),
  }
  const canon = paqueteCanonico(base)
  // Llaves en orden fijo, sin espacios; lat/lng en micro-grados.
  assert.equal(
    canon,
    JSON.stringify({
      reto: base.reto,
      ts: base.ts,
      lat: microGrados(base.lat),
      lng: microGrados(base.lng),
      accuracy: 123,
      altitude: 223457,
      selfieSha256: base.selfieSha256,
    })
  )
  // Determinismo: dos llamadas idénticas producen el mismo string.
  assert.equal(canon, paqueteCanonico(base))
  // accuracy null y altitude null.
  const sinExtras = paqueteCanonico({ ...base, accuracy: null, altitude: null })
  assert.match(sinExtras, /"accuracy":null/)
  assert.match(sinExtras, /"altitude":null/)
  // redondeo floor(x+0.5) idéntico en PG y JS: empates a la par van arriba.
  assert.equal(redondearEntero(2.5), 3)
  assert.equal(redondearEntero(-2.5), -2) // floor(-2.0) = -2 (no -3)
  assert.equal(redondearEntero(2.4), 2)
  assert.equal(centesimasAltitud(2234.567), 223457)
})

check("evaluarAnomalias: velocidad imposible BLOQUEA (doble señal)", () => {
  const ahora = Date.parse("2026-12-16T12:00:00.000Z")
  // 40 km en 30 min = 80 km/h → no bloquea (dentro de 150).
  const razonable = evaluarAnomalias({
    accuracyM: 15,
    altitudeM: 2234,
    ip: { lat: 19.4, lng: -99.1, pais: "MX" },
    ipPaisPrevia: "MX",
    gps: { lat: 19.4, lng: -99.1 },
    previo: {
      lat: 20.0,
      lng: -99.0,
      registradoAt: new Date(ahora - 30 * 60_000).toISOString(),
    },
    huellaDistinta: false,
    ahora,
  })
  assert.deepEqual(razonable.motivos, [])
  assert.equal(razonable.bloquea, false)
  // 400 km en 30 min = 800 km/h → velocidad imposible (y distancia > 5 km).
  const imposible = evaluarAnomalias({
    accuracyM: 15,
    altitudeM: 2234,
    ip: { lat: 19.4, lng: -99.1, pais: "MX" },
    ipPaisPrevia: "MX",
    gps: { lat: 21.0, lng: -96.0 },
    previo: {
      lat: 18.5,
      lng: -99.5,
      registradoAt: new Date(ahora - 30 * 60_000).toISOString(),
    },
    huellaDistinta: false,
    ahora,
  })
  // El GPS del caso (21.0, -96.0) también queda a > 200 km de la IP de
  // prueba: la bandera ip_lejos se suma, pero NO bloquea.
  assert.deepEqual(imposible.motivos, ["velocidad_imposible", "ip_lejos"])
  assert.equal(imposible.bloquea, true)
  // Distancia > 5 km pero lenta → NO bloquea (viaje legítimo).
  const lento = evaluarAnomalias({
    accuracyM: 15,
    altitudeM: 2234,
    ip: { lat: 19.4, lng: -99.1, pais: "MX" },
    ipPaisPrevia: "MX",
    gps: { lat: 21.0, lng: -96.0 },
    previo: {
      lat: 18.5,
      lng: -99.5,
      registradoAt: new Date(ahora - 10 * 3_600_000).toISOString(),
    },
    huellaDistinta: false,
    ahora,
  })
  assert.equal(lento.bloquea, false)
  // La IP de prueba sigue lejos del GPS del viaje: solo la bandera.
  assert.deepEqual(lento.motivos, ["ip_lejos"])
  // Sin registro previo: jamás evalúa velocidad.
  const sinPrevia = evaluarAnomalias({
    accuracyM: 15,
    altitudeM: 2234,
    ip: null,
    ipPaisPrevia: null,
    gps: { lat: 21.0, lng: -96.0 },
    previo: null,
    huellaDistinta: false,
    ahora,
  })
  assert.equal(sinPrevia.bloquea, false)
  assert.deepEqual(sinPrevia.motivos, ["ip_no_verificada"])
})

check("evaluarAnomalias: las ambiguas SOLO MARCAN (banderas)", () => {
  const ahora = Date.parse("2026-12-16T12:00:00.000Z")
  const r = evaluarAnomalias({
    accuracyM: 1, // ≤ RELOJ_PRECISION_SOSPECHOSA_M
    altitudeM: 0, // altitud ausente/cero
    ip: { lat: 30.0, lng: -110.0, pais: "US" }, // lejos y otro país
    ipPaisPrevia: "MX",
    gps: { lat: 19.4, lng: -99.1 },
    previo: {
      lat: 19.4,
      lng: -99.1,
      registradoAt: new Date(ahora - 60_000).toISOString(),
    },
    huellaDistinta: true,
    ahora,
  })
  assert.deepEqual(r.motivos, [
    "precision_sospechosa",
    "altitud_ausente",
    "ip_lejos",
    "ip_otro_pais",
    "huella_distinta",
  ])
  assert.equal(r.bloquea, false)
  // IP sin cabeceras → ip_no_verificada (nunca bloqueo).
  const sinIp = evaluarAnomalias({
    accuracyM: 30,
    altitudeM: 100,
    ip: null,
    ipPaisPrevia: null,
    gps: { lat: 19.4, lng: -99.1 },
    previo: null,
    huellaDistinta: false,
    ahora,
  })
  assert.deepEqual(sinIp.motivos, ["ip_no_verificada"])
  // Solo las señales de ANOMALIAS_BLOQUEANTES bloquean.
  assert.deepEqual(ANOMALIAS_BLOQUEANTES, ["velocidad_imposible"])
})

check("validarPin: 4–8 dígitos exactos", () => {
  assert.equal(validarPin("1234").ok, true)
  assert.equal(validarPin("  998877 ").ok, true) // recorta no-dígitos
  assert.equal(validarPin("123").ok, false)
  assert.equal(validarPin("123456789").ok, false)
  assert.equal(validarPin("").ok, false)
  assert.equal(validarPin(undefined).ok, false)
})

check("textos del blindado: enlace, padrón, dispositivo, consentimiento y kiosco", () => {
  const enlace = textoEnlaceReloj({
    punto: "Recepción",
    url: "https://tvbox.spei.link/checar/X",
    segundos: 90,
  })
  assert.match(enlace, /Recepción/)
  assert.match(enlace, /90 segundos/)
  assert.match(enlace, /https:\/\/tvbox\.spei\.link\/checar\/X/)
  assert.match(enlace, /UNA sola vez/)
  assert.match(TEXTO_NO_EN_PADRON, /encargado/)
  assert.match(TEXTO_DISPOSITIVO_NO_RECONOCIDO, /dispositivo/)
  assert.match(TEXTO_CONSENTIMIENTO, /selfie/)
  assert.match(TEXTO_CONSENTIMIENTO, /Puedes negarte/)
  assert.match(TEXTO_ENLACE_VENCIDO, /QR/)
  assert.equal(RELOJ_CONSENTIMIENTO_VERSION, "v1")
  const confirmada = textoCapturaConfirmada({
    folio: "ABCD1234",
    horaCdmx: "16 ene 2026, 8:05:00 a.m.",
  })
  assert.match(confirmada, /Folio ABCD1234/)
  assert.match(textoKioscoPinIncorrecto(3), /3 intentos/)
  assert.match(textoKioscoPinBloqueado(15), /15 minutos/)
  assert.match(TEXTO_KIOSCO_NO_DISPONIBLE, /kiosco/)
})

check("filaBitacoraDe: nivel, anomalías, hash, selfie y dispositivo", () => {
  const hash = "b".repeat(64)
  const fila = filaBitacoraDe({
    id: "01234567-89ab-4cde-8f01-23456789abcd",
    metodo: "qr",
    registrado_at: "2026-12-16T18:00:00.000Z",
    user_id: "11111111-2222-4333-8444-555555555555",
    username: "sucursal",
    phone: "525511122233",
    push_name: "Ana",
    punto_id: "22222222-3333-4444-8555-666666666666",
    punto_nombre: "Entrada",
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
    selfie_id: "33333333-4444-4555-8666-777777777777",
    dispositivo_verificado: true,
    ip_pais: "MX",
    ip_distancia_m: 250_000,
    altitud_m: 2234.5,
  })
  assert.equal(fila.nivel, "blindado")
  assert.deepEqual(fila.anomalias, ["altitud_ausente", "ip_no_verificada"])
  assert.equal(fila.hash, hash)
  assert.equal(fila.selfieDisponible, true)
  assert.equal(fila.dispositivoVerificado, true)
  assert.equal(fila.ipPais, "MX")
  assert.equal(fila.ipDistanciaM, 250_000)
  assert.equal(fila.altitudM, 2234.5)
  // Histórico sin nivel: null, sin anomalías, sin selfie.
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
  assert.equal(historica.selfieDisponible, false)
  assert.equal(historica.dispositivoVerificado, null)
  // metodo kiosco mapea con etiqueta propia.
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

console.log(`\n${passed} pruebas OK`)
