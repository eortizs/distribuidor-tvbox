/**
 * Dominio puro del QR de AFILIACIÓN voluntaria (`<negocio>.recompensas.club`):
 * el cliente final escanea el QR del mostrador, cae al chat de WhatsApp del
 * negocio con la solicitud prellenada y queda afiliado al programa de
 * recompensas — su número ES su folio. Complementa la captación por compra
 * (invitación tras pagar una nota) con captación por iniciativa del cliente.
 *
 * Sin imports de runtime salvo los textos compartidos del programa
 * (`src/lib/recompensas.ts`): lo consumen el shortener (`/recompensas/[slug]`),
 * el gateway de WhatsApp y las pruebas Node-directo
 * (`node scripts/test-recompensas-afiliacion.mjs`).
 */

import {
  textoBienvenidaLealtadV2,
  textoSaldoRecompensas,
} from "./recompensas.ts"

/** Versión del alta voluntaria por QR (trazabilidad de la fila). */
export const AFILIACION_VERSION = "v2-qr"

/**
 * Puntuación de oración. Dentro del nombre del negocio significa que el
 * mensaje CONTINÚA después de la frase: el parser lo rechaza (fail-closed) y
 * por eso la solicitud prellenada la quita — las dos piezas comparten la
 * regla para que todo nombre de catálogo recorra el circuito completo.
 */
const PUNTUACION_ORACION_SRC = "[,;:!?¡¿.]"
/** Todas las apariciones: para limpiar el nombre que viaja en la frase. */
const PUNTUACION_ORACION_TODAS_RE = new RegExp(PUNTUACION_ORACION_SRC, "gu")
/** Una sola: para el `test` del parser (un regex con `g` es con estado). */
const PUNTUACION_ORACION_RE = new RegExp(PUNTUACION_ORACION_SRC, "u")

/** Tope del nombre que el parser acepta dentro de la frase. */
const NOMBRE_FRASE_MAX = 80

/**
 * Solicitud prellenada que abre el QR de afiliación: la frase CERRADA que el
 * canal reconoce. El nombre del negocio lo inserta el shortener con el
 * nombre real del tenant (1–80 caracteres libres) y viaja SIN puntuación de
 * oración: con ella el parser rechazaría el mensaje que el propio sistema
 * prellenó y el QR de «Abarrotes Lupita, S.A.» jamás afiliaría.
 */
export function textoSolicitudAfiliacion(negocio: string): string {
  const base = negocio
    .replace(PUNTUACION_ORACION_TODAS_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
  let nombre = base.slice(0, NOMBRE_FRASE_MAX).trimEnd()
  // El recorte no debe partir un par suplente (encodeURIComponent lanzaría).
  if (nombre.length === NOMBRE_FRASE_MAX && /[\uD800-\uDBFF]$/.test(nombre)) {
    nombre = nombre.slice(0, -1).trimEnd()
  }
  return `Hola, quiero unirme al programa de recompensas de ${nombre || "nuestro negocio"}.`
}

/** Minúsculas sin acentos y espacios colapsados (los teclados móviles). */
function normaliza(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/** Núcleo normalizado de la frase (la variación es el nombre del negocio). */
const FRASE_NUCLEO_RE =
  /^hola[,!¡.]* quiero unirme al programa de recompensas de (.+?)[.!?]*$/

/**
 * Frase CERRADA de afiliación: «Hola, quiero unirme al programa de
 * recompensas de {negocio}.» — tolerante a mayúsculas/minúsculas, acentos y
 * un signo de puntuación final; el nombre del negocio es la ÚNICA variación.
 * Cualquier otra cosa ⇒ null (fail-closed: jamás secuestra un turno libre).
 * Devuelve el texto recibido tal cual (trazabilidad de `answer_text`).
 */
export function parseSolicitudAfiliacion(text: string): string | null {
  const limpio = text.trim()
  if (limpio.length === 0) return null
  const frase = normaliza(limpio)
  if (frase.length > 200) return null
  const match = FRASE_NUCLEO_RE.exec(frase)
  if (!match) return null
  const nombre = (match[1] ?? "").trim()
  // El nombre es lo único variable: sin él (o vacío/puro símbolo) no calza;
  // con puntuación de oración adentro (continuación) tampoco — fail-closed.
  if (
    nombre.length === 0 ||
    nombre.length > NOMBRE_FRASE_MAX ||
    !/[\p{L}\p{N}]/u.test(nombre) ||
    PUNTUACION_ORACION_RE.test(nombre)
  ) {
    return null
  }
  return limpio
}

/**
 * Enlace `wa.me` del QR de afiliación: abre el chat del negocio con la
 * solicitud prellenada.
 */
export function buildAfiliacionWaLink(input: {
  number: string
  negocio: string
}): string {
  return `https://wa.me/${input.number}?text=${encodeURIComponent(
    textoSolicitudAfiliacion(input.negocio)
  )}`
}

/**
 * Bienvenida de la afiliación voluntaria: la MISMA bienvenida v2 del plan de
 * lealtad (fuente única) más la línea con el enlace al Aviso de Privacidad
 * del programa (decisión del dueño: la liga viaja en la bienvenida).
 */
export function textoBienvenidaAfiliacion(input: {
  negocio?: string | null
  puntos: number
  mxnPorPunto: number
  programaActivo: boolean
  privacidadUrl: string
}): string {
  const bienvenida = textoBienvenidaLealtadV2({
    negocio: input.negocio,
    puntos: input.puntos,
    mxnPorPunto: input.mxnPorPunto,
    programaActivo: input.programaActivo,
  })
  const privacidad = input.privacidadUrl.trim()
  if (!privacidad) return bienvenida
  return `${bienvenida}\n\nConsulta nuestro *Aviso de Privacidad*: ${privacidad}`
}

/** Respuesta idempotente para quien ya está activo y vuelve a escanear. */
export function textoYaEresMiembro(input: {
  negocio?: string | null
  puntos: number
  mxnPorPunto: number
}): string {
  const negocio = input.negocio?.trim() || "nuestro negocio"
  const saldo = textoSaldoRecompensas({
    puntos: input.puntos,
    mxnPorPunto: input.mxnPorPunto,
    negocio,
  })
  return `Ya estás dentro del *Plan de Lealtad* de ${negocio}. 🎉\n\n${saldo}`
}
