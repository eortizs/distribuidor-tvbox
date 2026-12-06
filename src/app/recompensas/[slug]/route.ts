import { NextResponse, connection, type NextRequest } from "next/server"

import { TENANT_SLUG_RE, afiliacionHostForSlug } from "@/server/tenant/hosts"
import { findTenantBySlug } from "@/server/tenant/context"
import { buildAfiliacionWaLink } from "@/lib/recompensas-afiliacion"
import { buildAfiliacionOgHtml } from "@/lib/recompensas-afiliacion-og"
import { isPreviewCrawler } from "@/lib/links-pago-og"
import { peopleRewardsBaseUrl } from "@/server/site-url"
import {
  createMissLimiter,
  shortLinkIp,
  shortLinkPage,
  shortLinkTooManyRequests,
  withShortLinkHeaders,
} from "@/server/links-pago/short-link-guard"

/*
 * Shortener del QR de AFILIACIÓN voluntaria (`<slug>.recompensas.club`):
 * el slug es el tenant del negocio (el LEGADO es `tvbox`). El proxy reescribe
 * aquí las peticiones cuyo host es `recompensas.club`, así que esta ruta no
 * requiere sesión y solo se alcanza por ese dominio.
 *
 *   - negocio con número de WhatsApp declarado → 302 a wa.me con la
 *     SOLICITUD de afiliación prellenada («Hola, quiero unirme al programa
 *     de recompensas de {negocio}.»). El canal la reconoce (frase cerrada)
 *     y afilia al cliente: su número es su folio.
 *   - negocio sin número declarado, suspendido o slug inexistente → el
 *     MISMO 404 neutro (sin oráculo: no se distingue cuál de los tres fue);
 *     el panel del dueño advierte la causa.
 *   - RASTREADORES de vista previa → 200 HTML con la tarjeta Open Graph de
 *     People Rewards (nombre del negocio); la persona sigue con el 302.
 *   - slug de forma inválida → 404 (el proxy ya lo filtra; aquí es defensa
 *     en profundidad por el mismo motivo que los links: el decodificado de
 *     params lanzaría URIError → 500 antes de llegar al handler).
 *
 * Cabeceras (no-store + noindex) y anti-enumeración (30 fallos/min por IP
 * real, peek ANTES de tocar BD) compartidas con el shortener de links de
 * pago (src/server/links-pago/short-link-guard.ts).
 */

const MISS_LIMIT = 30
const MISS_WINDOW_MS = 60_000
/** Tope duro del mapa: jamás crece sin límite aunque roten las IPs. */
const MISS_BUCKET_MAX = 5000
const missLimiter = createMissLimiter({
  limit: MISS_LIMIT,
  windowMs: MISS_WINDOW_MS,
  maxKeys: MISS_BUCKET_MAX,
})

function afiliacionNotFound(): Response {
  return shortLinkPage(
    404,
    "QR no encontrado",
    "Este QR de afiliación no existe o ya no está activo. Verifica el QR con el negocio."
  )
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  // cacheComponents: sin esto la ruta se prerenderiza en el build y sirve
  // el redirect congelado (patrón /short/[code]).
  await connection()

  const { slug } = await params
  const ip = shortLinkIp(request)

  // Gate ANTES de BD: agotado el cupo de fallos, esta IP no consulta nada.
  if (missLimiter.limited(ip)) return shortLinkTooManyRequests()

  // La forma del slug se validó en el proxy, pero este handler también es
  // alcanzable por otros hosts: revalidar aquí es defensa en profundidad.
  let normalizado: string
  try {
    normalizado = decodeURIComponent(slug).trim().toLowerCase()
  } catch {
    missLimiter.register(ip)
    return afiliacionNotFound()
  }
  if (!TENANT_SLUG_RE.test(normalizado)) {
    if (missLimiter.register(ip)) return shortLinkTooManyRequests()
    return afiliacionNotFound()
  }

  const tenant = await findTenantBySlug(normalizado).catch(() => null)
  if (!tenant || tenant.status !== "active") {
    if (missLimiter.register(ip)) return shortLinkTooManyRequests()
    return afiliacionNotFound()
  }

  // El 302 abre el chat del número DEL TENANT (§4.5 2B): el legado usa el
  // número del env; un negocio el que declaró en su asistente. Sin número
  // declarado el QR de afiliación no tiene chat al que apuntar → el mismo
  // 404 neutro (el panel advierte al dueño la causa).
  const { resolvePaymentOrderWhatsAppNumber } = await import(
    "@/server/links-pago/wa-link"
  )
  const waNumber = await resolvePaymentOrderWhatsAppNumber(tenant.id)
  if (!waNumber) {
    if (missLimiter.register(ip)) return shortLinkTooManyRequests()
    return afiliacionNotFound()
  }

  const target = buildAfiliacionWaLink({ number: waNumber, negocio: tenant.name })
  // El canonical de la tarjeta OG es el link que codifica el QR (misma
  // fuente: `afiliacionHostForSlug`, prefijo de staging incluido).
  const canonicalUrl = `https://${afiliacionHostForSlug(normalizado)}`

  // Tarjeta de WhatsApp: los rastreadores de vista previa reciben la
  // metadata de People Rewards (el negocio y cómo afiliarse). No cuentan
  // como apertura: la persona de verdad sigue con el 302.
  if (isPreviewCrawler(request.headers.get("user-agent"))) {
    const html = buildAfiliacionOgHtml({
      negocio: tenant.name,
      canonicalUrl,
      imageUrl: `${peopleRewardsBaseUrl()}/people-rewards-badge.png`,
      waUrl: target,
    })
    return withShortLinkHeaders(
      new NextResponse(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
    )
  }

  return withShortLinkHeaders(NextResponse.redirect(target, 302))
}
