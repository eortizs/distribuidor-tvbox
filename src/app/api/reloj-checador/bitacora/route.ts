import { connection } from "next/server"

import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { isOwnerRole } from "@/server/auth/types"
import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { normalizarFiltrosBitacora, RELOJ_LISTA_DEFAULT } from "@/lib/reloj-checador"
import {
  contarBitacora,
  contarRegistrosTenant,
  listarBitacora,
} from "@/server/reloj-checador/repository"

/**
 * GET /api/reloj-checador/bitacora?nombre=&desde=&hasta=&punto=&metodo=
 * &tipo=&limit=&offset= → { items, total, totalTenant }. El propietario ve
 * todo el tenant; la sucursal SOLO sus propios registros (el filtro por
 * user_id lo impone el servidor, jamás el cliente).
 */
export async function GET(request: Request) {
  try {
    await connection()
    const user = await requireApiUser("core")
    if (!user) return unauthorizedResponse()

    const params = new URL(request.url).searchParams
    const filtros = normalizarFiltrosBitacora({
      nombre: params.get("nombre") ?? undefined,
      desde: params.get("desde") ?? undefined,
      hasta: params.get("hasta") ?? undefined,
      punto: params.get("punto") ?? undefined,
      metodo: params.get("metodo") ?? undefined,
      tipo: params.get("tipo") ?? undefined,
      soloAnomalias: params.get("soloAnomalias") ?? undefined,
    })
    if (!filtros.ok) {
      throw new AppError(422, "filtros_invalidos", filtros.error)
    }

    const soloUserId = isOwnerRole(user.role) ? null : user.id
    const limit =
      Number(params.get("limit")) > 0
        ? Number(params.get("limit"))
        : RELOJ_LISTA_DEFAULT
    const offset = Math.max(0, Math.trunc(Number(params.get("offset")) || 0))

    const [items, total, totalTenant] = await Promise.all([
      listarBitacora(filtros.filtros, { limit, offset, soloUserId }),
      contarBitacora(filtros.filtros, { soloUserId }),
      contarRegistrosTenant(),
    ])

    return Response.json(
      { ok: true, data: { items, total, totalTenant } },
      { headers: { "Cache-Control": "private, no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
