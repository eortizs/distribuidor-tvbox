import { validarPromocionInput } from "@/lib/promociones"
import {
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import {
  crearPromocion,
  listarPromociones,
} from "@/server/recompensas/promociones"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * Promociones por artículo (2x1 / 3x2). GET: cualquier usuario del tenant
 * con el módulo visible. POST: solo propietario — { articuloId, tipo,
 * unidadesMax?, desde?, hasta?, activa? } con UNA promoción por artículo
 * (409 `articulo_ya_promocion`).
 */
export async function GET() {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const { items, hoyIso } = await listarPromociones()
    return Response.json(
      { ok: true, data: items, hoyIso },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAdminApiUser("core")
    if (!user) return unauthorizedResponse()
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const validacion = validarPromocionInput(body.body)
    if (!validacion.ok) throw new AppError(422, validacion.code, validacion.error)
    const promocion = await crearPromocion(validacion.valor, user.id)
    return Response.json(
      { ok: true, data: promocion },
      { status: 201, headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
