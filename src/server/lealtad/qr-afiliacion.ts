import QRCode from "qrcode"

import { afiliacionHostForSlug } from "@/server/tenant/hosts"
import { effectiveDbContext, findTenantById } from "@/server/tenant/context"
import { resolvePaymentOrderWhatsAppNumber } from "@/server/links-pago/wa-link"
import { obtenerConfig } from "@/server/recompensas/repository"

/*
 * QR de AFILIACIÓN del negocio (`<slug>.recompensas.club`) — los datos que
 * pinta la tarjeta del módulo Recompensas al propietario: el link corto que
 * codifica el QR, la imagen del QR, el número declarado (para avisar si
 * falta) y el estado del programa de puntos. Espejo de
 * `links-pago/qr-asset.ts` (corrección Q, 480 px, caché por tenant): el QR
 * codifica el link del negocio — el contenido no cambia, así que el PNG se
 * genera UNA vez por tenant y proceso.
 */

export interface AfiliacionQr {
  slug: string
  negocio: string
  /** Link corto `https://<slug>.recompensas.club`: lo que codifica el QR. */
  shortUrl: string
  qrDataUrl: string
  /** Número de WhatsApp del negocio; null = sin canal (el QR nadie lo atiende). */
  numero: string | null
  programaActivo: boolean
}

/** Tamaño del QR en px: se muestra a ~200 y se descarga/imprime. */
const QR_IMAGE_WIDTH = 480

const QR_CACHE_MAX = 100
/** Caché por tenant del PNG (el contenido del QR es permanente). */
const qrCache = new Map<string, { shortUrl: string; qrDataUrl: string }>()

/** Link corto de afiliación del slug (respeta el prefijo de staging). */
export function afiliacionShortUrl(slug: string): string {
  return `https://${afiliacionHostForSlug(slug)}`
}

/**
 * Arma los datos del QR de afiliación del tenant del contexto (página
 * servida con sesión de propietario). null = sin contexto de negocio o
 * tenant inexistente (nunca lanza: un fallo de BD no tumba la página).
 */
export async function renderAfiliacionQr(): Promise<AfiliacionQr | null> {
  try {
    const context = await effectiveDbContext()
    if (!context || context.platform || !context.tenantId) return null
    const tenant = await findTenantById(context.tenantId).catch(() => null)
    if (!tenant) return null

    const shortUrl = afiliacionShortUrl(tenant.slug)
    let qr = qrCache.get(tenant.id)
    if (!qr || qr.shortUrl !== shortUrl) {
      // Corrección 'Q': el QR se imprime y se maltrata (se admite ~25 % de
      // módulos dañados); con un link tan corto no cuesta densidad.
      const qrDataUrl = await QRCode.toDataURL(shortUrl, {
        margin: 2,
        width: QR_IMAGE_WIDTH,
        errorCorrectionLevel: "Q",
      })
      qr = { shortUrl, qrDataUrl }
      if (qrCache.size >= QR_CACHE_MAX) {
        const oldest = qrCache.keys().next().value
        if (oldest !== undefined) qrCache.delete(oldest)
      }
      qrCache.set(tenant.id, qr)
    }

    const [numero, config] = await Promise.all([
      resolvePaymentOrderWhatsAppNumber(tenant.id).catch(() => null),
      obtenerConfig().catch(() => null),
    ])

    return {
      slug: tenant.slug,
      negocio: tenant.name,
      shortUrl: qr.shortUrl,
      qrDataUrl: qr.qrDataUrl,
      numero,
      programaActivo: config?.activo === true,
    }
  } catch {
    return null
  }
}
