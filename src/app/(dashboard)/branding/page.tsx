import { redirect } from "next/navigation"

import { BrandingView } from "@/components/branding/branding-view"
import { requireUser } from "@/server/auth/guards"
import { isOwnerRole } from "@/server/auth/types"
import { brandingAssetUrl } from "@/lib/branding"
import { businessTenantIdOfUser } from "@/server/tenants/business"
import { findTenantById } from "@/server/tenant/context"

export const instant = false

export const metadata = {
  title: "Branding",
}

/**
 * Branding del negocio (2026-12-02): SOLO el propietario de un tenant de
 * negocio entra — propietario legado, sucursal, plataforma y afiliado
 * vuelven a `/clientes` (el menú oculta la entrada con `businessOnly`, esta
 * guardia es la defensa en profundidad de la página).
 */
export default async function BrandingPage() {
  const user = await requireUser("core")
  const tenantId =
    isOwnerRole(user.role) && user.tenantId !== null
      ? await businessTenantIdOfUser(user.id)
      : null
  if (!tenantId) {
    redirect("/clientes")
  }
  const tenant = await findTenantById(tenantId)
  if (!tenant) {
    redirect("/clientes")
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-0.5">
        <h1 className="text-lg font-semibold tracking-tight">Branding</h1>
        <p className="text-muted-foreground text-sm">
          Personaliza {tenant.name} con tu propio logo en la app y la PWA.
        </p>
      </div>
      <BrandingView
        tenantName={tenant.name}
        logoUrl={brandingAssetUrl(tenant.slug, "logo.png", tenant.brandingLogoAt)}
      />
    </div>
  )
}
