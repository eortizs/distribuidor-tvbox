/**
 * Dominio puro del módulo «Reloj checador» (`/modulos/reloj-checador`):
 * tokens opacos de 12 caracteres para el QR de punto de acceso, clasificación
 * del contenido de un QR fotografiado por WhatsApp (reloj / generador / ajeno),
 * textos deterministas de respuesta al trabajador, filtros de la bitácora y
 * la forma de fila que viaja a la UI y al PDF.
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

/** Vigencia de un token emitido (10 minutos). */
export const RELOJ_VIGENCIA_MS = 600_000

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

export type MetodoRegistro = "qr" | "ubicacion"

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
    if (metodoCrudo !== "qr" && metodoCrudo !== "ubicacion") {
      return { ok: false, error: "El método indicado no es válido (qr o ubicacion)." }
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
    },
  }
}

/* ------------------------------- validación ------------------------------- */

export interface PuntoInputValido {
  nombre: string
  lat: number | null
  lng: number | null
  activo: boolean
}

export type ResultadoPunto =
  | { ok: true; punto: PuntoInputValido }
  | { ok: false; code: string; error: string }

/**
 * Valida la forma de un punto de acceso: nombre 1–80, coordenadas ambas o
 * ninguna y dentro de rango, `activo` booleano (default true).
 */
export function validarPuntoInput(raw: {
  nombre?: unknown
  lat?: unknown
  lng?: unknown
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
  if ((lat === null) !== (lng === null)) {
    return {
      ok: false,
      code: "coordenadas_incompletas",
      error: "Las coordenadas deben incluir latitud y longitud, o ninguna.",
    }
  }
  if (lat !== null && (lat < -90 || lat > 90)) {
    return { ok: false, code: "lat_invalida", error: "La latitud está fuera de rango (-90 a 90)." }
  }
  if (lng !== null && (lng < -180 || lng > 180)) {
    return { ok: false, code: "lng_invalido", error: "La longitud está fuera de rango (-180 a 180)." }
  }
  const activo = raw.activo === undefined ? true : raw.activo === true
  return { ok: true, punto: { nombre, lat, lng, activo } }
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
  return metodo === "qr" ? "QR" : "Ubicación"
}

/** Texto de confirmación de un registro por QR (sin aviso CANCELAR). */
export function textoRegistroQr(input: {
  nombre: string
  punto: string
  fechaIso: string
  folio: string
}): string {
  return `Registro de acceso: ${input.nombre} en ${input.punto} — ${fechaHoraCdmx(input.fechaIso)}. Folio ${input.folio}.`
}

/** Texto de confirmación de un registro por ubicación (sin aviso CANCELAR). */
export function textoRegistroUbicacion(input: {
  nombre: string
  fechaIso: string
  folio: string
}): string {
  return `Registro de acceso por ubicación: ${input.nombre} — ${fechaHoraCdmx(input.fechaIso)}. Folio ${input.folio}.`
}

/** El código fotografiado ya venció (el QR de la pantalla rotó hace más de 10 min). */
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
  qrEmitidoAt: string | null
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
  qr_emitido_at?: Date | string | null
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
  return {
    id: String(row.id),
    folio: folioCorto(String(row.id)),
    metodo: row.metodo === "ubicacion" ? "ubicacion" : "qr",
    metodoEtiqueta: metodoEtiqueta(row.metodo === "ubicacion" ? "ubicacion" : "qr"),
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
    origenCoordenadas: coordsValidas
      ? row.metodo === "qr"
        ? "punto"
        : "trabajador"
      : null,
    enlaceMapa: coordsValidas ? enlaceMapaReloj(lat as number, lng as number) : null,
    precisionM:
      row.precision_m === null || row.precision_m === undefined
        ? null
        : Number(row.precision_m),
    qrEmitidoAt: row.qr_emitido_at
      ? new Date(row.qr_emitido_at).toISOString()
      : null,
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
