import { esUuidRecompensa } from "@/lib/recompensas"
import {
  requireAdminApiUser,
  requireApiUser,
  unauthorizedResponse,
} from "@/server/auth/api"
import {
  agregarExclusion,
  listarExclusiones,
  quitarExclusion,
} from "@/server/recompensas/repository"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"

export const instant = false

/**
 * Artículos que NO acumulan puntos (lista de excepción; por defecto todos
 * acumulan). GET: cualquier usuario; POST/DELETE: solo propietario. El
 * DELETE es la operación natural de quitar la excepción (el INSERT es
 * idempotente).
 */
export async function GET() {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const exclusiones = await listarExclusiones()
    return Response.json(
      { ok: true, data: exclusiones },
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
    const articuloId = (body.body as Record<string, unknown>).articuloId
    if (!esUuidRecompensa(articuloId)) {
      throw new AppError(422, "articulo_invalido", "Elige un artículo del catálogo.")
    }
    await agregarExclusion(articuloId, user.id)
    const exclusiones = await listarExclusiones()
    return Response.json(
      { ok: true, data: exclusiones },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireAdminApiUser("core")
    if (!user) return unauthorizedResponse()
    const params = new URL(request.url).searchParams
    const articuloId = params.get("articuloId")
    if (!esUuidRecompensa(articuloId)) {
      throw new AppError(422, "articulo_invalido", "Elige un artículo del catálogo.")
    }
    await quitarExclusion(articuloId)
    const exclusiones = await listarExclusiones()
    return Response.json(
      { ok: true, data: exclusiones },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
