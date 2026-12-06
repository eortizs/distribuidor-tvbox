import { costoSugeridoEnPuntos, validarRecompensaInput } from "@/lib/recompensas"
import {
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import {
  crearRecompensa,
  listarCatalogo,
  obtenerConfig,
} from "@/server/recompensas/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * Catálogo de canje. GET: cualquier usuario — recompensas con stock
 * elegible resuelto en la consulta. POST: solo propietario — alta con UNA
 * recompensa por artículo (409 `articulo_ya_canjeable`) y tope de catálogo.
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const params = new URL(request.url).searchParams
    const [{ items, hoyIso }, config] = await Promise.all([
      listarCatalogo({ q: params.get("q") ?? undefined }),
      obtenerConfig(),
    ])
    // El sugerido viaja listo para prellenar el sheet del panel.
    const divisor = config?.mxnPorPunto ?? 10
    const itemsConSugerido = items.map((item) => ({
      ...item,
      puntosSugeridos: costoSugeridoEnPuntos(item.precioUnitario, divisor),
    }))
    return Response.json(
      { ok: true, data: itemsConSugerido, hoyIso },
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
    const validacion = validarRecompensaInput(body.body)
    if (!validacion.ok) throw new AppError(422, validacion.code, validacion.error)
    const recompensa = await crearRecompensa(validacion.valor, user.id)
    return Response.json(
      { ok: true, data: recompensa },
      { status: 201, headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
