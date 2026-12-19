/**
 * Dominio puro del REGISTRO DE UBICACIÓN ENVIADA POR WHATSAPP: normaliza los
 * campos crudos de Baileys (`locationMessage` / `liveLocationMessage`),
 * construye los textos deterministas del turno/confirmación y el enlace de
 * Google Maps.
 *
 * Sin React y sin imports `@/` para que las pruebas la importen con Node
 * directo (`node scripts/test-wa-ubicacion.mjs`).
 */

/** Tope de longitud del nombre del lugar (columna `nombre`). */
export const UBICACION_NOMBRE_MAX = 120
/** Tope de longitud de la dirección (columna `direccion`). */
export const UBICACION_DIRECCION_MAX = 240
/** Tope de longitud del comentario/caption (columna `comentario`). */
export const UBICACION_COMENTARIO_MAX = 240
/** Tope del pushName guardado (columna `push_name`). */
export const UBICACION_PUSH_NAME_MAX = 80
/** Retención de filas en días (poda automática en el mantenimiento horario). */
export const UBICACION_RETENCION_DIAS = 90
/** Tope de filas por tenant (poda las más viejas). */
export const UBICACIONES_MAX_POR_TENANT = 5_000
/** Filas que devuelve el listado del panel por omisión. */
export const UBICACIONES_LISTA_DEFAULT = 100
/** Tope de filas del listado del panel. */
export const UBICACIONES_LISTA_MAX = 200
/** Últimas ubicaciones propias que devuelve la herramienta del asistente. */
export const UBICACIONES_PROPIAS_TOOL = 5
/**
 * Ventana para reconocer el ÚLTIMO pin estático que WhatsApp manda al
 * detener una ubicación en tiempo real: una estática que llega poco después
 * de la última actualización viva del mismo teléfono es el CIERRE de la
 * sesión. Se registra (dedupe por message_id) pero NO se vuelve a confirmar:
 * responder otra vez contradiría el aviso de «puedes detener el uso
 * compartido, no hacemos ningún otro monitoreo».
 */
export const UBICACION_CIERRE_VENTANA_MS = 120_000

export type TipoUbicacion = "locationMessage" | "liveLocationMessage"

/** Ubicación ya validada y normalizada a partir del mensaje de Baileys. */
export interface UbicacionNormalizada {
  tipo: TipoUbicacion
  enVivo: boolean
  lat: number
  lng: number
  nombre: string | null
  direccion: string | null
  comentario: string | null
  precisionM: number | null
  velocidadMps: number | null
}

/** Forma serializable que viaja a la UI y a la herramienta del asistente. */
export interface UbicacionRegistro {
  id: string
  userId: string
  username: string | null
  phone: string
  pushName: string | null
  lat: number
  lng: number
  nombre: string | null
  direccion: string | null
  comentario: string | null
  precisionM: number | null
  velocidadMps: number | null
  enVivo: boolean
  actualizaciones: number
  createdAt: string
  updatedAt: string
  enlaceMapa: string
}

const CARACTERES_CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const CARACTERES_INVISIBLES =
  /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

/**
 * Limpia y acota un texto de ubicación: quita controles e invisibles, colapsa
 * espacios y trunca por PUNTOS DE CÓDIGO (Array.from) para no partir pares
 * sustitutos (mismo patrón de `normalizePaymentOrderPayerName`). Vacío → null.
 */
export function normalizarTextoUbicacion(
  raw: unknown,
  max: number
): string | null {
  if (typeof raw !== "string") return null
  const limpio = raw
    .replace(CARACTERES_CONTROL, " ")
    .replace(CARACTERES_INVISIBLES, "")
    .replace(/\s+/g, " ")
    .trim()
  if (!limpio) return null
  return Array.from(limpio).slice(0, max).join("").trim() || null
}

function numeroFinito(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null
}

/**
 * Valida y normaliza los campos crudos de un mensaje de ubicación de Baileys.
 * Rechaza coordenadas no finitas, fuera de rango, de tipo no numérico y el
 * marcador `(0, 0)`. `enVivo` es true si el mensaje es `liveLocationMessage`
 * o trae `isLive === true`.
 */
export function parseUbicacion(bruto: unknown): UbicacionNormalizada | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null
  const raw = bruto as Record<string, unknown>
  const lat = numeroFinito(raw.degreesLatitude)
  const lng = numeroFinito(raw.degreesLongitude)
  if (lat === null || lng === null) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  if (lat === 0 && lng === 0) return null

  const mensaje =
    typeof raw.mensaje === "string"
      ? raw.mensaje
      : typeof raw.tipo === "string"
        ? raw.tipo
        : null
  const tipo: TipoUbicacion =
    mensaje === "liveLocationMessage" ? "liveLocationMessage" : "locationMessage"
  const enVivo = tipo === "liveLocationMessage" || raw.isLive === true

  const precisionCruda = numeroFinito(raw.accuracyInMeters)
  const precisionM =
    precisionCruda !== null && precisionCruda >= 0
      ? Math.trunc(precisionCruda)
      : null
  const velocidadCruda = numeroFinito(raw.speedInMps)
  const velocidadMps =
    velocidadCruda !== null && velocidadCruda >= 0 ? velocidadCruda : null

  const comentarioCrudo =
    raw.comment !== undefined && raw.comment !== null ? raw.comment : raw.caption

  return {
    tipo,
    enVivo,
    lat,
    lng,
    nombre: normalizarTextoUbicacion(raw.name, UBICACION_NOMBRE_MAX),
    direccion: normalizarTextoUbicacion(raw.address, UBICACION_DIRECCION_MAX),
    comentario: normalizarTextoUbicacion(
      comentarioCrudo,
      UBICACION_COMENTARIO_MAX
    ),
    precisionM,
    velocidadMps,
  }
}

/** Enlace a Google Maps con latitud/longitud a 6 decimales (punto decimal). */
export function enlaceMapa(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`
}

const FECHA_CDMX_FMT = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})

/** Fecha determinista en hora de Ciudad de México (es-MX). */
export function formatearFechaCdmx(iso: string): string {
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return "—"
  return FECHA_CDMX_FMT.format(fecha)
}

function etiquetaUbicacion(u: UbicacionNormalizada): string | null {
  const partes = [u.nombre, u.direccion].filter(
    (parte): parte is string => typeof parte === "string" && parte.length > 0
  )
  return partes.length > 0 ? partes.join(", ") : null
}

/**
 * Texto del turno del usuario que se persiste en su conversación del
 * asistente (para que el LLM tenga la ubicación de contexto después).
 */
export function textoTurnoUbicacion(
  u: UbicacionNormalizada,
  fechaIso: string
): string {
  const encabezado = u.enVivo
    ? "[Ubicación enviada por el usuario · en tiempo real]"
    : "[Ubicación enviada por el usuario]"
  const partes = [`${u.lat.toFixed(6)}, ${u.lng.toFixed(6)}`]
  const etiqueta = etiquetaUbicacion(u)
  if (etiqueta) partes.push(`«${etiqueta}»`)
  partes.push(enlaceMapa(u.lat, u.lng))
  return `${encabezado} ${formatearFechaCdmx(fechaIso)} · ${partes.join(" — ")}`
}

/**
 * Confirmación fija del servidor (sin LLM) con el enlace de Google Maps. En
 * la PRIMERA recepción de una ubicación en vivo se informa la privacidad del
 * registro: la ubicación solo sirve para registrar la asistencia (con
 * `usaReloj` se menciona ENTRADA o SALIDA; sin el módulo, aviso genérico) y
 * NO hay ningún otro monitoreo — la persona puede detener el uso compartido
 * cuando quiera.
 */
export function textoConfirmacionUbicacion(
  u: UbicacionNormalizada,
  fechaIso: string,
  opciones: { primeraVezEnVivo?: boolean; usaReloj?: boolean } = {}
): string {
  const fecha = formatearFechaCdmx(fechaIso)
  const enlace = enlaceMapa(u.lat, u.lng)
  if (u.enVivo && opciones.primeraVezEnVivo) {
    const privacidad = opciones.usaReloj
      ? "\n\nSolo usamos tu ubicación para registrar tu ENTRADA o SALIDA; no hacemos ningún otro monitoreo y puedes detener el uso compartido cuando termines."
      : "\n\nNo hacemos ningún otro monitoreo con tu ubicación; puedes detener el uso compartido cuando quieras."
    return `Recibí tu ubicación en tiempo real (${fecha}): ${enlace}\n\nLa guardé y la actualizaré mientras sigas compartiéndola; no te avisaré en cada actualización.${privacidad}`
  }
  if (u.enVivo) {
    return `Actualicé tu ubicación en tiempo real (${fecha}): ${enlace}`
  }
  return `Recibí tu ubicación (${fecha}): ${enlace}\n\nQuedó registrada.`
}

/** Guía cuando el mensaje de ubicación no trae coordenadas válidas. */
export const TEXTO_UBICACION_ILEGIBLE =
  "No pude leer la ubicación que enviaste. Compártela de nuevo desde WhatsApp (Adjuntar → Ubicación)."

/** Aviso honesto cuando falla la persistencia (jamás decir que quedó). */
export const TEXTO_UBICACION_ERROR_REGISTRO =
  "No pude registrar tu ubicación en este momento. Inténtalo de nuevo en unos minutos."
