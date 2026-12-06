/*
 * Plan de LEALTAD — consentimiento por WhatsApp tras el pago de Pedidos.
 * La invitación se engancha a la entrega del ticket de compra de una nota
 * digital pagada (solo `origin='nota'`), la respuesta del pagador
 * (`1`/`2`/`baja`/`stop`) es el consentimiento y el panel la lista en solo
 * lectura. El programa de PUNTOS vive en `src/lib/recompensas.ts`
 * (módulo Recompensas): aquí solo regula el consentimiento de los mensajes.
 *
 * Sin imports de runtime: lo consumen el servicio de lealtad, el gateway de
 * WhatsApp y las pruebas Node-directo (`node scripts/test-lealtad.mjs`).
 */

/** Versión del texto de invitación (trazabilidad de la fila invitada).
 *  v2 (2026-12): la invitación/bienvenida explican el programa de PUNTOS
 *  vigente (Recompensas) y dejan de prometer «pronto». */
export const LEALTAD_INVITACION_VERSION = "v2"

/** Vigencia de la invitación sin responder (días): vencida, silencio. */
export const LEALTAD_INVITACION_TTL_DIAS = 30

/** Estados de un miembro (CHECK de la tabla como respaldo duro). */
export type LealtadStatus =
  | "invited"
  | "active"
  | "declined"
  | "unsubscribed"

export type RespuestaLealtad = "acepta" | "rechaza" | "baja"

/** Minúsculas sin acentos (los bancos y los teclados móviles las quitan). */
function normaliza(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
}

/**
 * Respuesta del pagador a la invitación: SOLO un token aislado. `1`, `si`,
 * `sí` aceptan; `2`, `no` rechazan; `baja`, `stop` dan de baja. Tolerante con
 * espacios y un signo de puntuación final («1.»), estricto con lo demás:
 * «12», «2 tarjetas», «opción 2», «1 2» y cualquier texto libre → null
 * (fail-closed, igual que el menú de pago; nunca se adivina). No se acepta
 * `cancelar`/`cancel`: choca con el interceptor de canje de cupón.
 */
export function parseRespuestaLealtad(text: string): RespuestaLealtad | null {
  const limpio = text.trim()
  if (limpio.length === 0 || /\s/.test(limpio)) return null
  const token = limpio.replace(/^[.,;:!?¡¿"']+/, "").replace(/[.,;:!?¡¿"']+$/, "")
  if (token.length === 0) return null
  switch (normaliza(token)) {
    case "1":
    case "si":
      return "acepta"
    case "2":
    case "no":
      return "rechaza"
    case "baja":
    case "stop":
      return "baja"
    default:
      return null
  }
}

/** ¿La invitación sigue vigente (30 días desde `invitedAt`)? Puro. */
export function invitacionVigente(invitedAt: Date | string, now: Date): boolean {
  const base =
    invitedAt instanceof Date ? invitedAt.getTime() : new Date(invitedAt).getTime()
  if (!Number.isFinite(base)) return false
  return now.getTime() - base < LEALTAD_INVITACION_TTL_DIAS * 24 * 60 * 60 * 1000
}

/* -------------------------------------------------------------------------- */
/*                Textos deterministas del canal (es-MX)                       */
/* -------------------------------------------------------------------------- */

/*
 * Invitación y bienvenida: VIVEN en `src/lib/recompensas.ts`
 * (`textoInvitacionLealtadV2` / `textoBienvenidaLealtadV2`) porque explican
 * la regla del programa de puntos — fuente única, sin copias. Aquí quedan
 * solo los textos que no dependen del programa.
 */

/** Rechazo: la compra queda igual; nunca más se le invita. */
export function textoRechazoLealtad(): string {
  return "Gracias de todos modos. Tu compra quedó registrada como siempre y no te enviaremos mensajes del Plan de Lealtad."
}

/** Baja confirmada (BAJA / STOP). */
export function textoBajaLealtad(): string {
  return "Listo: dimos de baja tu número del Plan de Lealtad. No te enviaremos más mensajes de promociones ni avisos por este medio."
}
