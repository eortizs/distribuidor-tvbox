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
 * A partir de este número de empleados el Teltonika EYE Beacon va incluido sin
 * costo en Pro (también lo incluye un plan anual en equipos menores). FUENTE
 * ÚNICA del umbral: la prosa de `hardware` y la nota de /pricing la interpolan,
 * así que retunarla no deja textos congelados que la contradigan.
 */
export const BEACON_INCLUIDO_DESDE = 20

/**
 * Tope del slider de la calculadora de la portada. La Tabla Oficial no fija un
 * máximo: 100 equipos ya cubre cualquier PyME y el precio escala lineal.
 */
export const CALCULADORA_EMPLEADOS_MAX = 100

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
    /** Empleados que cubre el precio base; los adicionales empiezan en 11. */
    empleadosMaxBase: 10,
    /** Costo mensual de cada empleado adicional (MXN). */
    precioEmpleadoAdicionalMxn: 25,
  },
  {
    id: "pro",
    nombre: "PeopleCheck Pro",
    modalidad: "App + Proximidad BLE",
    precioMensualMxn: 349,
    empleadosIncluidos: "Hasta 10 empleados",
    empleadoAdicional: "+$35 MXN/mes c/u",
    hardware: `Incluido sin costo en planes anuales o equipos de ${BEACON_INCLUIDO_DESDE}+ empleados (pago único en planes menores)`,
    empleadosMaxBase: 10,
    precioEmpleadoAdicionalMxn: 35,
  },
] as const

export type PlanPeopleCheck = (typeof PLANES_PEOPLECHECK)[number]

/**
 * Costo mensual total (MXN) de un plan para un equipo de `empleados` personas,
 * según la Tabla Oficial: precio base + excedente sobre el máximo de la base.
 * Fuera de rango o no finito se acota al dominio de la calculadora [1, 100].
 */
export function calcularMensualidadMxn(
  planId: PlanPeopleCheck["id"],
  empleados: number
): number {
  const plan =
    PLANES_PEOPLECHECK.find((p) => p.id === planId) ?? PLANES_PEOPLECHECK[0]
  const n = Number.isFinite(empleados)
    ? Math.min(CALCULADORA_EMPLEADOS_MAX, Math.max(1, Math.floor(empleados)))
    : plan.empleadosMaxBase
  const extra = Math.max(0, n - plan.empleadosMaxBase)
  return plan.precioMensualMxn + extra * plan.precioEmpleadoAdicionalMxn
}

/** ¿Va el Teltonika EYE Beacon incluido sin costo para un equipo de este tamaño? */
export function beaconIncluido(empleados: number): boolean {
  return Number.isFinite(empleados) && empleados >= BEACON_INCLUIDO_DESDE
}

/** Enlace `wa.me`; null = sin número configurado (el CTA no se monta). */
export function salesWaUrlConNumero(numero: string, texto: string): string | null {
  const digitos = numero.replace(/\D/g, "")
  if (!digitos) return null
  return `https://wa.me/${digitos}?text=${encodeURIComponent(texto)}`
}

/** Enlace `wa.me` del CTA fijo (lite/pro); null = sin número configurado. */
export function salesWaUrl(variante: "lite" | "pro"): string | null {
  return salesWaUrlConNumero(salesWhatsappNumber(), SALES_WA_TEXT[variante])
}

/**
 * Texto prellenado del CTA de WhatsApp de la CALCULADORA: incluye el tamaño
 * de equipo y el total mensual calculados para que el mensaje no contradiga
 * el precio que la tarjeta muestra al mover el slider (el texto fijo de
 * `SALES_WA_TEXT.lite` siempre dice «$249/mes», que solo es cierto hasta 10
 * empleados). Puro: el cliente lo compone con el número de ventas que llega
 * horneado desde la RSC (la env no existe en el bundle cliente).
 */
export function salesWaTextEquipo(
  planId: PlanPeopleCheck["id"],
  empleados: number
): string {
  const plan =
    PLANES_PEOPLECHECK.find((p) => p.id === planId) ?? PLANES_PEOPLECHECK[0]
  const n = Number.isFinite(empleados)
    ? Math.min(CALCULADORA_EMPLEADOS_MAX, Math.max(1, Math.floor(empleados)))
    : plan.empleadosMaxBase
  const total = calcularMensualidadMxn(plan.id, n)
  const accion = plan.id === "pro" ? "quiero información de" : "quiero activar"
  return `Hola, vi peoplecheck.app y ${accion} ${plan.nombre} para ${n} ${
    n === 1 ? "empleado" : "empleados"
  } ($${total} MXN/mes).`
}
