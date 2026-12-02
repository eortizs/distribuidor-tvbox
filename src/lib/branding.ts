/**
 * Branding por tenant (2026-12-02): puro, sin BD ni Next. El propietario de
 * un negocio sube su logo en SVG; el servidor lo rasteriza con sharp y SOLO
 * viajan PNG (el SVG crudo jamás se sirve — sin superficie XSS). Esta lib
 * fija la FUENTE ÚNICA de la whitelist de archivos, el tope de tamaño del
 * SVG y las URLs con cache-busting por versión (`?v=<epoch>` de
 * `tenants.branding_logo_at`).
 */

/** Archivos que la ruta pública `/branding/<slug>/<file>` puede servir. */
export const BRANDING_FILES = [
  "logo.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
] as const

export type BrandingFile = (typeof BRANDING_FILES)[number]

export function isBrandingFile(value: string): value is BrandingFile {
  return (BRANDING_FILES as readonly string[]).includes(value)
}

/** Tope del SVG subido: los logos vectoriales caben holgado en 256 KB. */
export const BRANDING_SVG_MAX_BYTES = 256 * 1024

/**
 * Versión de cache-busting: epoch en segundos de `branding_logo_at`.
 * null = sin branding (no hay URL que versionar).
 */
export function brandingVersionOf(
  logoAt: Date | string | null
): string | null {
  if (!logoAt) return null
  const time =
    logoAt instanceof Date ? logoAt.getTime() : new Date(logoAt).getTime()
  if (!Number.isFinite(time)) return null
  return String(Math.floor(time / 1000))
}

/**
 * URL pública del asset de branding; null sin logo configurado. La versión
 * en la query rompe la caché al reemplazar el logo (el nombre es fijo).
 */
export function brandingAssetUrl(
  slug: string,
  file: BrandingFile,
  logoAt: Date | string | null
): string | null {
  const version = brandingVersionOf(logoAt)
  if (!version) return null
  return `/branding/${encodeURIComponent(slug)}/${file}?v=${version}`
}

/**
 * Igual que `brandingAssetUrl` para un logo QUE EXISTE (llamadores con el
 * sello ya verificado): tipado no-null, sin ramas muertas.
 */
export function brandingAssetUrlOf(
  slug: string,
  file: BrandingFile,
  logoAt: Date | string
): string {
  return `/branding/${encodeURIComponent(slug)}/${file}?v=${brandingVersionOf(logoAt) ?? "0"}`
}
