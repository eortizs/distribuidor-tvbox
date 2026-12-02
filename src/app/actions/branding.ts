"use server"

import { revalidatePath } from "next/cache"

import { requireUser } from "@/server/auth/guards"
import { isOwnerRole } from "@/server/auth/types"
import { businessTenantIdOfUser } from "@/server/tenants/business"
import {
  clearTenantBrandingLogo,
  saveTenantBrandingLogo,
} from "@/server/tenants/branding"
import { AppError } from "@/server/umejson/types"

export interface BrandingState {
  error: string | null
  success: string | null
}

/**
 * Guardia compartida del branding: SOLO el propietario de un negocio
 * (propietario legado, sucursal, plataforma y afiliado no tienen tenant de
 * negocio que personalizar). Devuelve el tenantId de negocio o el estado de
 * error para el contrato `{ error, success }` de las acciones.
 */
async function brandingTenantIdOf(
  user: Awaited<ReturnType<typeof requireUser>>
): Promise<{ tenantId: string } | { error: string; success: null }> {
  if (!isOwnerRole(user.role) || user.tenantId === null) {
    return {
      error: "Solo el propietario de un negocio puede personalizar el branding.",
      success: null,
    }
  }
  const tenantId = await businessTenantIdOfUser(user.id)
  if (!tenantId) {
    return {
      error: "Solo el propietario de un negocio puede personalizar el branding.",
      success: null,
    }
  }
  return { tenantId }
}

/** Guarda (o reemplaza) el logo SVG del negocio. */
export async function saveBrandingLogoAction(
  _prev: BrandingState,
  formData: FormData
): Promise<BrandingState> {
  const user = await requireUser("core")
  const guard = await brandingTenantIdOf(user)
  if ("error" in guard) return guard

  const file = formData.get("logo")
  if (!(file instanceof File) || file.size === 0) {
    return {
      error: "Selecciona el archivo SVG de tu logo.",
      success: null,
    }
  }
  const data = Buffer.from(await file.arrayBuffer())
  try {
    await saveTenantBrandingLogo(guard.tenantId, {
      data,
      mimeType: file.type || null,
      fileName: file.name || "logo.svg",
    })
    revalidatePath("/branding")
    return {
      error: null,
      success:
        "Logo guardado. La cabecera y el splash se actualizan al recargar; los iconos de la PWA instalada se aplican al reinstalar la app.",
    }
  } catch (error) {
    if (error instanceof AppError) {
      return { error: error.message, success: null }
    }
    throw error
  }
}

/** Quita el logo del negocio (vuelve a la marca de la casa). Idempotente. */
export async function clearBrandingLogoAction(): Promise<BrandingState> {
  const user = await requireUser("core")
  const guard = await brandingTenantIdOf(user)
  if ("error" in guard) return guard

  try {
    await clearTenantBrandingLogo(guard.tenantId)
    revalidatePath("/branding")
    return { error: null, success: "Logo eliminado. Se restauró la marca de la casa." }
  } catch (error) {
    if (error instanceof AppError) {
      return { error: error.message, success: null }
    }
    throw error
  }
}
