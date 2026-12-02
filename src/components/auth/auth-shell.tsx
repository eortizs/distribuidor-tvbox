import type { ReactNode } from "react"

import { cn } from "cn"
import { TvboxWordmark } from "@/components/tvbox-wordmark"
import { SpeilinkLogo } from "@/components/speilink-logo"
import { brandingAssetUrl } from "@/lib/branding"
import { findTenantBySlug } from "@/server/tenant/context"

/**
 * Marco de login/registro. La marca depende del HOST (multitenant §2.5): el
 * legado `tvbox` conserva TVBOX Network; los hosts de tenant y plataforma
 * muestran SPEILink (la marca del producto) — salvo que el negocio tenga
 * BRANDING propio (2026-12-02): entonces su logo (PNG público de
 * /branding/<slug>/) preside su propio login. El host de plataforma añade la
 * clase `theme-platform` (paleta verde #085C34 / azul técnico #0F172A vía
 * `body:has(.theme-platform)` en globals.css); los demás hosts conservan la
 * paleta neutra.
 */
export async function AuthShell({ children }: { children: ReactNode }) {
  const { requestHost } = await import("@/server/tenant/request-host")
  const { resolveTenantHost } = await import("@/server/tenant/hosts")
  const resolved = resolveTenantHost(await requestHost())
  const hostKind = resolved.kind

  let brandLogoSrc: string | null = null
  let brandAlt: string | null = null
  if (resolved.kind === "tenant") {
    const tenant = await findTenantBySlug(resolved.slug)
    if (tenant?.status === "active" && tenant.brandingLogoAt) {
      brandLogoSrc = brandingAssetUrl(tenant.slug, "logo.png", tenant.brandingLogoAt)
      brandAlt = tenant.name
    }
  }

  return (
    <div
      className={cn(
        "bg-background flex min-h-svh flex-col items-center justify-center p-4",
        hostKind === "platform" && "theme-platform"
      )}
    >
      <div className="mb-6 flex items-center">
        {brandLogoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={brandLogoSrc}
            alt={brandAlt ?? "Logo"}
            className="h-14 w-auto object-contain"
          />
        ) : hostKind === "legacy" ? (
          <TvboxWordmark className="h-12" />
        ) : (
          <SpeilinkLogo className="h-14" />
        )}
      </div>
      {children}
    </div>
  )
}
