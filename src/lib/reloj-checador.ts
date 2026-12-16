/**
 * Dominio puro del módulo «Reloj checador» versión LITE
 * (`/modulos/reloj-checador`): tokens opacos de 12 caracteres para el QR de
 * punto de acceso, clasificación del contenido de un QR fotografiado por
 * WhatsApp (reloj / generador / ajeno), geocerca del registro por ubicación
 * (distancia haversine + tolerancia por precisión), textos deterministas de
 * respuesta al trabajador, filtros de la bitácora y la forma de fila que
 * viaja a la UI y al PDF.
 *
 * Lite = el trabajador registra con la foto del QR (la ubicación en vivo
 * fresca del teléfono se adjunta como EVIDENCIA y jamás rechaza) o con la
 * ubicación en vivo sola (punto más cercano dentro de su radio, 1 vez por
 * sesión y 1 vez cada 2 h por punto). El doble factor y el tercer factor
 * (blindado + kiosco) fueron RETIRADOS (plan reloj-checador-lite): la
 * bitácora conserva las filas históricas con sus niveles y anomalías.
 *
 * Sin React y sin imports `@/` para que las pruebas la importen con Node
 * directo (`node scripts/test-reloj-checador.mjs`). Reusa el alfabeto base62
 * del generador (`QR_ALFABETO`) sin duplicarlo; la distinción con el
 * generador actual es POR LONGITUD (8 = generador, 12 = reloj).
 */

import { QR_ALFABETO, esCadenaValida } from "./generador-qr.ts"

/* ------------------------------- constantes ------------------------------- */

/** Longitud del token opaco del QR (12 base62 ≈ 71 bits). */
export const RELOJ_TOKEN_LONGITUD = 12

/** Cadencia de rotación del QR en la pantalla del punto. */
export const RELOJ_ROTACION_MS = 30_000

/** Vigencia de un token emitido (5 minutos; la rotación sigue en 30 s). */
export const RELOJ_VIGENCIA_MS = 300_000

/** Radio de la geocerca por defecto de un punto de acceso (metros). */
export const RELOJ_RADIO_DEFAULT_M = 150

/** Radio mínimo configurable de un punto de acceso (metros). */
export const RELOJ_RADIO_MIN_M = 10

/** Radio máximo configurable de un punto de acceso (metros). */
export const RELOJ_RADIO_MAX_M = 5000

/**
 * Antigüedad máxima de la ubicación EN VIVO de un trabajador para que cuente
 * como factor de sesión al registrar por QR (15 minutos).
 */
export const RELOJ_UBICACION_VIGENCIA_MS = 900_000

/**
 * Enfriamiento del registro por UBICACIÓN SOLA (factor simple): el mismo
 * teléfono vuelve a registrar en el MISMO punto por este método cada 2 h.
 * Registrar antes exige el QR del punto.
 */
export const RELOJ_UBICACION_ENFRIAMIENTO_MS = 7_200_000

/* ------------------------- modo de validación del punto ---------------------- */

/**
 * Modo de validación de un punto de acceso. LITE = «simple»: el QR o la
 * ubicación en vivo de WhatsApp registran (el doble factor y el tercer
 * factor «blindado» fueron retirados — plan reloj-checador-lite). La
 * columna `modo_validacion` de la BD se conserva con UN solo valor
 * escribible: evita una migración destructiva y deja la puerta abierta a
 * Pro.
 *
 * OJO: este trío (`ModoValidacion`, `RELOJ_MODO_DEFAULT`, `normalizarModo`)
 * NO tiene consumidor de producción desde Lite — el valor único lo protege
 * el CHECK de BD (`reloj_puntos_modo_chk`) y los SELECT/INSERT ya no leen ni
 * escriben la columna. Se conservan a propósito (plan Lite) como API de la
 * puerta a Pro: si algún día la app vuelve a tocar la columna, reutilizar
 * estos y no volver a definir fail-closed por su cuenta.
 */
export type ModoValidacion = "simple"

/** Único modo (y único default) desde la versión Lite. */
export const RELOJ_MODO_DEFAULT: ModoValidacion = "simple"

/** Fail-closed: valor desconocido → null (el llamador decide el default). */
export function normalizarModo(raw: unknown): ModoValidacion | null {
  return raw === "simple" ? "simple" : null
}

/**
 * Nivel de validación con que se registró una fila histórica de la bitácora
 * (NULL = registro manual o de la era sin niveles). Se conservan TODOS los
 * valores para pintarlos y filtrarlos — ninguna fila histórica pierde forma
 * (invariante del plan Lite).
 */
export type NivelRegistro = "simple" | "doble" | "blindado" | "kiosco"

/** Tope de la precisión del GPS que la tolerancia de la geocerca suma. */
export const RELOJ_PRECISION_TOPE_M = 100

/** Umbral informativo de «precisión baja» del GPS (no rechaza). */
export const RELOJ_PRECISION_BAJA_M = 50

/**
 * Un token emitido hace MENOS de esto se reutiliza en la siguiente petición
 * del mismo punto (dos pantallas muestran el mismo QR y se escriben menos
 * filas).
 */
export const RELOJ_REUTILIZACION_MS = 30_000

/** Mínimo entre registros del mismo teléfono. */
export const RELOJ_INTERVALO_MIN_MS = 60_000

/** Tope de registros (trabajadores distintos) por código emitido. */
export const RELOJ_TOKEN_USOS_MAX = 20

/** Tope de puntos de acceso por tenant. */
export const RELOJ_PUNTOS_MAX = 100

/** Tope de filas de la bitácora por tenant (poda de las más viejas). */
export const RELOJ_REGISTROS_MAX = 250_000

/** Tope de filas por PDF (con nota explícita de truncado). */
export const RELOJ_PDF_MAX_FILAS = 5_000

/** Filas que devuelve el listado de la bitácora por omisión. */
export const RELOJ_LISTA_DEFAULT = 100

/** Tope de filas acumuladas en el listado de la bitácora. */
export const RELOJ_LISTA_MAX = 200

/** PDFs por minuto por usuario (bucket en memoria del endpoint). */
export const RELOJ_PDF_RATE_MAX = 6

/** Tokens por minuto por usuario en POST /qr (bucket en memoria). */
export const RELOJ_QR_RATE_MAX = 30

/** Tope de longitud del nombre visible guardado. */
export const RELOJ_NOMBRE_MAX = 80

/** Longitud del código de soporte del punto de acceso. */
export const RELOJ_CODIGO_PUNTO_LONGITUD = 6

/** Umbral del aviso de tope en la UI (80 % de RELOJ_REGISTROS_MAX). */
export const RELOJ_AVISO_TOPE_UMBRAL = 0.8

/** Zona horaria de filtros, UI y PDF. */
export const RELOJ_TZ = "America/Mexico_City"

/** Nombre de reserva cuando WhatsApp y el perfil no traen nombre. */
export const RELOJ_NOMBRE_SIN_RESERVA = "Sin nombre"

export type MetodoRegistro = "qr" | "ubicacion" | "manual" | "kiosco"

/* ------------------------- tokens y clasificación ------------------------- */

/** Fuente aleatoria con la firma de `crypto.getRandomValues`. */
export type FuenteAleatoria = (destino: Uint8Array) => Uint8Array

/** Límite de rechazo para muestrear sin sesgo (4 × 62 = 248). */
const LIMITE_SESGO = Math.floor(256 / QR_ALFABETO.length) * QR_ALFABETO.length

/**
 * Sorteo uniforme de `longitud` caracteres del alfabeto: descarta bytes
 * ≥ 248 antes de mapear. Con una fuente degenerada completa de forma
 * determinista (siempre termina; sin requisito de mayúscula/minúscula —
 * con 12 caracteres la probabilidad de perder un token válido por ese
 * requisito sería ~1.6e-5 y la distinción con el generador es por longitud).
 */
function sortearSimbolos(longitud: number, aleatorio: FuenteAleatoria): string {
  const aceptados: string[] = []
  const lote = new Uint8Array(longitud * 2)
  const maxBytes = longitud * 32
  let bytesLeidos = 0
  while (aceptados.length < longitud && bytesLeidos < maxBytes) {
    aleatorio(lote)
    bytesLeidos += lote.length
    for (let indice = 0; indice < lote.length; indice++) {
      if (aceptados.length === longitud) break
      const byte = lote[indice]
      if (byte >= LIMITE_SESGO) continue
      aceptados.push(QR_ALFABETO[byte % QR_ALFABETO.length])
    }
  }
  let semilla = 0
  while (aceptados.length < longitud) {
    aceptados.push(QR_ALFABETO[semilla % QR_ALFABETO.length])
    semilla += 7
  }
  return aceptados.join("")
}

function fuenteDe(opciones?: { aleatorio?: FuenteAleatoria }): FuenteAleatoria {
  return (
    opciones?.aleatorio ??
    ((destino: Uint8Array) => globalThis.crypto.getRandomValues(destino))
  )
}

/** Token opaco del QR del reloj: 12 caracteres uniformes del alfabeto. */
export function generarTokenReloj(
  opciones: { aleatorio?: FuenteAleatoria } = {}
): string {
  return sortearSimbolos(RELOJ_TOKEN_LONGITUD, fuenteDe(opciones))
}

/** Código de soporte de un punto de acceso: 6 caracteres uniformes. */
export function generarCodigoPunto(
  opciones: { aleatorio?: FuenteAleatoria } = {}
): string {
  return sortearSimbolos(RELOJ_CODIGO_PUNTO_LONGITUD, fuenteDe(opciones))
}

/** ¿La cadena tiene la forma exacta de un token del reloj? */
export function esTokenReloj(cadena: string): boolean {
  if (typeof cadena !== "string" || cadena.length !== RELOJ_TOKEN_LONGITUD) {
    return false
  }
  for (const caracter of cadena) {
    if (!QR_ALFABETO.includes(caracter)) return false
  }
  return true
}

/** ¿La cadena tiene la forma exacta del código de soporte de un punto? */
export function esCodigoPunto(cadena: string): boolean {
  if (
    typeof cadena !== "string" ||
    cadena.length !== RELOJ_CODIGO_PUNTO_LONGITUD
  ) {
    return false
  }
  for (const caracter of cadena) {
    if (!QR_ALFABETO.includes(caracter)) return false
  }
  return true
}

export type ContenidoQr = "reloj" | "generador" | "ajeno"

/**
 * Clasifica el contenido decodificado de un QR fotografiado: 12 base62 →
 * reloj; el contrato del generador (8 con mayúscula y minúscula) → generador;
 * cualquier otra cosa → ajeno.
 */
export function clasificarContenidoQr(contenido: string | null): ContenidoQr {
  if (contenido === null) return "ajeno"
  if (esTokenReloj(contenido)) return "reloj"
  if (esCadenaValida(contenido)) return "generador"
  return "ajeno"
}

/* ---------------------- enteros deterministas (canon de hash) -------------- */

/**
 * Redondeo a entero MEDIO HACIA ARRIBA: `Math.floor(x + 0.5)` — el mismo
 * cálculo `floor(x + 0.5)` de PostgreSQL. La cadena de integridad se
 * calcula en TypeScript (insertar/verificar) y en SQL (backfill) sobre los
 * MISMOS enteros: `round(float8)` de PG rompe empates a la par (2.5 → 2) y
 * `Math.round` de JS hacia arriba (2.5 → 3), así que ni uno ni otro sirve
 * de puente; `floor(x + 0.5)` es bit-exact idéntico en los dos motores.
 *
 * CONSERVADAS a propósito (las importa `cadena.ts` para el canon del hash):
 * cambiarlas rompería la verificación del historial.
 */
export function redondearEntero(valor: number): number {
  return Math.floor(valor + 0.5)
}

/** Micro-grados exactos de una coordenada (redondeo determinista). */
export function microGrados(valor: number): number {
  return redondearEntero(valor * 1e6)
}

/** Centésimas de metro exactas de una altitud (redondeo determinista). */
export function centesimasAltitud(valor: number): number {
  return redondearEntero(valor * 100)
}

/* --------------------------------- folio ---------------------------------- */

/** Folio visible de un registro: 8 caracteres del id sin guiones. */
export function folioCorto(id: string): string {
  const limpio = String(id ?? "").replace(/-/g, "").toUpperCase()
  return limpio.slice(0, 8) || "--------"
}

/* ------------------------------- fechas CDMX ------------------------------ */

const FECHA_CDMX_FMT = new Intl.DateTimeFormat("es-MX", {
  timeZone: RELOJ_TZ,
  day: "2-digit",
  month: "short",
  year: "numeric",
})

const HORA_CDMX_FMT = new Intl.DateTimeFormat("es-MX", {
  timeZone: RELOJ_TZ,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
})

const FECHA_HORA_CDMX_FMT = new Intl.DateTimeFormat("es-MX", {
  timeZone: RELOJ_TZ,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})

/** Fecha (día) determinista en hora de CDMX. */
export function fechaCdmx(iso: string): string {
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return "—"
  return FECHA_CDMX_FMT.format(fecha)
}

/** Hora determinista en hora de CDMX. */
export function horaCdmx(iso: string): string {
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return "—"
  return HORA_CDMX_FMT.format(fecha)
}

/** Fecha y hora deterministas en hora de CDMX (textos al trabajador/PDF). */
export function fechaHoraCdmx(iso: string): string {
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return "—"
  return FECHA_HORA_CDMX_FMT.format(fecha)
}

/** Forma `YYYY-MM-DD`. */
export function esDiaIso(valor: unknown): valor is string {
  return (
    typeof valor === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(valor) &&
    !Number.isNaN(Date.parse(`${valor}T00:00:00Z`))
  )
}

/** Offset en minutos de `tz` para el instante dado (vía Intl, sin libs). */
function tzOffsetMinutes(fecha: Date, tz: string): number {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(fecha)
  const valor = (tipo: string): number =>
    Number(partes.find((parte) => parte.type === tipo)?.value ?? "0")
  const comoUtc = Date.UTC(
    valor("year"),
    valor("month") - 1,
    valor("day"),
    valor("hour") % 24,
    valor("minute"),
    valor("second")
  )
  return Math.round((comoUtc - fecha.getTime()) / 60_000)
}

function diaSiguiente(dia: string): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10)
}

/** Rango absoluto [inicio, fin) del día `dia` en CDMX. */
export function rangoDiaCdmx(dia: string): { desdeIso: string; hastaIso: string } {
  const diaSig = diaSiguiente(dia)
  const inicioBase = Date.parse(`${dia}T00:00:00Z`)
  const finBase = Date.parse(`${diaSig}T00:00:00Z`)
  const inicioOffset = tzOffsetMinutes(new Date(inicioBase), RELOJ_TZ)
  const finOffset = tzOffsetMinutes(new Date(finBase), RELOJ_TZ)
  // Medianoche local en UTC absoluto: local = UTC + offset.
  const inicioMs = inicioBase - inicioOffset * 60_000
  const finMs = finBase - finOffset * 60_000
  const iso = (ms: number, offsetMin: number): string => {
    // La PARED del reloj en ese instante (ms + offset) se imprime tal cual,
    // con el offset de la zona al final.
    const pared = new Date(ms + offsetMin * 60_000)
    const signo = offsetMin < 0 ? "-" : "+"
    const absoluto = Math.abs(offsetMin)
    const hh = String(Math.floor(absoluto / 60)).padStart(2, "0")
    const mm = String(absoluto % 60).padStart(2, "0")
    return `${pared.toISOString().slice(0, 23)}${signo}${hh}:${mm}`
  }
  return {
    desdeIso: iso(inicioMs, inicioOffset),
    hastaIso: iso(finMs, finOffset),
  }
}

/** Hoy en CDMX como `YYYY-MM-DD` (el reloj del servidor puede ir en UTC). */
export function diaCdmxHoy(): string {
  const ahora = new Date()
  const offsetMin = tzOffsetMinutes(ahora, RELOJ_TZ)
  return new Date(ahora.getTime() + offsetMin * 60_000).toISOString().slice(0, 10)
}

/* ------------------------- filtros de la bitácora ------------------------- */

export interface FiltrosBitacoraNormalizados {
  nombre: string | null
  /** Inicio absoluto (ISO) del día `desde` en CDMX, inclusive. */
  desdeIso: string | null
  /** Fin absoluto (ISO) del día `hasta` en CDMX, exclusivo. */
  hastaIso: string | null
  puntoId: string | null
  metodo: MetodoRegistro | null
  /** Solo filas CON anomalías registradas (filtro «Con anomalías»). */
  soloAnomalias: boolean
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ResultadoFiltros =
  | { ok: true; filtros: FiltrosBitacoraNormalizados }
  | { ok: false; error: string }

/**
 * Normaliza los filtros de la bitácora. Fechas como día CDMX (`YYYY-MM-DD`),
 * rangos validados (desde ≤ hasta); «all» o vacío = sin filtro; nombre con
 * menos de 2 caracteres = sin filtro (misma convención de búsqueda de la
 * casa). Fail-closed ante fechas o método desconocidos.
 */
export function normalizarFiltrosBitacora(raw: {
  nombre?: unknown
  desde?: unknown
  hasta?: unknown
  punto?: unknown
  metodo?: unknown
  soloAnomalias?: unknown
}): ResultadoFiltros {
  const texto = (valor: unknown): string =>
    typeof valor === "string" ? valor.trim() : ""

  let nombre = texto(raw.nombre)
  if (nombre.length < 2) nombre = ""

  let desde: string | null = null
  let hasta: string | null = null
  const desdeCrudo = texto(raw.desde)
  const hastaCrudo = texto(raw.hasta)
  if (desdeCrudo.length > 0 && desdeCrudo !== "all") {
    if (!esDiaIso(desdeCrudo)) {
      return { ok: false, error: "La fecha inicial no es válida (usa YYYY-MM-DD)." }
    }
    desde = desdeCrudo
  }
  if (hastaCrudo.length > 0 && hastaCrudo !== "all") {
    if (!esDiaIso(hastaCrudo)) {
      return { ok: false, error: "La fecha final no es válida (usa YYYY-MM-DD)." }
    }
    hasta = hastaCrudo
  }
  if (desde !== null && hasta !== null && desde > hasta) {
    return { ok: false, error: "El periodo está invertido: la fecha inicial es posterior a la final." }
  }

  let puntoId: string | null = null
  const puntoCrudo = texto(raw.punto)
  if (puntoCrudo.length > 0 && puntoCrudo !== "all") {
    if (!UUID_RE.test(puntoCrudo)) {
      return { ok: false, error: "El punto de acceso indicado no es válido." }
    }
    puntoId = puntoCrudo.toLowerCase()
  }

  let metodo: MetodoRegistro | null = null
  const metodoCrudo = texto(raw.metodo)
  if (metodoCrudo.length > 0 && metodoCrudo !== "all") {
    if (
      metodoCrudo !== "qr" &&
      metodoCrudo !== "ubicacion" &&
      metodoCrudo !== "manual" &&
      metodoCrudo !== "kiosco"
    ) {
      return {
        ok: false,
        error: "El método indicado no es válido (qr, ubicacion, manual o kiosco).",
      }
    }
    metodo = metodoCrudo
  }

  return {
    ok: true,
    filtros: {
      nombre: nombre.length >= 2 ? nombre : null,
      desdeIso: desde === null ? null : rangoDiaCdmx(desde).desdeIso,
      hastaIso: hasta === null ? null : rangoDiaCdmx(hasta).hastaIso,
      puntoId,
      metodo,
      soloAnomalias: raw.soloAnomalias === true || raw.soloAnomalias === "1",
    },
  }
}

/* ------------------------------- validación ------------------------------- */

export interface PuntoInputValido {
  nombre: string
  /** null = sin coordenadas: solo el QR registra (la ubicación sola no). */
  lat: number | null
  lng: number | null
  radioM: number
  activo: boolean
}

export type ResultadoPunto =
  | { ok: true; punto: PuntoInputValido }
  | { ok: false; code: string; error: string }

/**
 * Valida la forma de un punto de acceso LITE: nombre 1–80 y coordenadas
 * OPCIONALES (si viene una, debe venir la otra; en rango y nunca el
 * marcador (0,0) — con coordenadas la ubicación en vivo sola también
 * registra; sin ellas solo el QR). `radioM` entero entre 10 y 5000
 * (default 150). `activo` booleano (default true).
 */
export function validarPuntoInput(raw: {
  nombre?: unknown
  lat?: unknown
  lng?: unknown
  radioM?: unknown
  activo?: unknown
}): ResultadoPunto {
  const nombre =
    typeof raw.nombre === "string" ? raw.nombre.replace(/\s+/g, " ").trim() : ""
  if (nombre.length < 1) {
    return { ok: false, code: "nombre_requerido", error: "El nombre del punto de acceso es obligatorio." }
  }
  if (nombre.length > RELOJ_NOMBRE_MAX) {
    return {
      ok: false,
      code: "nombre_largo",
      error: `El nombre no puede exceder ${RELOJ_NOMBRE_MAX} caracteres.`,
    }
  }
  const numero = (valor: unknown): number | null =>
    typeof valor === "number" && Number.isFinite(valor) ? valor : null
  const lat = numero(raw.lat)
  const lng = numero(raw.lng)
  if (lat === null || lng === null) {
    if (lat !== null || lng !== null) {
      return {
        ok: false,
        code: "coordenadas_incompletas",
        error: "Las coordenadas deben incluir latitud y longitud.",
      }
    }
  } else {
    if (lat < -90 || lat > 90) {
      return { ok: false, code: "lat_invalida", error: "La latitud está fuera de rango (-90 a 90)." }
    }
    if (lng < -180 || lng > 180) {
      return { ok: false, code: "lng_invalido", error: "La longitud está fuera de rango (-180 a 180)." }
    }
    if (lat === 0 && lng === 0) {
      return {
        ok: false,
        code: "coordenadas_invalidas",
        error: "Las coordenadas (0, 0) no son una ubicación real; revisa el enlace de Google Maps.",
      }
    }
  }
  const radioCrudo = raw.radioM === undefined ? RELOJ_RADIO_DEFAULT_M : raw.radioM
  const radio =
    typeof radioCrudo === "number" && Number.isFinite(radioCrudo) ? radioCrudo : null
  if (radio === null || !Number.isInteger(radio)) {
    return {
      ok: false,
      code: "radio_invalido",
      error: `El radio debe ser un número entero de metros entre ${RELOJ_RADIO_MIN_M} y ${RELOJ_RADIO_MAX_M}.`,
    }
  }
  if (radio < RELOJ_RADIO_MIN_M || radio > RELOJ_RADIO_MAX_M) {
    return {
      ok: false,
      code: "radio_invalido",
      error: `El radio debe estar entre ${RELOJ_RADIO_MIN_M} y ${RELOJ_RADIO_MAX_M} metros.`,
    }
  }
  const activo = raw.activo === undefined ? true : raw.activo === true
  return { ok: true, punto: { nombre, lat, lng, radioM: radio, activo } }
}

/* ------------------------------- geocerca --------------------------------- */

const RADIO_TIERRA_M = 6_371_000

/**
 * Distancia haversine entre dos coordenadas en METROS ENTEROS (misma
 * pareja = 0). La redondez a metros es la unidad natural del registro:
 * la bitácora y los textos del bot citan «a N m».
 */
export function distanciaMetros(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const aRad = Math.PI / 180
  const dLat = (lat2 - lat1) * aRad
  const dLng = (lng2 - lng1) * aRad
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h =
    sinLat * sinLat +
    Math.cos(lat1 * aRad) * Math.cos(lat2 * aRad) * sinLng * sinLng
  const metros = 2 * RADIO_TIERRA_M * Math.asin(Math.min(1, Math.sqrt(h)))
  return Math.round(metros)
}

export interface ResultadoGeocerca {
  ok: boolean
  distanciaM: number
  /** radioM + precisión del GPS topada a RELOJ_PRECISION_TOPE_M. */
  toleranciaM: number
  /** GPS con más de RELOJ_PRECISION_BAJA_M de margen (informativo). */
  precisionBaja: boolean
}

/**
 * Evalúa la geocerca de un punto: el registro pasa si la distancia del
 * trabajador cabe en `radioM + min(precisionM ?? 0, RELOJ_PRECISION_TOPE_M)`.
 * La precisión del GPS suma tolerancia (bajo techo el punto puede flotar)
 * con un tope duro para que un GPS pésimo no valide un lugar lejano;
 * `precisionBaja` es solo informativa, jamás rechaza.
 */
export function evaluarGeocerca(input: {
  distanciaM: number
  radioM: number
  precisionM?: number | null
}): ResultadoGeocerca {
  const precision =
    typeof input.precisionM === "number" && Number.isFinite(input.precisionM) && input.precisionM > 0
      ? input.precisionM
      : 0
  const toleranciaM = input.radioM + Math.min(precision, RELOJ_PRECISION_TOPE_M)
  return {
    ok: input.distanciaM <= toleranciaM,
    distanciaM: input.distanciaM,
    toleranciaM,
    precisionBaja: precision > RELOJ_PRECISION_BAJA_M,
  }
}

/* -------------- elección de punto cercano (ubicación sola) ---------------- */

/**
 * Punto candidato al registro por UBICACIÓN SOLA: activo y CON coordenadas
 * (la ubicación sola solo aplica a puntos con ubicación configurada).
 */
export interface PuntoCandidato {
  id: string
  nombre: string
  lat: number | null
  lng: number | null
  radioM: number
  activo: boolean
}

/** Punto elegido con la distancia medida al trabajador. */
export interface PuntoElegido<T extends PuntoCandidato = PuntoCandidato> {
  punto: T
  distanciaM: number
}

/** Resumen del punto más cercano para los textos al trabajador. */
export interface PuntoCercanoInfo {
  nombre: string
  distanciaM: number
  radioM: number
}

function ordenCercania(a: { distanciaM: number; radioM: number; nombre: string }, b: { distanciaM: number; radioM: number; nombre: string }): number {
  if (a.distanciaM !== b.distanciaM) return a.distanciaM - b.distanciaM
  if (a.radioM !== b.radioM) return a.radioM - b.radioM
  return a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" })
}

/**
 * Elige el punto ACTIVO cuyo radio (más la tolerancia del GPS) contiene al
 * trabajador: solo candidatos válidos, dentro de `evaluarGeocerca` y
 * desempate determinista (distancia → radio → nombre). Null si ninguno.
 */
export function elegirPuntoCercano<T extends PuntoCandidato>(
  puntos: readonly T[],
  lat: number,
  lng: number,
  precisionM?: number | null
): PuntoElegido<T> | null {
  let mejor: PuntoElegido<T> | null = null
  for (const punto of puntos) {
    if (!punto.activo) continue
    if (punto.lat === null || punto.lng === null) continue
    const distanciaM = distanciaMetros(lat, lng, punto.lat, punto.lng)
    if (!evaluarGeocerca({ distanciaM, radioM: punto.radioM, precisionM }).ok) {
      continue
    }
    if (
      mejor === null ||
      ordenCercania(
        { distanciaM, radioM: punto.radioM, nombre: punto.nombre },
        { distanciaM: mejor.distanciaM, radioM: mejor.punto.radioM, nombre: mejor.punto.nombre }
      ) < 0
    ) {
      mejor = { punto, distanciaM }
    }
  }
  return mejor
}

/**
 * El punto activo con coordenadas más cercano al trabajador (SIN evaluar el
 * radio): alimenta el texto «no estás cerca de ningún punto».
 */
export function puntoMasCercano(
  puntos: readonly PuntoCandidato[],
  lat: number,
  lng: number
): PuntoCercanoInfo | null {
  let mejor: { info: PuntoCercanoInfo; orden: { distanciaM: number; radioM: number; nombre: string } } | null = null
  for (const punto of puntos) {
    if (!punto.activo) continue
    if (punto.lat === null || punto.lng === null) continue
    const distanciaM = distanciaMetros(lat, lng, punto.lat, punto.lng)
    const orden = { distanciaM, radioM: punto.radioM, nombre: punto.nombre }
    if (mejor === null || ordenCercania(orden, mejor.orden) < 0) {
      mejor = {
        orden,
        info: { nombre: punto.nombre, distanciaM, radioM: punto.radioM },
      }
    }
  }
  return mejor?.info ?? null
}

export type ResultadoMotivo =
  | { ok: true; motivo: string }
  | { ok: false; code: string; error: string }

/**
 * Motivo del registro MANUAL del propietario: obligatorio, 1–200 caracteres
 * (el CHECK de la base compara `char_length(btrim(...))`, misma regla aquí).
 */
export function validarMotivoManual(raw: unknown): ResultadoMotivo {
  const motivo = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : ""
  if (motivo.length < 1) {
    return {
      ok: false,
      code: "motivo_requerido",
      error: "Escribe el motivo del registro manual (obligatorio).",
    }
  }
  if (motivo.length > 200) {
    return {
      ok: false,
      code: "motivo_largo",
      error: "El motivo no puede exceder 200 caracteres.",
    }
  }
  return { ok: true, motivo }
}

/* --------------------------------- textos --------------------------------- */

/** Enlace a Google Maps con coordenadas a 6 decimales. */
export function enlaceMapaReloj(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`
}

/** Nombre visible del trabajador: pushName → perfil → «Sin nombre». */
export function nombreVisibleReloj(input: {
  pushName?: string | null
  nombrePerfil?: string | null
}): string {
  const push = typeof input.pushName === "string" ? input.pushName.trim() : ""
  if (push.length > 0) return push
  const perfil =
    typeof input.nombrePerfil === "string" ? input.nombrePerfil.trim() : ""
  if (perfil.length > 0) return perfil
  return RELOJ_NOMBRE_SIN_RESERVA
}

export function metodoEtiqueta(metodo: MetodoRegistro): string {
  return metodo === "qr"
    ? "QR"
    : metodo === "manual"
      ? "Manual"
      : metodo === "kiosco"
        ? "Kiosco"
        : "Ubicación"
}

/** Texto de confirmación de un registro por QR (sin aviso CANCELAR). */
export function textoRegistroQr(input: {
  nombre: string
  punto: string
  fechaIso: string
  folio: string
  distanciaM?: number | null
}): string {
  const distancia =
    typeof input.distanciaM === "number" && Number.isFinite(input.distanciaM)
      ? ` a ${Math.round(input.distanciaM)} m del punto`
      : ""
  return `Registro de acceso: ${input.nombre} en ${input.punto}${distancia} — ${fechaHoraCdmx(input.fechaIso)}. Folio ${input.folio}.`
}

/** El código fotografiado ya venció (el QR de la pantalla rotó hace más de 5 min). */
export const TEXTO_TOKEN_VENCIDO =
  "El código ya no está vigente. Pide que actualicen el QR de la pantalla del punto de acceso e inténtalo de nuevo."

/** El código alcanzó su tope de registros (20 trabajadores distintos). */
export const TEXTO_TOKEN_AGOTADO =
  "Este código ya alcanzó su límite de registros. Pide que actualicen el QR de la pantalla del punto de acceso."

/** El mismo teléfono ya registró con este código: idempotente. */
export const TEXTO_YA_REGISTRADO =
  "Ya habías registrado tu acceso con este código. No es necesario volver a enviarlo."

/** El teléfono registró hace menos de un minuto. */
export const TEXTO_MUY_PRONTO =
  "Acabas de registrar tu acceso. Espera un minuto antes de registrar de nuevo."

/** Token de forma válida que no existe para este tenant (otro negocio o falso). */
export const TEXTO_QR_AJENO =
  "No reconocí ese código QR. Acércate a la pantalla del punto de acceso y fotografía su código actual."

/** El punto de acceso del código fue desactivado. */
export const TEXTO_PUNTO_INACTIVO =
  "El punto de acceso de este código está desactivado. Consulta con el encargado del negocio."

/**
 * La ubicación estática (pin elegido en el mapa) no cuenta como registro:
 * el trabajador comparte su UBICACIÓN EN TIEMPO REAL o fotografía el QR.
 *
 * OJO: SIN consumidor en el flujo desde Lite — la ubicación estática
 * responde la confirmación genérica + `textoPistaRegistro()` (el pendiente
 * del doble factor que lo usaba fue retirado). Texto conservado a propósito
 * por el plan Lite (el plan lo mantiene como texto único): no re-cablearlo
 * creyendo que sigue siendo el mensaje dedicado de la ubicación estática.
 */
export function textoUbicacionEstatica(): string {
  return "Esa ubicación estática no me sirve para registrar tu acceso (se puede elegir cualquier punto del mapa). Comparte tu UBICACIÓN EN TIEMPO REAL (Adjuntar → Ubicación → Compartir ubicación en tiempo real) o fotografía el QR del punto de acceso: con cualquiera de las dos registro tu acceso."
}

/**
 * Ubicación en vivo sin punto cercano dentro del radio: con el punto más
 * cercano se dice a qué distancia quedó y qué se espera (distancia → radio);
 * sin candidatos, guía genérica.
 */
export function textoSinPuntoCercano(cercano: PuntoCercanoInfo | null): string {
  if (!cercano) {
    return "Registré tu ubicación, pero no encontré un punto de acceso cercano habilitado para registrar con ubicación. Acércate al punto y fotografía su QR para registrar tu acceso."
  }
  return `Registré tu ubicación, pero estás a ${Math.round(cercano.distanciaM)} m de ${cercano.nombre} y su radio es de ${Math.round(cercano.radioM)} m. Acércate al punto para registrar con tu ubicación, o fotografía el QR del punto de acceso.`
}

/**
 * Enfriamiento del registro por ubicación sola: el teléfono ya registró en
 * ese punto por este método hace menos de 2 h. El QR registra al instante.
 */
export function textoEnfriamiento(minutos: number, punto: string): string {
  const plazo = Math.max(1, Math.round(minutos))
  return `Ya registraste tu acceso en ${punto} por ubicación hace poco; este punto vuelve a registrar por ubicación en ${plazo} minuto${plazo === 1 ? "" : "s"}. Para registrar antes, fotografía el QR del punto de acceso.`
}

/**
 * Pista para una ubicación suelta (el QR o la ubicación en vivo dentro del
 * radio registran). Solo se envía si el tenant usa el reloj (≥ 1 punto activo).
 */
export function textoPistaRegistro(): string {
  return "Nota: para registrar tu acceso puedes fotografíar el QR del punto de acceso o compartir tu ubicación en tiempo real estando dentro del radio del punto."
}

/** Confirmación del registro MANUAL del propietario (casos sin GPS). */
export const TEXTO_REGISTRO_MANUAL =
  "Acceso registrado manualmente por el encargado del negocio."

/** Aviso honesto cuando falla la persistencia (jamás decir que quedó). */
export const TEXTO_ERROR_REGISTRO =
  "No pude registrar tu acceso en este momento. Inténtalo de nuevo en unos minutos."

/* ----------------------------- filas y avisos ----------------------------- */

/** Fila de la bitácora (forma serializable para UI y PDF). */
export interface FilaBitacora {
  id: string
  folio: string
  metodo: MetodoRegistro
  metodoEtiqueta: string
  registradoAt: string
  fechaCdmx: string
  horaCdmx: string
  usuario: string
  username: string | null
  telefono: string
  telefonoVisible: string
  puntoId: string | null
  puntoNombre: string | null
  puntoCodigo: string | null
  lat: number | null
  lng: number | null
  /** De dónde salen las coordenadas mostradas. */
  origenCoordenadas: "punto" | "trabajador" | null
  enlaceMapa: string | null
  precisionM: number | null
  /** Distancia del trabajador al punto (registros QR con geocerca). */
  distanciaM: number | null
  /** Radio del punto aplicado al registrar (geocerca). */
  radioAplicadoM: number | null
  /** Hay distancia y radio y la distancia excede el radio (evidencia simple). */
  fueraDeRadio: boolean
  /** Motivo capturado por el propietario en el registro manual. */
  motivoManual: string | null
  qrEmitidoAt: string | null
  /** Nivel de validación con que se registró (null = histórico). */
  nivel: NivelRegistro | null
  /** Anomalías marcadas por el modo blindado RETIRADO (filas históricas). */
  anomalias: string[]
  /** Hash de la cadena de integridad (64 hex; se muestra recortado). */
  hash: string | null
  /** País de la IP al registrar (cabeceras de Cloudflare; null sin ellas). */
  ipPais: string | null
  /** Distancia IP↔GPS medida al registrar (metros; null sin cabeceras). */
  ipDistanciaM: number | null
  /** Altitud del GPS del navegador al registrar (metros; null sin ella). */
  altitudM: number | null
}

/** Forma cruda que entrega el SELECT del repositorio. */
export interface FilaBitacoraCruda {
  id: string
  metodo: MetodoRegistro
  registrado_at: Date | string
  user_id: string
  username?: string | null
  phone: string
  push_name?: string | null
  punto_id?: string | null
  punto_nombre?: string | null
  punto_codigo?: string | null
  lat?: number | string | null
  lng?: number | string | null
  precision_m?: number | string | null
  distancia_m?: number | string | null
  radio_aplicado_m?: number | string | null
  motivo_manual?: string | null
  qr_emitido_at?: Date | string | null
  nivel?: string | null
  anomalias?: unknown
  hash?: string | null
  ip_pais?: string | null
  ip_distancia_m?: number | string | null
  altitud_m?: number | string | null
}

function metodoDe(row: Pick<FilaBitacoraCruda, "metodo">): MetodoRegistro {
  return row.metodo === "ubicacion" ||
    row.metodo === "manual" ||
    row.metodo === "kiosco"
    ? row.metodo
    : "qr"
}

function nivelDe(row: Pick<FilaBitacoraCruda, "nivel">): NivelRegistro | null {
  const nivel = typeof row.nivel === "string" ? row.nivel : null
  return nivel === "simple" ||
    nivel === "doble" ||
    nivel === "blindado" ||
    nivel === "kiosco"
    ? nivel
    : null
}

/** Anomalías guardadas como text[]; tolera jsonb y arreglo directo. */
function anomaliasDe(valor: unknown): string[] {
  if (!Array.isArray(valor)) return []
  return valor
    .filter((item): item is string => typeof item === "string")
    .slice(0, 12)
}

/** Mapea una fila cruda a la forma de UI/PDF (fuente única del formato). */
export function filaBitacoraDe(row: FilaBitacoraCruda): FilaBitacora {
  const lat =
    row.lat === null || row.lat === undefined ? null : Number(row.lat)
  const lng =
    row.lng === null || row.lng === undefined ? null : Number(row.lng)
  const registradoAt = new Date(row.registrado_at).toISOString()
  const coordsValidas =
    lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)
  const nombre = nombreVisibleReloj({ pushName: row.push_name ?? null })
  const username =
    typeof row.username === "string" && row.username.length > 0
      ? row.username
      : null
  const metodo = metodoDe(row)
  const distanciaM =
    row.distancia_m === null || row.distancia_m === undefined
      ? null
      : Number(row.distancia_m)
  const radioAplicadoM =
    row.radio_aplicado_m === null || row.radio_aplicado_m === undefined
      ? null
      : Number(row.radio_aplicado_m)
  return {
    id: String(row.id),
    folio: folioCorto(String(row.id)),
    metodo,
    metodoEtiqueta: metodoEtiqueta(metodo),
    registradoAt,
    fechaCdmx: fechaCdmx(registradoAt),
    horaCdmx: horaCdmx(registradoAt),
    usuario: nombre,
    username,
    telefono: String(row.phone),
    telefonoVisible: `+${String(row.phone).replace(/\D+/g, "")}`,
    puntoId: row.punto_id == null ? null : String(row.punto_id),
    puntoNombre:
      typeof row.punto_nombre === "string" && row.punto_nombre.length > 0
        ? row.punto_nombre
        : null,
    puntoCodigo:
      typeof row.punto_codigo === "string" && row.punto_codigo.length > 0
        ? row.punto_codigo
        : null,
    lat: coordsValidas ? lat : null,
    lng: coordsValidas ? lng : null,
    // Con distancia medida, las coordenadas son SIEMPRE del trabajador; los
    // registros QR de la era sin geocerca conservan las del punto.
    origenCoordenadas: coordsValidas
      ? distanciaM !== null || metodo !== "qr"
        ? "trabajador"
        : "punto"
      : null,
    enlaceMapa: coordsValidas ? enlaceMapaReloj(lat as number, lng as number) : null,
    precisionM:
      row.precision_m === null || row.precision_m === undefined
        ? null
        : Number(row.precision_m),
    distanciaM:
      distanciaM !== null && Number.isFinite(distanciaM) ? distanciaM : null,
    radioAplicadoM:
      radioAplicadoM !== null && Number.isFinite(radioAplicadoM)
        ? radioAplicadoM
        : null,
    fueraDeRadio:
      distanciaM !== null &&
      Number.isFinite(distanciaM) &&
      radioAplicadoM !== null &&
      Number.isFinite(radioAplicadoM) &&
      distanciaM > radioAplicadoM,
    motivoManual:
      typeof row.motivo_manual === "string" && row.motivo_manual.length > 0
        ? row.motivo_manual
        : null,
    qrEmitidoAt: row.qr_emitido_at
      ? new Date(row.qr_emitido_at).toISOString()
      : null,
    nivel: nivelDe(row),
    anomalias: anomaliasDe(row.anomalias),
    hash:
      typeof row.hash === "string" && /^[0-9a-f]{64}$/.test(row.hash)
        ? row.hash
        : null,
    ipPais:
      typeof row.ip_pais === "string" && row.ip_pais.length > 0
        ? row.ip_pais
        : null,
    ipDistanciaM:
      row.ip_distancia_m === null || row.ip_distancia_m === undefined
        ? null
        : Number(row.ip_distancia_m),
    altitudM:
      row.altitud_m === null || row.altitud_m === undefined
        ? null
        : Number(row.altitud_m),
  }
}

/** Coordenadas etiquetadas para UI/PDF: «(punto de acceso)» / «(trabajador)». */
export function coordenadasEtiqueta(fila: FilaBitacora): string | null {
  if (fila.lat === null || fila.lng === null) return null
  return fila.origenCoordenadas === "punto"
    ? "punto de acceso"
    : "trabajador"
}

/** Aviso de tope cuando la bitácora alcanza el 80 % del cupo del tenant. */
export function avisoTopeRegistros(total: number): string | null {
  if (!Number.isFinite(total) || total < RELOJ_REGISTROS_MAX * RELOJ_AVISO_TOPE_UMBRAL) {
    return null
  }
  return `La bitácora está cerca de su límite (${total.toLocaleString("es-MX")} de ${RELOJ_REGISTROS_MAX.toLocaleString("es-MX")} registros). Los registros más viejos se irán borrando automáticamente; descarga el PDF antes de que se pierdan.`
}

/* --------------------- enlace de Google Maps → coords ---------------------- */

export interface CoordenadasMapa {
  lat: number
  lng: number
  /** De dónde salieron: pin del lugar (!3d/!4d), centro del mapa (@) o parámetro q/ll. */
  fuente: "marcador" | "centro" | "parametro"
}

const NUM_MAPA = "-?[0-9]+(?:\\.[0-9]+)?"

const HOST_GOOGLE_MAPS_RE = /^([a-z0-9-]+\.)*google\.[a-z]{2,6}(\.[a-z]{2,3})?$/

/**
 * ¿El texto tiene forma de enlace de Google Maps (largo o corto)?
 * Fail-closed: cualquier otro texto (una dirección escrita, una URL ajena o
 * un dominio suplantado tipo `maps.app.goo.gl.evil.com`) NO cuenta — el
 * campo pide un enlace compartido de Maps.
 */
export function esEnlaceMapa(valor: string): boolean {
  if (typeof valor !== "string") return false
  const texto = valor.trim()
  if (texto.length === 0 || texto.length > 4_000) return false
  if (!/^https?:\/\//i.test(texto)) return false
  let url: URL
  try {
    url = new URL(texto)
  } catch {
    return false
  }
  const host = url.hostname.toLowerCase()
  const ruta = url.pathname.toLowerCase()
  // Enlaces CORTOS: solo estos dos hosts, id de un solo segmento.
  if (host === "maps.app.goo.gl") {
    return /^\/[A-Za-z0-9_-]+$/.test(url.pathname)
  }
  if (host === "goo.gl") {
    return ruta.startsWith("/maps/")
  }
  // Enlaces LARGOS: host de Google y ruta /maps o coordenadas en la query.
  if (!HOST_GOOGLE_MAPS_RE.test(host)) return false
  const conCoordenadasEnQuery =
    url.searchParams.has("q") ||
    url.searchParams.has("ll") ||
    url.searchParams.has("query") ||
    url.searchParams.has("destination") ||
    url.searchParams.has("center")
  return ruta.startsWith("/maps") || conCoordenadasEnQuery
}

/** ¿Es un enlace CORTO de Maps (maps.app.goo.gl / goo.gl/maps)? Necesita resolución server-side. */
export function esEnlaceCortoMapa(valor: string): boolean {
  if (typeof valor !== "string") return false
  const texto = valor.trim()
  return (
    /^https?:\/\/maps\.app\.goo\.gl\/[A-Za-z0-9_-]+/i.test(texto) ||
    /^https?:\/\/goo\.gl\/maps\/[A-Za-z0-9_-]+/i.test(texto)
  )
}

function coordenadasValidas(lat: unknown, lng: unknown): boolean {
  const la = Number(lat)
  const ln = Number(lng)
  return (
    Number.isFinite(la) &&
    Number.isFinite(ln) &&
    la >= -90 &&
    la <= 90 &&
    ln >= -180 &&
    ln <= 180 &&
    !(la === 0 && ln === 0)
  )
}

/**
 * Extrae lat/lng de un enlace LARGO de Google Maps. Prioridad: el PIN del
 * lugar (`!3dLAT!4dLNG`, exacto al marcador que compartió el usuario) → el
 * centro del mapa (`@LAT,LNG`) → parámetros `q=`/`ll=`/`query=`/`destination=`
 * con forma `lat,lng`. Null si el enlace no trae coordenadas legibles.
 */
export function extraerCoordenadasDeMapa(valor: string): CoordenadasMapa | null {
  if (!esEnlaceMapa(valor)) return null
  const texto = valor.trim()

  const marcador = texto.match(
    new RegExp(`!3d(${NUM_MAPA})!4d(${NUM_MAPA})`)
  )
  if (marcador && coordenadasValidas(marcador[1], marcador[2])) {
    return { lat: Number(marcador[1]), lng: Number(marcador[2]), fuente: "marcador" }
  }

  const centro = texto.match(new RegExp(`@(${NUM_MAPA}),(${NUM_MAPA})`))
  if (centro && coordenadasValidas(centro[1], centro[2])) {
    return { lat: Number(centro[1]), lng: Number(centro[2]), fuente: "centro" }
  }

  // Parámetros de consulta (?q=19.4,-99.1 / ?ll= / ?query= / ?destination=),
  // con la coma codificada (%2C) o literal.
  try {
    const url = new URL(texto)
    for (const clave of ["q", "ll", "query", "destination", "center"]) {
      const bruto = url.searchParams.get(clave)
      if (!bruto) continue
      const valor1 = bruto.trim().replace(/%2C/gi, ",")
      const par = valor1.match(new RegExp(`^(${NUM_MAPA})\\s*,\\s*(${NUM_MAPA})$`))
      if (par && coordenadasValidas(par[1], par[2])) {
        return { lat: Number(par[1]), lng: Number(par[2]), fuente: "parametro" }
      }
    }
  } catch {
    // URL malformada: los intentos por regex de arriba ya corrieron.
  }
  return null
}

/** Guía cuando el enlace de Maps no trae coordenadas legibles. */
export const TEXTO_ENLACE_SIN_COORDENADAS =
  "No pude leer coordenadas de ese enlace. Compártelo de nuevo desde Google Maps (Compartir → Copiar enlace) o escribe la latitud y longitud a mano."

/** Guía cuando el enlace corto no se pudo abrir (red caída). */
export const TEXTO_ENLACE_NO_RESUELTO =
  "No pude abrir el enlace corto en este momento. Pega el enlace largo (Compartir → Copiar enlace en Google Maps) o inténtalo de nuevo."
