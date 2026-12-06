import { validarConfigInput } from "@/lib/recompensas"
import {
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { obtenerConfig, guardarConfig } from "@/server/recompensas/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * Regla del programa de Recompensas. GET: cualquier usuario del tenant con
 * el módulo visible (la vista la necesita para la vista previa en vivo).
 * PUT: solo propietario — { activo, mxnPorPunto, version } bajo
 * compare-and-swap (version null = primera creación; 409 con la vigente).
 */
export async function GET() {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const config = await obtenerConfig()
    return Response.json(
      { ok: true, data: { config } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requireAdminApiUser("core")
    if (!user) return unauthorizedResponse()

    const body = await readJsonBody(request)
    if (!body.ok) return body.response

    const validacion = validarConfigInput(body.body)
    if (!validacion.ok) throw new AppError(422, validacion.code, validacion.error)

    const rawVersion = (body.body as Record<string, unknown>).version
    const version =
      rawVersion == null
        ? null
        : Number.isInteger(Number(rawVersion)) && Number(rawVersion) > 0
          ? Number(rawVersion)
          : null

    const config = await guardarConfig(validacion.valor, user.id, version)
    return Response.json(
      { ok: true, data: { config } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
