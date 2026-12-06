import { validarAjusteInput } from "@/lib/recompensas"
import { requireAdminApiUser, unauthorizedResponse } from "@/server/auth/api"
import { ajustarPuntos } from "@/server/recompensas/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * POST /api/recompensas/ajustar { phone, delta, motivo } — corrección manual
 * de puntos, SOLO propietario, motivo obligatorio (queda en el kardex).
 * Delta ± entero; el CHECK de saldo no negativo de la tabla es la red final.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAdminApiUser("core")
    if (!user) return unauthorizedResponse()
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const validacion = validarAjusteInput(body.body)
    if (!validacion.ok) throw new AppError(422, validacion.code, validacion.error)
    const resultado = await ajustarPuntos(validacion.valor, user.id)
    return Response.json(
      { ok: true, data: resultado },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
