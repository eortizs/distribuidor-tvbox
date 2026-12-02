import { randomBytes } from "node:crypto"

// Import relativo con extensión: las pruebas de Node cargan este módulo directo.
import { PAIRING_LINK_TTL_MS } from "../../lib/whatsapp-pairing-link.ts"

/*
 * Registro en memoria de los ENLACES PÚBLICOS del QR de vinculación
 * (2026-12-02): el dueño que solo tiene a mano el teléfono con el WhatsApp
 * del negocio no puede escanear el QR de su propia pantalla (y WhatsApp
 * Business no ofrece «Vincular con número de teléfono»), así que el módulo
 * emite un enlace de 10 minutos que abre el QR vivo en cualquier otro
 * dispositivo, sin iniciar sesión. Vive en el MISMO proceso que el socket de
 * Baileys (el QR no cruza procesos): se pierde con cada deploy, como el QR.
 *
 * Garantías: token de 256 bits; UN enlace vivo por tenant (emitir otro
 * invalida el anterior); el QR solo se sirve en el host del tenant; sellado
 * «linked»/«revoked» para que la página pública termine en el estado
 * correcto; tope duro de enlaces.
 */

export type PairingLinkOutcome = "linked" | "revoked"

export interface PairingLink {
  token: string
  tenantId: string
  createdAt: number
  expiresAt: number
  outcome: PairingLinkOutcome | null
}

export type PairingLinkRegistry = Map<string, PairingLink>

/** Tope duro: jamás crece sin límite (un enlace vivo por tenant). */
const MAX_LINKS = 500

interface RegistryOptions {
  now?: number
  /** Registro propio (las pruebas pasan un Map aislado). */
  store?: PairingLinkRegistry
}

const globalForLinks = globalThis as typeof globalThis & {
  __umeWhatsappPairingLinks?: PairingLinkRegistry
}

function globalRegistry(): PairingLinkRegistry {
  const existing = globalForLinks.__umeWhatsappPairingLinks
  if (existing) return existing
  const created: PairingLinkRegistry = new Map()
  globalForLinks.__umeWhatsappPairingLinks = created
  return created
}

function prune(store: PairingLinkRegistry, now: number): void {
  for (const [key, link] of store) {
    if (link.expiresAt <= now) store.delete(key)
  }
}

/** Emite el enlace del tenant e invalida el anterior del MISMO tenant. */
export function createPairingLink(tenantId: string, options: RegistryOptions = {}): PairingLink {
  const now = options.now ?? Date.now()
  const store = options.store ?? globalRegistry()
  prune(store, now)
  for (const [key, link] of store) {
    if (link.tenantId === tenantId) store.delete(key)
  }
  while (store.size >= MAX_LINKS) {
    const oldest = store.keys().next().value
    if (oldest === undefined) break
    store.delete(oldest)
  }
  const link: PairingLink = {
    token: randomBytes(32).toString("base64url"),
    tenantId,
    createdAt: now,
    expiresAt: now + PAIRING_LINK_TTL_MS,
    outcome: null,
  }
  store.set(link.token, link)
  return link
}

/** Enlace vigente por token; null si no existe o ya venció (y lo purga). */
export function findPairingLink(token: string, options: RegistryOptions = {}): PairingLink | null {
  const store = options.store ?? globalRegistry()
  const link = store.get(token)
  if (!link) return null
  if (link.expiresAt <= (options.now ?? Date.now())) {
    store.delete(token)
    return null
  }
  return link
}

/** Sella con el resultado los enlaces VIVOS del tenant (vinculado / revocado). */
export function sealPairingLinks(
  tenantId: string,
  outcome: PairingLinkOutcome,
  options: RegistryOptions = {}
): void {
  const store = options.store ?? globalRegistry()
  const now = options.now ?? Date.now()
  for (const link of store.values()) {
    if (link.tenantId === tenantId && link.expiresAt > now) link.outcome = outcome
  }
}
