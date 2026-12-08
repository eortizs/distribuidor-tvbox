import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import {
  buscarTurno,
  cancelarTurnoLocal,
  listarArtefactosDeTurno,
} from "@/server/videos/repository"
import { turnoParaUi } from "@/server/videos/ui"
import { cancelar } from "@/server/videos/fal"

type RouteContext = { params: Promise<{ id: string }> }

/**
 * Cancela un turno. Sin envío a fal → `cancelled` local al instante; con
 * envío → `responses.cancel` en fal (la observación persiste el snapshot
 * `cancelled`; jamás lo pisa la guarda `status <> 'cancelled'`).
 */
export async function POST(_request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    const turno = await buscarTurno(user.id, id)
    if (!turno) {
      throw new AppError(404, "not_found", "El turno no existe.")
    }
    if (["completed", "incomplete", "failed", "cancelled"].includes(turno.status)) {
      return Response.json(
        { ok: true, data: { turno: turnoParaUi(turno, []) } },
        { headers: { "Cache-Control": "no-store" } }
      )
    }
    let actual = turno
    if (!turno.falResponseId) {
      actual = (await cancelarTurnoLocal(user.id, turno.id)) ?? turno
    } else {
      await cancelar(turno.falResponseId).catch((error: unknown) => {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            error: `videos: cancel_fal_failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
            turn_id: turno.id,
          })
        )
      })
    }
    const artefactos = await listarArtefactosDeTurno(turno.id)
    return Response.json(
      { ok: true, data: { turno: turnoParaUi(actual, artefactos) } },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
