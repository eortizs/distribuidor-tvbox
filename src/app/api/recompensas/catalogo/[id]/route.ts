import { validarRecompensaInput, validarVersionRecompensa } from "@/lib/recompensas"
import { requireAdminApiUser, unauthorizedResponse } from "@/server/auth/api"
import { actualizarRecompensa } from "@/server/recompensas/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

type RouteContext = { params: Promise<{ id: string }> }

/**
 * PATCH /api/recompensas/catalogo/[id]: edición COMPLETA de una recompensa
 * bajo compare-and-swap por `version` (409 con la fila vigente). Solo
 * propietario — pausar es `activa: false` (sin DELETE).
 */
export async function PATCH(request: Request, ctx: RouteContext) {
  try {
    const user = await requireAdminApiUser("core")
    if (!user) return unauthorizedResponse()
    const body = await readJsonBody(request)
    if (!body.ok) return body.response

    const raw = body.body as Record<string, unknown>
    const validacion = validarRecompensaInput(raw)
    if (!validacion.ok) throw new AppError(422, validacion.code, validacion.error)
    const version = validarVersionRecompensa(raw.version)
    if (!version) {
      throw new AppError(
        422,
        "version_requerida",
        "Falta la versión de la recompensa (recarga e intenta de nuevo)."
      )
    }

    const { id } = await ctx.params
    const recompensa = await actualizarRecompensa(
      id,
      validacion.valor,
      version,
      user.id
    )
    return Response.json(
      { ok: true, data: recompensa },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
