import type { MetadataRoute } from "next"

import { brandingAssetUrlOf } from "@/lib/branding"
import { resolveTenantHost } from "@/server/tenant/hosts"
import { requestHost } from "@/server/tenant/request-host"
import { findTenantBySlug } from "@/server/tenant/context"

/** Iconos de la casa (la «S» de SPEILink desde el rebrand 2026-11-25). */
const HOUSE_ICONS: MetadataRoute.Manifest["icons"] = [
  {
    src: "/icons/icon-192.png",
    sizes: "192x192",
    type: "image/png",
  },
  {
    src: "/icons/icon-512.png",
    sizes: "512x512",
    type: "image/png",
  },
  {
    src: "/icons/icon-maskable-512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  },
]

/** Iconos del isotipo de People Express (sitio de ventas). */
const EXPRESS_ICONS: MetadataRoute.Manifest["icons"] = [
  {
    src: "/people-express-icon-192.png",
    sizes: "192x192",
    type: "image/png",
  },
  {
    src: "/people-express-icon-512.png",
    sizes: "512x512",
    type: "image/png",
  },
  {
    src: "/people-express-icon-maskable-512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  },
]

/**
 * Manifiesto PWA por HOST (reestructura de bloques 2026-11-24): el host de
 * plataforma se llama SPEILink (el dueño lo pidió — la pestaña/PWA no debe
 * leer TVBOX allí); el legado conserva la marca TVBOX. Un NEGOCIO (2026-12-02)
 * instala la PWA con SU nombre y SUS iconos de branding cuando el propietario
 * los configuró (`tenants.branding_logo_at`, servidos por
 * /branding/<slug>/); sin branding conserva los iconos de la casa pero el
 * nombre ES el del negocio (jamás «Distribuidor TVBox» en un subdominio
 * ajeno). Dinámico a propósito (lee `headers()` vía requestHost): el layout
 * raíz sigue ESTÁTICO para que la landing prerenderizada no se toque.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const host = resolveTenantHost(await requestHost())
  if (host.kind === "express") {
    return {
      name: "People Express",
      short_name: "People Express",
      description: "Pedidos locales por WhatsApp para tu negocio",
      start_url: "/",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#08222F",
      icons: EXPRESS_ICONS,
    }
  }
  if (host.kind === "peoplecheck") {
    return {
      name: "PeopleCheck",
      short_name: "PeopleCheck",
      description: "Sistema de asistencia por WhatsApp",
      start_url: "/",
      display: "browser",
      background_color: "#ffffff",
      theme_color: "#13222C",
      icons: [{ src: "/peoplecheck-icon.svg", sizes: "any", type: "image/svg+xml" }],
    }
  }
  if (host.kind === "platform") {
    return {
      name: "SPEILink",
      short_name: "SPEILink",
      description: "Panel de administración de SPEILink",
      start_url: "/",
      display: "standalone",
      background_color: "#fcfcfb",
      theme_color: "#fcfcfb",
      icons: HOUSE_ICONS,
    }
  }
  if (host.kind === "tenant") {
    const tenant = await findTenantBySlug(host.slug)
    if (tenant?.kind === "business") {
      const icons = tenant.brandingLogoAt
        ? ([
            {
              src: brandingAssetUrlOf(tenant.slug, "icon-192.png", tenant.brandingLogoAt),
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: brandingAssetUrlOf(tenant.slug, "icon-512.png", tenant.brandingLogoAt),
              sizes: "512x512",
              type: "image/png",
            },
            {
              src: brandingAssetUrlOf(tenant.slug, "icon-maskable-512.png", tenant.brandingLogoAt),
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ] as MetadataRoute.Manifest["icons"])
        : HOUSE_ICONS
      return {
        name: tenant.name,
        short_name: tenant.name,
        description: `Panel de administración de ${tenant.name}`,
        start_url: "/",
        display: "standalone",
        background_color: "#fcfcfb",
        theme_color: "#fcfcfb",
        icons,
      }
    }
  }
  return {
    name: "Distribuidor TVBox",
    short_name: "TVBOX",
    description: "Panel de administración del distribuidor TVBox",
    start_url: "/",
    display: "standalone",
    background_color: "#fcfcfb",
    theme_color: "#fcfcfb",
    icons: HOUSE_ICONS,
  }
}
