import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { listarClientes } from "@/server/recompensas/repository"
import { errorResponse } from "@/server/http"

export const instant = false

/**
 * GET /api/recompensas/clientes?q=&page=&pageSize= — monederos del tenant
 * con nombre (lealtad → payer_name) y estado de lealtad resueltos.
 * Consulta para cualquier usuario del tenant con el módulo visible.
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()
    const params = new URL(request.url).searchParams
    const listado = await listarClientes({
      q: params.get("q") ?? undefined,
      page: Number(params.get("page")) || 1,
      pageSize: Number(params.get("pageSize")) || undefined,
    })
    return Response.json(
      { ok: true, data: listado.clientes, total: listado.total, page: listado.page, pageSize: listado.pageSize },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
