/**
 * Resolución pura de hosts a contexto de tenancy (§4.3 del plan).
 *
 * | Host                                        | Resultado           |
 * |---------------------------------------------|---------------------|
 * | `spei.link` (= shortLinkHost)               | `short`             |
 * | `platform.spei.link`                        | `platform`          |
 * | `distribuidor-tvbox.people-ia.com` (legacy) | `legacy`            |
 * | `<slug>.spei.link`                          | `tenant:<slug>`     |
 * | `people-rewards.com` (y `www.`)             | `marketing`         |
 * | `people-express.com` (y `www.`)             | `express`           |
 * | `peoplecheck.app` (y `www.`)                | `peoplecheck`       |
 * | `recompensas.club` (y `www.`)               | `rewards`           |
 * | `<slug>.recompensas.club`                   | `rewards-tenant`    |
 * | cualquier otro                              | producción: fail-closed (`unknown`); no-producción: `legacy` |
 *
 * En staging (`HOST_SLUG_PREFIX=dev-`) los tenants de prueba son
 * `dev-<slug>.spei.link` y el host legado de staging es `dev-tvbox.spei.link`.
 * `TENANT_HOST_ROUTING=off` es el interruptor de emergencia: todo host se
 * trata como legado (sin tenancy).
 */

export type TenantHost =
  | { kind: "short" }
  | { kind: "platform" }
  | { kind: "legacy" }
  | { kind: "tenant"; slug: string }
  | { kind: "marketing" }
  | { kind: "express" }
  | { kind: "rewards" }
  | { kind: "rewards-tenant"; slug: string }
  | { kind: "peoplecheck" }
  | { kind: "unknown" }

/** Slugs que jamás pueden ser tenants (chocan con infraestructura real). */
export const RESERVED_TENANT_SLUGS = new Set([
  "www",
  "app",
  "api",
  "platform",
  "short",
  "admin",
  "login",
  "mail",
  "ftp",
])

/** Regla del catálogo (db/tenants-schema.sql): forma del slug. */
export const TENANT_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/

export function isValidTenantSlug(slug: string): boolean {
  const prefix = hostSlugPrefix()
  return (
    TENANT_SLUG_RE.test(slug) &&
    !RESERVED_TENANT_SLUGS.has(slug) &&
    (prefix === "" || !slug.startsWith(prefix))
  )
}

export function tenantBaseHost(): string {
  return (process.env.TENANT_BASE_HOST || "spei.link").toLowerCase()
}

export function platformHost(): string {
  return (
    process.env.PLATFORM_HOST || `platform.${tenantBaseHost()}`
  ).toLowerCase()
}

/** Prefijo de slug en staging (`dev-`); vacío en producción. */
export function hostSlugPrefix(): string {
  return (process.env.HOST_SLUG_PREFIX || "").toLowerCase()
}

export function legacyHosts(): string[] {
  const explicit = (process.env.LEGACY_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
  if (explicit.length > 0) return explicit
  const defaults = ["distribuidor-tvbox.people-ia.com"]
  const prefix = hostSlugPrefix()
  if (prefix) {
    defaults.push(`${prefix}tvbox.${tenantBaseHost()}`)
  }
  return defaults
}

/** El enrutamiento de tenancy puede apagarse por emergencia. */
export function tenantRoutingEnabled(): boolean {
  return (process.env.TENANT_HOST_ROUTING || "on").toLowerCase() !== "off"
}

/** El host del dominio corto de links (la landing + /short). */
export function shortHost(): string {
  return (process.env.SPEI_LINK_BASE_URL || "https://spei.link")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
}

/** Host del sitio de marketing de People Rewards (`people-rewards.com`). */
export function marketingHost(): string {
  return (process.env.PEOPLE_REWARDS_BASE_URL || "https://people-rewards.com")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
}

/** Host del sitio de ventas de People Express (`people-express.com`). */
export function expressHost(): string {
  return (process.env.PEOPLE_EXPRESS_BASE_URL || "https://people-express.com")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
}

/** Host del sitio de PeopleCheck (`peoplecheck.app`). */
export function peoplecheckHost(): string {
  return (process.env.PEOPLECHECK_BASE_URL || "https://peoplecheck.app")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
}

/** Host apex del dominio del QR de afiliación (`recompensas.club`). */
export function rewardsHost(): string {
  return (process.env.REWARDS_LINK_BASE_URL || "https://recompensas.club")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
}

function stripPort(host: string): string {
  return host.trim().toLowerCase().split(":")[0] ?? ""
}

/**
 * Resuelve un host de petición (ya sin puerto) a su contexto de host.
 * Fail-closed: hosts desconocidos en producción NO caen al legado.
 */
export function resolveTenantHost(rawHost: string): TenantHost {
  const host = stripPort(rawHost)
  if (!host) return { kind: "unknown" }

  // Sitios de marketing (People Rewards) y ventas (People Express y
  // PeopleCheck) y QR de afiliación (People Rewards): INDEPENDIENTES de
  // tenancy — funcionan aunque el interruptor de emergencia
  // TENANT_HOST_ROUTING=off trate los demás hosts como legado. El `www.`
  // de cada apex cuenta como el apex; `<slug>.recompensas.club` solo con
  // forma de slug válido (los reservados quedan fuera) y UN solo label.
  const marketing = marketingHost()
  const express = expressHost()
  const peoplecheck = peoplecheckHost()
  const rewards = rewardsHost()
  if (host === marketing || host === `www.${marketing}`) return { kind: "marketing" }
  if (host === express || host === `www.${express}`) return { kind: "express" }
  if (host === peoplecheck || host === `www.${peoplecheck}`) return { kind: "peoplecheck" }
  if (host.endsWith(`.${peoplecheck}`)) return { kind: "unknown" }
  if (host === rewards || host === `www.${rewards}`) return { kind: "rewards" }
  const slugAfiliacion = afiliacionSlugDeHost(host)
  if (slugAfiliacion !== null) return { kind: "rewards-tenant", slug: slugAfiliacion }
  if (host.endsWith(`.${rewards}`)) return { kind: "unknown" }

  if (!tenantRoutingEnabled()) return { kind: "legacy" }
  if (host === shortHost()) return { kind: "short" }
  if (host === platformHost()) return { kind: "platform" }
  if (legacyHosts().includes(host)) return { kind: "legacy" }

  const base = tenantBaseHost()
  const prefix = hostSlugPrefix()
  if (host.endsWith(`.${base}`)) {
    const label = host.slice(0, -1 * (base.length + 1))
    if (prefix) {
      if (label === `${prefix}tvbox`) return { kind: "legacy" }
      if (label.startsWith(prefix)) {
        const slug = label.slice(prefix.length)
        return isValidTenantSlug(slug) && !RESERVED_TENANT_SLUGS.has(slug)
          ? { kind: "tenant", slug }
          : { kind: "unknown" }
      }
      // Un subdominio sin el prefijo de staging no existe en staging.
      return { kind: "unknown" }
    }
    return isValidTenantSlug(label)
      ? { kind: "tenant", slug: label }
      : { kind: "unknown" }
  }

  const isProd = process.env.NODE_ENV === "production"
  return isProd ? { kind: "unknown" } : { kind: "legacy" }
}

/** URL raíz pública para el host de un tenant de negocio. */
export function tenantHostForSlug(slug: string): string {
  const prefix = hostSlugPrefix()
  return `${prefix}${slug}.${tenantBaseHost()}`
}

/**
 * Host del QR de afiliación de un slug (`<slug>.recompensas.club`). Respeta
 * el prefijo de staging (`dev-<slug>.recompensas.club`) con la MISMA regla
 * que resuelve el host de vuelta en `afiliacionSlugDeHost`: fuente única
 * del link que codifica el QR, del enrutado del proxy y del canonical de la
 * tarjeta OG (tres copias de esta regla discrepaban en staging).
 */
export function afiliacionHostForSlug(slug: string): string {
  return `${hostSlugPrefix()}${slug}.${rewardsHost()}`
}

/**
 * Inverso de `afiliacionHostForSlug`: el slug de un host de afiliación, ya
 * sin el prefijo de staging. null si no es un host de afiliación válido
 * (apex, multi-label, reservado o —en staging— escrito sin el prefijo).
 */
export function afiliacionSlugDeHost(rawHost: string): string | null {
  const host = stripPort(rawHost)
  const rewards = rewardsHost()
  if (host === rewards || !host.endsWith(`.${rewards}`)) return null
  const label = host.slice(0, -1 * (rewards.length + 1))
  if (label.includes(".")) return null
  const prefix = hostSlugPrefix()
  // En staging un subdominio sin el prefijo no existe (misma regla que los
  // tenants de spei.link); el prefijo se quita ANTES de validar el slug.
  const slug = prefix
    ? label.startsWith(prefix)
      ? label.slice(prefix.length)
      : ""
    : label
  return isValidTenantSlug(slug) ? slug : null
}
