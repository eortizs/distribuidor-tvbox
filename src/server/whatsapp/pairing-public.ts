import { isPairingLinkToken } from "@/lib/whatsapp-pairing-link"
import { createMissLimiter } from "@/server/links-pago/short-link-guard"
import { findTenantById } from "@/server/tenant/context"
import { hostTenantIdForRequest } from "@/server/tenant/identity"

import { getWhatsAppQrDataUrl, sessionForTenant } from "./gateway"
import { findPairingLink, sealPairingLinks } from "./pairing-link"

/*
 * LECTURA pública del enlace del QR de vinculación (2026-12-02): la consumen
 * la página `/vincular-whatsapp/<token>` y el sondeo
 * `/api/whatsapp/vincular/<token>` — misma validación en ambas:
 *
 *   - forma del token y tope de fallos por IP real (anti-enumeración, mismo
 *     cubo del shortener: peek ANTES de tocar nada, solo los fallos consumen);
 *   - el QR solo se sirve en el host del PROPIO tenant (el token va ligado);
 *   - tenant activo con número declarado;
 *   - el estado sale de la sesión viva: QR vigente, ya vinculado o revocada.
 */

const MISS_LIMIT = 30
const MISS_WINDOW_MS = 60_000
const MISS_BUCKET_MAX = 5000
const missLimiter = createMissLimiter({
  limit: MISS_LIMIT,
  windowMs: MISS_WINDOW_MS,
  maxKeys: MISS_BUCKET_MAX,
})

export interface PublicPairingTenant {
  name: string
  /** Dígitos canónicos del número declarado (es el WhatsApp público del negocio). */
  number: string
}

export type PublicPairing =
  | {
      state: "waiting"
      dataUrl: string | null
      expiresAt: number
      tenant: PublicPairingTenant
    }
  | { state: "linked"; tenant: PublicPairingTenant }
  | { state: "revoked"; tenant: PublicPairingTenant }

export type PublicPairingResult =
  | { status: 200; pairing: PublicPairing }
  | { status: 404 | 429 }

async function readPublicPairing(token: string, host: string): Promise<PublicPairing | null> {
  const link = findPairingLink(token)
  if (!link) return null
  const hostTenantId = await hostTenantIdForRequest(host).catch(() => null)
  if (hostTenantId !== link.tenantId) return null
  const tenant = await findTenantById(link.tenantId).catch(() => null)
  if (!tenant || tenant.status !== "active" || !tenant.whatsappNumber) return null
  const base: PublicPairingTenant = { name: tenant.name, number: tenant.whatsappNumber }

  if (link.outcome === "linked") return { state: "linked", tenant: base }
  if (link.outcome === "revoked") return { state: "revoked", tenant: base }

  const session = sessionForTenant(link.tenantId)
  if (session?.status === "open") {
    sealPairingLinks(link.tenantId, "linked")
    return { state: "linked", tenant: base }
  }
  if (session?.status === "revoked") {
    sealPairingLinks(link.tenantId, "revoked")
    return { state: "revoked", tenant: base }
  }

  // El sondeo mantiene vivo el QR: si el socket se cerró (rotación, corte)
  // lo vuelve a abrir y espera el siguiente código.
  const dataUrl = await getWhatsAppQrDataUrl(link.tenantId)
  return { state: "waiting", dataUrl, expiresAt: link.expiresAt, tenant: base }
}

/** Lectura guardada para la página y el sondeo público (ver cabecera). */
export async function loadPublicPairing(input: {
  token: string
  host: string
  ip: string
}): Promise<PublicPairingResult> {
  const miss = (): PublicPairingResult =>
    missLimiter.register(input.ip) ? { status: 429 } : { status: 404 }
  // Gate ANTES de todo: agotado el cupo de fallos, esta IP no consulta nada.
  if (missLimiter.limited(input.ip)) return { status: 429 }
  if (!isPairingLinkToken(input.token)) return miss()
  const pairing = await readPublicPairing(input.token, input.host).catch(() => null)
  if (!pairing) return miss()
  return { status: 200, pairing }
}
