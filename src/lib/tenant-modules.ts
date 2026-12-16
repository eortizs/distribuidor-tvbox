/**
 * Clasificación de módulos por tenant (§4.5 del plan): TIPO puro, sin BD ni
 * Next. `tenantAllows` es la guarda que consumen requireApiUser / requireUser
 * / requireRole: TypeScript obliga a clasificar cada ruta, acción y página.
 *
 * - legado (`tvbox`): los tres módulos, sin cambios visibles.
 * - negocio (`business`): SOLO `core` (SPEILink). `general` y `flujo` quedan
 *   ocultos y bloqueados.
 * - plataforma (sin tenant): decisión de la consola (fase 2); el catálogo
 *   completo está permitido a nivel de módulos.
 */

export type TenantModule = "core" | "general" | "flujo"

export const TENANT_MODULE_KINDS = ["legacy", "business"] as const
export type TenantKind = (typeof TENANT_MODULE_KINDS)[number]

/** Módulos del tenant legado: todo el panel actual. */
export const LEGACY_TENANT_MODULES: TenantModule[] = ["core", "general", "flujo"]

/** Módulos de un tenant de negocio en esta entrega: solo núcleo SPEILink. */
export const BUSINESS_TENANT_MODULES: TenantModule[] = ["core"]

/** Clasificación de referencia (§4.5) — prefijos de ruta por módulo. */
export const CORE_ROUTE_PREFIXES = [
  "/clientes",
  "/onboarding",
  "/modulos/links-de-pago",
  "/modulos/reporte-spei",
  "/modulos/calculadora",
  "/modulos/generador-qr",
  "/modulos/alta-de-articulos",
  "/modulos/pedidos",
  "/modulos/inventario",
  "/modulos/recompensas",
  "/perfil",
  "/profile",
  "/branding",
  "/users",
  "/modulos/whatsapp",
  "/modulos/post-it",
  "/modulos/reloj-checador",
  "/api/links-pago",
  "/api/mercadopago/spei",
  "/api/articulos",
  "/api/inventario",
  "/api/recompensas",
  "/api/nota-digital",
  "/api/whatsapp",
  "/api/postit",
  "/api/reloj-checador",
  "/api/users",
  "/api/files",
  "/api/profile",
  "/api/realtime",
  "/api/auth",
  "/api/onboarding",
]

/**
 * Rutas EXACTAS de núcleo. El hub de Módulos es la entrada a todos los
 * módulos y filtra su catálogo por los del tenant, así que pertenece al
 * núcleo. No puede ir en `CORE_ROUTE_PREFIXES`: el match por prefijo
 * volvería `core` todo `/modulos/*` y un negocio vería desbloqueados Alertas,
 * Imágenes o Paquetes.
 */
export const CORE_EXACT_ROUTES = ["/modulos"]

export const FLUJO_ROUTE_PREFIXES = [
  "/modulos/paquetes-flujotv",
  "/modulos/actualizacion-flujotv",
  "/modulos/distribuidores",
  "/modulos/abonar-saldo",
  "/modulos/saldo",
  "/modulos/licencias",
  "/modulos/flujotv-app",
  "/api/flujotv",
  "/api/mercadopago/orders",
  "/api/cupones",
  "/api/transferencias",
  "/api/paquetes",
  "/api/saldo",
  "/api/reembolsos",
  "/api/clientes/chips",
  "/api/clientes/filters",
  "/api/clientes/metadata",
]

export const GENERAL_ROUTE_PREFIXES = [
  "/modulos/alertas",
  "/modulos/imagenes",
  "/modulos/animacion",
  "/modulos/videos",
  "/modulos/conectores",
  "/modulos/cronometro",
  "/modulos/lista-compras",
  "/modulos/tickets",
  "/modulos/notas",
  "/soporte/asistente",
  "/api/alertas",
  "/api/imagenes",
  "/api/animacion",
  "/api/videos",
  "/api/conectores",
  "/api/cronometro",
  "/api/lista-compras",
  "/api/tickets",
  "/api/notas",
  "/api/asistente",
  "/api/entities",
  "/api/v1",
]

export function modulesForKind(kind: TenantKind): TenantModule[] {
  return kind === "legacy" ? LEGACY_TENANT_MODULES : BUSINESS_TENANT_MODULES
}

/** ¿El conjunto de módulos del tenant habilita el módulo pedido? */
export function tenantAllows(
  modules: string[] | null | undefined,
  module: TenantModule
): boolean {
  if (modules === null || modules === undefined) return true
  return modules.includes(module)
}

/** Clasifica una ruta de la app por su prefijo (referencia para el implementador). */
export function routeModuleForPath(pathname: string): TenantModule {
  if (CORE_EXACT_ROUTES.includes(pathname)) return "core"
  const matches = (prefixes: string[]) =>
    prefixes.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`) || pathname.startsWith(p)
    )
  if (matches(CORE_ROUTE_PREFIXES)) return "core"
  if (matches(FLUJO_ROUTE_PREFIXES)) return "flujo"
  if (matches(GENERAL_ROUTE_PREFIXES)) return "general"
  return "general"
}

/**
 * Claves de las secciones de la barra inferior que un tenant puede abrir:
 * cada botón navega a la página de su sección, así que solo se muestran las
 * cuyo destino pertenece a los módulos del tenant. En un negocio Inicio,
 * Finanzas y Ayuda son `general` y rebotarían a /clientes (botones muertos);
 * el legado, con los tres módulos, conserva las cinco.
 */
export function sectionKeysForModules(
  sections: readonly { key: string; href: string }[],
  modules: string[] | null | undefined
): string[] {
  return sections
    .filter((section) => tenantAllows(modules, routeModuleForPath(section.href)))
    .map((section) => section.key)
}
