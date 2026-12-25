/** Precio de la mensualidad (MXN). */
export const PRECIO_MXN = 249

/** Rutas públicas exactas del host peoplecheck.app (fuente única del proxy y de las pruebas). */
export const PEOPLECHECK_PUBLIC_PATHS = ["/", "/lite", "/pro"] as const

/**
 * Forma del slug de artículo del blog: kebab-case estricto y acotado. La forma
 * se valida AQUÍ (y el proxy 404 antes de tocar la ruta) porque un segmento con
 * `%` u otros caracteres raros lanzaría URIError en el decode de params de Next
 * → 500 en vez de 404 neutro.
 */
const BLOG_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function esBlogPostSlugValido(slug: string): boolean {
  return slug.length > 0 && slug.length <= 120 && BLOG_SLUG_RE.test(slug)
}

export function isPeoplecheckPublicPath(pathname: string): boolean {
  const trimmed =
    pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
  if ((PEOPLECHECK_PUBLIC_PATHS as readonly string[]).includes(trimmed)) return true
  // Blog: `/blog` (índice) y `/blog/<slug>` (artículo), sin barras internas.
  if (trimmed === "/blog") return true
  if (trimmed.startsWith("/blog/")) {
    const slug = trimmed.slice("/blog/".length)
    return !slug.includes("/") && esBlogPostSlugValido(slug)
  }
  // Pricing: tabla oficial de precios (ruta exacta, sin hijos).
  if (trimmed === "/pricing") return true
  return false
}

export function peoplecheckBaseUrl(): string {
  return (process.env.PEOPLECHECK_BASE_URL || "").trim() || "https://peoplecheck.app"
}

/** Número de ventas (solo dígitos con código de país). Vacío = sin CTA (fail-closed). */
export function salesWhatsappNumber(): string {
  return (process.env.PEOPLECHECK_SALES_WHATSAPP || "").replace(/\D/g, "")
}

export const SALES_WA_TEXT = {
  lite: "Hola, vi peoplecheck.app y quiero activar PeopleCheck Lite por $249/mes.",
  pro: "Hola, quiero información de PeopleCheck Pro.",
} as const

/**
 * Tabla oficial de precios PeopleCheck (fuente única de la página /pricing,
 * del footer y de las pruebas). Los valores son la Tabla Oficial de Precios.
 */
export const PLANES_PEOPLECHECK = [
  {
    id: "lite",
    nombre: "PeopleCheck Lite",
    modalidad: "100 % WhatsApp",
    precioMensualMxn: 249,
    empleadosIncluidos: "Hasta 10 empleados",
    empleadoAdicional: "+$25 MXN/mes c/u",
    hardware: "No requiere hardware",
  },
  {
    id: "pro",
    nombre: "PeopleCheck Pro",
    modalidad: "App + Proximidad BLE",
    precioMensualMxn: 349,
    empleadosIncluidos: "Hasta 10 empleados",
    empleadoAdicional: "+$35 MXN/mes c/u",
    hardware:
      "Incluido sin costo en planes anuales o equipos de 20+ empleados (pago único en planes menores)",
  },
] as const

export type PlanPeopleCheck = (typeof PLANES_PEOPLECHECK)[number]

/** Enlace `wa.me`; null = sin número configurado (el CTA no se monta). */
export function salesWaUrl(variante: "lite" | "pro"): string | null {
  const numero = salesWhatsappNumber()
  if (!numero) return null
  return `https://wa.me/${numero}?text=${encodeURIComponent(SALES_WA_TEXT[variante])}`
}
