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
  avisoTopeRegistros,
  clasificarContenidoQr,
  distanciaMetros,
  esEnlaceCortoMapa,
  esEnlaceMapa,
  esTokenReloj,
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
  nombreVisibleReloj,
  normalizarFiltrosBitacora,
  rangoDiaCdmx,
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

check("normalizarFiltrosBitacora: punto exige uuid; método qr|ubicacion|manual", () => {
  assert.equal(normalizarFiltrosBitacora({ punto: "no-es-uuid" }).ok, false)
  const conPunto = normalizarFiltrosBitacora({
    punto: "123E4567-E89B-12D3-A456-426614174000",
  })
  assert.equal(conPunto.ok, true)
  if (conPunto.ok) {
    assert.equal(conPunto.filtros.puntoId, "123e4567-e89b-12d3-a456-426614174000")
  }
  assert.equal(normalizarFiltrosBitacora({ metodo: "tarjeta" }).ok, false)
  const conMetodo = normalizarFiltrosBitacora({ metodo: "manual" })
  assert.equal(conMetodo.ok, true)
  if (conMetodo.ok) assert.equal(conMetodo.filtros.metodo, "manual")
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

check("validarPuntoInput: COORDENADAS OBLIGATORIAS (fail-closed)", () => {
  const sinCoords = validarPuntoInput({ nombre: "Oficina" })
  assert.equal(sinCoords.ok, false)
  if (!sinCoords.ok) {
    assert.equal(sinCoords.code, "coordenadas_requeridas")
    assert.ok(sinCoords.error.length > 20)
  }
  assert.equal(validarPuntoInput({ nombre: "X", lat: null, lng: null }).ok, false)
  assert.equal(validarPuntoInput({ nombre: "X", lat: "19", lng: "-99" }).ok, false)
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

const RELOJ_CDMX = { lat: 19.432608, lng: -99.133209 }
const GRADOS_POR_METRO = 1 / 111_195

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

console.log(`\n${passed} pruebas OK`)
