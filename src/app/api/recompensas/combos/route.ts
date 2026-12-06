import { validarComboInput } from "@/lib/promociones"
import {
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import { crearCombo, listarCombos } from "@/server/recompensas/promociones"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * Combos / paquetes del negocio. GET: cualquier usuario del tenant con el
 * módulo visible (renglones, precio de lista y ahorro ya resueltos). POST:
 * solo propietario — { nombre, items: [{ articuloId, cantidad }], precio,
 * unidadesMax?, desde?, hasta?, activo? }.
 */
export async function GET() {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const { items, hoyIso } = await listarCombos()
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
    const validacion = validarComboInput(body.body)
    if (!validacion.ok) throw new AppError(422, validacion.code, validacion.error)
    const combo = await crearCombo(validacion.valor, user.id)
    return Response.json(
      { ok: true, data: combo },
      { status: 201, headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
