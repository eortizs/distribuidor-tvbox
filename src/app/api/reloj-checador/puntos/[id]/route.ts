import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { actualizarPunto } from "@/server/reloj-checador/repository"
import { validarPuntoInput } from "@/lib/reloj-checador"

type RouteContext = { params: Promise<{ id: string }> }

function versionDe(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1
    ? raw
    : null
}

/**
 * PATCH /api/reloj-checador/puntos/[id] { nombre, lat?, lng?, activo, modo?,
 * version } → punto actualizado con compare-and-swap: 409 con la fila
 * vigente en `details.punto` si cambió en otro dispositivo; 404 sin oráculo
 * para ids ajenos (RLS). Solo propietario. El modo (`doble`|`simple`) lo
 * valida `validarPuntoInput`: en doble exige coordenadas; en simple son
 * opcionales (una sola coordenada o (0,0) se rechazan igual).
 */
export async function PATCH(request: Request, ctx: RouteContext) {
  try {
    await connection()
    const admin = await requireAdminApiUser("core")
    if (!admin) {
      const user = await requireApiUser("core")
      if (!user) return unauthorizedResponse()
      return forbiddenResponse()
    }

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const data = (body.body ?? {}) as Record<string, unknown>
    const version = versionDe(data.version)
    if (version === null) {
      throw new AppError(
        422,
        "version_invalida",
        "La versión del punto es inválida; recarga la lista."
      )
    }
    const validacion = validarPuntoInput(data)
    if (!validacion.ok) {
      throw new AppError(422, validacion.code, validacion.error)
    }

    const { id } = await ctx.params
    const punto = await actualizarPunto(id, validacion.punto, version, admin.id)
    return Response.json(
      { ok: true, data: punto },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
