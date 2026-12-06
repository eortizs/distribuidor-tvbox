import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { listarMovimientos } from "@/server/recompensas/repository"
import { errorResponse } from "@/server/http"

export const instant = false

/**
 * GET /api/recompensas/movimientos?phone=&page=&pageSize= — kardex de
 * puntos (ledger APÉNDICE-SOLO; la corrección es un movimiento `ajuste`).
 * Sin `phone` lista el tenant completo (propietario y sucursal).
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const params = new URL(request.url).searchParams
    const phone = params.get("phone") ?? undefined
    const listado = await listarMovimientos({
      phone,
      page: Number(params.get("page")) || 1,
      pageSize: Number(params.get("pageSize")) || undefined,
    })
    return Response.json(
      { ok: true, data: listado.movimientos, total: listado.total },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
