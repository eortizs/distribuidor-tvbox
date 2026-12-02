import { cp, mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { AppError } from "@/server/umejson/types"
import { BRANDING_SVG_MAX_BYTES } from "@/lib/branding"
import {
  BrandingImagenError,
  generarPngsDeBranding,
} from "./branding-imagen"

/**
 * Servicio de branding por tenant (2026-12-02): el propietario sube el logo
 * en SVG y el negocio lo ve en splash, cabecera, login e iconos de la PWA.
 * El SVG es la ENTRADA: `branding-imagen.ts` lo rasteriza con sharp y en
 * `storage/branding/<tenantId>/` SOLO se escriben PNG — el SVG crudo se
 * guarda como fuente para regenerar pero JAMÁS se sirve (un SVG con scripts
 * servido como imagen ejecuta al navegarlo directo). La ruta pública de
 * assets está en src/app/branding/[slug]/[file]/route.ts.
 *
 * El sello `tenants.branding_logo_at` (NULL = sin branding; su epoch es la
 * versión de cache-busting) se escribe bajo `runWithPlatformTenant`:
 * `tenants_write` SOLO deja escribir a plataforma bajo RLS, con
 * `kind = 'business'` — el legado jamás se personaliza desde aquí.
 */

function brandingDir(tenantId: string): string {
  return path.join("storage", "branding", tenantId)
}

function brandingTmpDir(tenantId: string): string {
  return path.join("storage", "branding", `.tmp-${tenantId}`)
}

/**
 * Invalida AMBAS cachés del tenant (id y slug): la ruta pública del asset,
 * el login y la resolución host→tenant leen por SLUG (caché 30 s por
 * proceso) — invalidar solo por id dejaba 30 s de logo roto tras save/clear
 * (la cabecera mostraba el `?v=` nuevo con la fila slug vieja en 404).
 * El slug de la fila cacheada basta: jamás cambia.
 */
async function invalidarCacheTenant(tenantId: string): Promise<void> {
  const { findTenantById, invalidateTenantCache } = await import(
    "@/server/tenant/context"
  )
  const tenant = await findTenantById(tenantId).catch(() => null)
  invalidateTenantCache({ id: tenantId, slug: tenant?.slug })
}

export interface BrandingLogoInput {
  data: Buffer
  mimeType: string | null
  fileName: string
}

/**
 * Guarda (o reemplaza) el logo del negocio: valida forma y tamaño, genera
 * los PNG, escribe los archivos y sella la columna. Reemplazar sobreescribe
 * (nombres fijos, sin huérfanos). Devuelve el sello ISO para la UI.
 */
export async function saveTenantBrandingLogo(
  tenantId: string,
  input: BrandingLogoInput
): Promise<{ logoAt: string }> {
  const isSvg =
    (input.mimeType ?? "").toLowerCase() === "image/svg+xml" ||
    input.fileName.toLowerCase().endsWith(".svg")
  if (!isSvg) {
    throw new AppError(
      422,
      "formato_invalido",
      "El logo debe ser un archivo SVG (formato vectorial)."
    )
  }
  if (input.data.length === 0) {
    throw new AppError(422, "svg_vacio", "El archivo está vacío.")
  }
  if (input.data.length > BRANDING_SVG_MAX_BYTES) {
    throw new AppError(
      422,
      "svg_demasiado_pesado",
      "El SVG supera el máximo de 256 KB. Simplifica el vector (paths optimizados)."
    )
  }

  let pngs: Awaited<ReturnType<typeof generarPngsDeBranding>>
  try {
    pngs = await generarPngsDeBranding(input.data)
  } catch (error) {
    if (error instanceof BrandingImagenError) {
      throw new AppError(422, error.code, error.message)
    }
    throw error
  }

  // Swap seguro: los PNG nuevos van a un directorio TEMPORAL y solo se
  // copian al directorio vivo tras un UPDATE exitoso — un fallo de BD jamás
  // destruye el logo vigente (mismos nombres fijos: sobreescribir en vivo
  // antes del sello dejaba «sello viejo sin archivos» ante cualquier error).
  const dir = brandingDir(tenantId)
  const tmp = brandingTmpDir(tenantId)
  await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  await mkdir(tmp, { recursive: true })
  await Promise.all([
    writeFile(path.join(tmp, "logo.png"), pngs.logo),
    writeFile(path.join(tmp, "icon-192.png"), pngs.icono192),
    writeFile(path.join(tmp, "icon-512.png"), pngs.icono512),
    writeFile(path.join(tmp, "icon-maskable-512.png"), pngs.maskable),
    writeFile(path.join(tmp, "logo.svg"), input.data),
  ])

  try {
    const { pool } = await import("@/server/db")
    const { runWithPlatformTenant } = await import("@/server/tenant/context")
    const result = await runWithPlatformTenant(tenantId, () =>
      pool.query<{ branding_logo_at: Date }>(
        `UPDATE tenants
            SET branding_logo_at = now(), updated_at = now()
          WHERE id = $1::uuid AND kind = 'business'
          RETURNING branding_logo_at`,
        [tenantId]
      )
    )
    const row = result.rows[0]
    if (!row) {
      throw new AppError(
        404,
        "tenant_no_encontrado",
        "El tenant no existe o no es un negocio."
      )
    }
    await cp(tmp, dir, { recursive: true })
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
    await invalidarCacheTenant(tenantId)
    return { logoAt: new Date(row.branding_logo_at).toISOString() }
  } catch (error) {
    // Sin sello nuevo, el directorio vivo queda INTACTO (logo anterior
    // consistente con el sello anterior); solo se limpia el temporal.
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

/** Quita el logo del negocio (idempotente): sello NULL primero, archivos fuera después. */
export async function clearTenantBrandingLogo(tenantId: string): Promise<void> {
  // El sello va PRIMERO: si el UPDATE falla, sello y archivos siguen
  // consistentes (borrar archivos antes dejaba «sello viejo sin archivos»).
  const { pool } = await import("@/server/db")
  const { runWithPlatformTenant } = await import("@/server/tenant/context")
  await runWithPlatformTenant(tenantId, () =>
    pool.query(
      `UPDATE tenants
          SET branding_logo_at = NULL, updated_at = now()
        WHERE id = $1::uuid AND kind = 'business'`,
      [tenantId]
    )
  )
  await rm(brandingDir(tenantId), { recursive: true, force: true }).catch(
    () => undefined
  )
  await invalidarCacheTenant(tenantId)
}
