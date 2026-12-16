import { createMissLimiter, shortLinkIp } from "@/server/links-pago/short-link-guard"
import { hostTenantIdForRequest } from "@/server/tenant/identity"

/*
 * Guardas compartidas de las rutas PÚBLICAS del reloj checador (el enlace
 * efímero de captura y el kiosco): forma del token ya validada por el
 * proxy, host del PROPIO tenant y anti-enumeración por IP real (mismo
 * cubo del shortener: el PEEK va ANTES de tocar BD y solo los fallos
 * consumen cupo).
 */

const MISS_LIMIT = 30
const MISS_WINDOW_MS = 60_000
const MISS_BUCKET_MAX = 5_000

export const relojMissLimiter = createMissLimiter({
  limit: MISS_LIMIT,
  windowMs: MISS_WINDOW_MS,
  maxKeys: MISS_BUCKET_MAX,
})

export { shortLinkIp as ipRealDe }

/** Host del request (x-forwarded-host detrás de Cloudflare/Caddy). */
export function hostDe(request: { headers: { get(name: string): string | null } }): string {
  return (
    request.headers.get("x-forwarded-host")?.trim() ||
    request.headers.get("host")?.trim() ||
    ""
  )
}

/** Tenant activo del host; null si el host no corresponde a un tenant. */
export async function tenantDeHost(host: string): Promise<string | null> {
  if (host.length === 0) return null
  return hostTenantIdForRequest(host).catch(() => null)
}

export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex",
} as const
