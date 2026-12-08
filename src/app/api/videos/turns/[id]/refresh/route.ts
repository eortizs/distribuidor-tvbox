import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import {
  buscarTurno,
  limpiarNeedsRefresh,
  listarArtefactosDeTurno,
  persistirSnapshot,
} from "@/server/videos/repository"
import { turnoParaUi } from "@/server/videos/ui"
import { leer } from "@/server/videos/fal"
import { esTerminal, resumirSnapshot } from "@/lib/videos"

type RouteContext = { params: Promise<{ id: string }> }

/**
 * Re-lee el turno en fal y re-adjunta la observación: el re-fresh persiste
 * el snapshot vivo, limpia needs_refresh (el tick lo re-encola) y devuelve
 * el estado real. Nunca reporta fallo por la pérdida de observación.
 */
export async function POST(_request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    let turno = await buscarTurno(user.id, id)
    if (!turno) {
      throw new AppError(404, "not_found", "El turno no existe.")
    }
    if (esTerminal(turno.status) || !turno.falResponseId) {
      const artefactos = await listarArtefactosDeTurno(turno.id)
      return Response.json(
        { ok: true, data: { turno: turnoParaUi(turno, artefactos) } },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    try {
      const snap = await leer(turno.falResponseId)
      const patch = resumirSnapshot(snap)
      await persistirSnapshot(turno, patch, null)
    } catch (error) {
      // fal caído: conservar la marca y responder el estado guardado.
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          error: `videos: refresh_leer_failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
          turn_id: turno.id,
        })
      )
      const artefactos = await listarArtefactosDeTurno(turno.id)
      return Response.json(
        { ok: true, data: { turno: turnoParaUi(turno, artefactos) } },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    // Limpia la marca: el tick re-encola y la observación se re-adjunta.
    const reencolado = (await limpiarNeedsRefresh(user.id, turno.id)) ?? null
    turno = reencolado ?? (await buscarTurno(user.id, turno.id)) ?? turno
    const artefactos = await listarArtefactosDeTurno(turno.id)
    return Response.json(
      { ok: true, data: { turno: turnoParaUi(turno, artefactos) } },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
