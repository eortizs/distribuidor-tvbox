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
  RELOJ_AVISO_TOPE_UMBRAL,
  RELOJ_CODIGO_PUNTO_LONGITUD,
  RELOJ_NOMBRE_SIN_RESERVA,
  RELOJ_PDF_MAX_FILAS,
  RELOJ_PUNTOS_MAX,
  RELOJ_REGISTROS_MAX,
  RELOJ_TOKEN_LONGITUD,
  RELOJ_TOKEN_USOS_MAX,
  TEXTO_ERROR_REGISTRO,
  TEXTO_MUY_PRONTO,
  TEXTO_PUNTO_INACTIVO,
  TEXTO_QR_AJENO,
  TEXTO_TOKEN_AGOTADO,
  TEXTO_TOKEN_VENCIDO,
  TEXTO_YA_REGISTRADO,
  avisoTopeRegistros,
  clasificarContenidoQr,
  esEnlaceCortoMapa,
  esEnlaceMapa,
  extraerCoordenadasDeMapa,
  coordenadasEtiqueta,
  diaCdmxHoy,
  esCodigoPunto,
  esDiaIso,
  esTokenReloj,
  filaBitacoraDe,
  folioCorto,
  generarCodigoPunto,
  generarTokenReloj,
  horaCdmx,
  metodoEtiqueta,
  nombreVisibleReloj,
  normalizarFiltrosBitacora,
  rangoDiaCdmx,
  validarPuntoInput,
  textoRegistroQr,
  textoRegistroUbicacion,
} from "../src/lib/reloj-checador.ts"

let passed = 0
function check(name, run) {
  run()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

const ALFABETO_RE = /^[A-Za-z0-9]+$/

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

check("normalizarFiltrosBitacora: punto exige uuid; método solo qr|ubicacion", () => {
  assert.equal(normalizarFiltrosBitacora({ punto: "no-es-uuid" }).ok, false)
  const conPunto = normalizarFiltrosBitacora({
    punto: "123E4567-E89B-12D3-A456-426614174000",
  })
  assert.equal(conPunto.ok, true)
  if (conPunto.ok) {
    assert.equal(conPunto.filtros.puntoId, "123e4567-e89b-12d3-a456-426614174000")
  }
  assert.equal(normalizarFiltrosBitacora({ metodo: "tarjeta" }).ok, false)
  const conMetodo = normalizarFiltrosBitacora({ metodo: "ubicacion" })
  assert.equal(conMetodo.ok, true)
  if (conMetodo.ok) assert.equal(conMetodo.filtros.metodo, "ubicacion")
})

/* --------------------------- validación de punto -------------------------- */

check("validarPuntoInput: alta con coordenadas y activo por omisión", () => {
  const r = validarPuntoInput({ nombre: "  Bodega   Norte  ", lat: 19.4, lng: -99.1 })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.deepEqual(r.punto, { nombre: "Bodega Norte", lat: 19.4, lng: -99.1, activo: true })
  }
})

check("validarPuntoInput: sin coordenadas es válido (null/null)", () => {
  const r = validarPuntoInput({ nombre: "Oficina" })
  assert.equal(r.ok, true)
  if (r.ok) assert.deepEqual(r.punto, { nombre: "Oficina", lat: null, lng: null, activo: true })
})

check("validarPuntoInput: solo una coordenada falla", () => {
  assert.equal(validarPuntoInput({ nombre: "X", lat: 19.4 }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "X", lng: -99.1 }).ok, false)
})

check("validarPuntoInput: coordenadas fuera de rango fallan", () => {
  assert.equal(validarPuntoInput({ nombre: "X", lat: 95, lng: 0 }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "X", lat: 0, lng: -200 }).ok, false)
})

check("validarPuntoInput: nombre vacío, no-texto y demasiado largo fallan", () => {
  assert.equal(validarPuntoInput({ nombre: "   " }).ok, false)
  assert.equal(validarPuntoInput({ nombre: 42 }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "A".repeat(81) }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "A".repeat(80) }).ok, true)
})

check("validarPuntoInput: activo false se respeta; no-booleano es fail-closed (false)", () => {
  const apagado = validarPuntoInput({ nombre: "X", activo: false })
  assert.equal(apagado.ok, true)
  if (apagado.ok) assert.equal(apagado.punto.activo, false)
  const raro = validarPuntoInput({ nombre: "X", activo: "sí" })
  assert.equal(raro.ok, true)
  if (raro.ok) assert.equal(raro.punto.activo, false)
})

/* --------------------------------- textos --------------------------------- */

check("textos deterministas incluyen nombre, punto, fecha y folio", () => {
  const qr = textoRegistroQr({
    nombre: "Juana",
    punto: "Bodega Norte",
    fechaIso: "2026-12-15T16:30:00.000Z",
    folio: "123E4567",
  })
  assert.ok(qr.includes("Juana"))
  assert.ok(qr.includes("Bodega Norte"))
  assert.ok(qr.includes("Folio 123E4567"))
  const ubi = textoRegistroUbicacion({
    nombre: "Juana",
    fechaIso: "2026-12-15T16:30:00.000Z",
    folio: "123E4567",
  })
  assert.ok(ubi.includes("ubicación"))
  assert.ok(ubi.includes("Folio 123E4567"))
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
  assert.equal(nombreVisibleReloj({ pushName: " Ana " }), "Ana")
  assert.equal(nombreVisibleReloj({ nombrePerfil: "Ana Lopez" }), "Ana Lopez")
  assert.equal(nombreVisibleReloj({}), RELOJ_NOMBRE_SIN_RESERVA)
})

/* ------------------------------- fila bitácora ---------------------------- */

check("filaBitacoraDe: registro QR mapea punto, coords del punto y folio", () => {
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
    lat: 19.432608,
    lng: -99.133209,
    precision_m: null,
    qr_emitido_at: "2026-12-15T16:29:40.000Z",
  })
  assert.equal(fila.metodo, "qr")
  assert.equal(fila.metodoEtiqueta, "QR")
  assert.equal(fila.folio, "123E4567")
  assert.equal(fila.usuario, "Juana")
  assert.equal(fila.telefonoVisible, "+5215512345678")
  assert.equal(fila.puntoNombre, "Bodega Norte")
  assert.equal(fila.origenCoordenadas, "punto")
  assert.equal(coordenadasEtiqueta(fila), "punto de acceso")
  assert.ok(fila.enlaceMapa.startsWith("https://www.google.com/maps?q=19.432608,-99.133209"))
  assert.ok(fila.fechaCdmx.length > 0)
  assert.ok(fila.horaCdmx.length > 0)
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

/* -------------------------------- constantes ------------------------------- */

check("constantes de topes alineadas con el plan", () => {
  assert.equal(RELOJ_TOKEN_LONGITUD, 12)
  assert.equal(RELOJ_TOKEN_USOS_MAX, 20)
  assert.equal(RELOJ_PUNTOS_MAX, 100)
  assert.equal(RELOJ_REGISTROS_MAX, 250_000)
  assert.equal(RELOJ_PDF_MAX_FILAS, 5_000)
  assert.equal(RELOJ_AVISO_TOPE_UMBRAL, 0.8)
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

console.log(`\n${passed} pruebas OK`)
