/*
 * Forma del ENLACE PÚBLICO del QR de vinculación de WhatsApp: helpers puros
 * (sin runtime de servidor) que comparten el proxy, las rutas, la página y
 * el registro en memoria (`src/server/whatsapp/pairing-link.ts`).
 */

export const PAIRING_LINK_PATH_PREFIX = "/vincular-whatsapp/"

/** Vigencia del enlace: alcanza para abrirlo en otro dispositivo y escanear. */
export const PAIRING_LINK_TTL_MS = 10 * 60 * 1000

/** Token: base64url de 32 bytes (256 bits, imposible de adivinar). */
const PAIRING_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function isPairingLinkToken(value: string): boolean {
  return PAIRING_LINK_TOKEN_RE.test(value)
}

/**
 * Token de la ruta pública; null si no es la ruta o el segmento no tiene la
 * forma EXACTA (el proxy la valida antes de que Next decodifique el param:
 * un segmento malformado como `/%` lanzaría URIError → 500 en el handler).
 */
export function parsePairingLinkPath(pathname: string): string | null {
  if (!pathname.startsWith(PAIRING_LINK_PATH_PREFIX)) return null
  const token = pathname.slice(PAIRING_LINK_PATH_PREFIX.length)
  return isPairingLinkToken(token) ? token : null
}

export function pairingLinkPath(token: string): string {
  return `${PAIRING_LINK_PATH_PREFIX}${token}`
}

/** Minutos de vigencia restantes del enlace (solo presentación; mínimo 1). */
export function pairingLinkMinutesLeft(expiresAt: number, now = Date.now()): number {
  return Math.max(1, Math.ceil((expiresAt - now) / 60_000))
}

/** `525511122233` → «+52 55 1112 2233»; cualquier otra forma, `+<dígitos>`. */
export function formatWhatsAppDisplay(digits: string): string {
  const match = /^(\d{2})(\d{2})(\d{4})(\d{4})$/.exec(digits)
  return match ? `+${match[1]} ${match[2]} ${match[3]} ${match[4]}` : `+${digits}`
}
