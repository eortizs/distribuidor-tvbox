import { connection } from "next/server"

import {
  forbiddenResponse,
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { actualizarModoDeTodos } from "@/server/reloj-checador/repository"
import { normalizarModo } from "@/lib/reloj-checador"

/**
 * Acción MASIVA del propietario: cambia el MODO de validación de TODOS los
 * puntos de acceso del negocio («doble» = QR + ubicación en vivo con
 * geocerca; «simple» = cualquiera de los dos). Ir a «doble» con puntos sin
 * coordenadas responde 422 `puntos_sin_coordenadas` con la lista (los
 * puntos quedan como están).
 */
export async function POST(request: Request) {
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
    const modo = normalizarModo((body.body as Record<string, unknown> | null)?.modo)
    if (modo === null) {
      throw new AppError(
        422,
        "modo_invalido",
        "El modo de validación no es válido (doble o simple)."
      )
    }
    const resultado = await actualizarModoDeTodos(modo, admin.id)
    return Response.json(
      { ok: true, data: resultado },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
