/*
 * BAJA POR WHATSAPP: todo mensaje que sale del canal ofrece la salida con la
 * palabra CANCELAR, y quien la escribe deja de recibir los envíos encolados
 * de ese negocio (los envíos directos son respuesta a lo que él mismo pidió).
 * Dominio puro (sin runtime de servidor): lo comparten el gateway, la cola
 * de salida y las pruebas de Node.
 */

export const OPT_OUT_WORD = "CANCELAR"

/** Aviso que viaja en toda salida del canal (texto o caption). */
export const OPT_OUT_NOTICE =
  "Si ya no deseas recibir mensajes nuestros, escribe CANCELAR."

/** Frases cerradas que se leen como baja: la palabra sola y variantes obvias. */
const OPT_OUT_PHRASES = new Set([
  "CANCELAR",
  "CANCELAR MENSAJES",
  "CANCELAR TODO",
  "CANCELAR AVISOS",
  "CANCELAR NOTIFICACIONES",
  "CANCELAR SUSCRIPCION",
])

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "")
    .replace(/\s+/g, " ")
    .toUpperCase()
}

/** ¿El mensaje es una solicitud de baja? (mayúsculas, acentos y puntuación tolerados) */
export function esSolicitudDeBaja(texto: string): boolean {
  return OPT_OUT_PHRASES.has(normalizar(texto))
}

/** Añade el aviso de baja como último párrafo; idempotente y sin tocar vacíos. */
export function conAvisoOptOut(texto: string): string {
  if (texto.trim().length === 0 || texto.includes(OPT_OUT_NOTICE)) return texto
  return `${texto.replace(/\s+$/, "")}\n\n${OPT_OUT_NOTICE}`
}

/**
 * Respuesta en varios mensajes: el aviso va SOLO en el primero. Los
 * siguientes son piezas para copiar y pegar (concepto, CLABE) y viajan solas.
 */
export function conAvisoOptOutEnPrimera(textos: readonly string[]): string[] {
  return textos.map((texto, indice) =>
    indice === 0 ? conAvisoOptOut(texto) : texto
  )
}

/** Confirmación de la baja: sin aviso (acaba de ejercerlo). */
export function textoBajaConfirmada(input: {
  negocio: string | null
  yaEstaba: boolean
}): string {
  const deQuien = input.negocio ? `de ${input.negocio}` : "nuestros"
  if (input.yaEstaba) {
    return `Ya estabas dado de baja: no recibes mensajes ${deQuien} por WhatsApp. Si nos escribes, solo responderemos a lo que nos pidas en ese momento.`
  }
  return `Listo: dejaste de recibir mensajes ${deQuien} por WhatsApp. Ya no te enviaremos avisos, tickets ni promociones. Si nos escribes, solo responderemos a lo que nos pidas en ese momento.`
}
