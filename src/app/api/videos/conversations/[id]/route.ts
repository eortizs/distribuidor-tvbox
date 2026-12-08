import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { borrarConversacion, obtenerConversacion, turnoActivoDe } from "@/server/videos/repository"
import { turnoParaUi } from "@/server/videos/ui"
import { borrarConversacion as borrarEnFal } from "@/server/videos/fal"

type RouteContext = { params: Promise<{ id: string }> }

/** Conversación con turnos y artefactos. */
export async function GET(_request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    const data = await obtenerConversacion(user.id, id)
    if (!data) {
      throw new AppError(404, "not_found", "La conversación no existe.")
    }
    const artefactosPorTurno = new Map<string, typeof data.artefactos>()
    for (const artefacto of data.artefactos) {
      const lista = artefactosPorTurno.get(artefacto.turnId) ?? []
      lista.push(artefacto)
      artefactosPorTurno.set(artefacto.turnId, lista)
    }
    return Response.json(
      {
        ok: true,
        data: {
          conversacion: {
            id: data.conversacion.id,
            title: data.conversacion.title,
            createdAt: data.conversacion.createdAt,
            updatedAt: data.conversacion.updatedAt,
          },
          turnos: data.turnos.map((turno) =>
            turnoParaUi(turno, artefactosPorTurno.get(turno.id) ?? [])
          ),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}

/** Baja suave; 409 con turno en curso; fal se borra best-effort. */
export async function DELETE(_request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    const data = await obtenerConversacion(user.id, id)
    if (!data) {
      throw new AppError(404, "not_found", "La conversación no existe.")
    }
    const activo = await turnoActivoDe(user.id)
    if (activo && activo.conversationId === id) {
      throw new AppError(
        409,
        "turno_en_curso",
        "Hay un turno en curso: cancélalo antes de borrar la conversación."
      )
    }
    const borrada = await borrarConversacion(user.id, id)
    if (!borrada) {
      throw new AppError(404, "not_found", "La conversación no existe.")
    }
    const falId = data.conversacion.falConversationId
    if (falId) {
      await borrarEnFal(falId).catch(() => {})
    }
    return Response.json(
      { ok: true, data: { id } },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
