import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import {
  buscarTurno,
  guardarRespuesta,
} from "@/server/videos/repository"
import { turnoParaUi } from "@/server/videos/ui"
import { validarRespuestaPendiente, type PendienteResumen } from "@/lib/videos"

type RouteContext = { params: Promise<{ id: string }> }

interface CuerpoAnswer {
  inputRequestId?: unknown
  answer?: unknown
}

/**
 * Entrega la respuesta del usuario a una pregunta/aprobación pendiente.
 * Persiste la respuesta (idempotente por answered_at) y RE-ENCOLA la
 * observación: el runner del proceso es quien la envía a fal (202).
 */
export async function POST(request: Request, ctx: RouteContext) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    const { id } = await ctx.params
    const turno = await buscarTurno(user.id, id)
    if (!turno) {
      throw new AppError(404, "not_found", "El turno no existe.")
    }
    if (!turno.falResponseId) {
      throw new AppError(
        409,
        "turno_sin_enviar",
        "El turno aún no llegó al agente; espera un momento."
      )
    }
    if (turno.status !== "waiting_for_input") {
      throw new AppError(
        409,
        "turno_no_espera",
        "El turno no está esperando una respuesta."
      )
    }

    // Idempotencia: si ESA solicitud ya fue respondida, devolver el turno.
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const raw = (body.body ?? {}) as CuerpoAnswer
    const inputRequestId =
      typeof raw.inputRequestId === "string" ? raw.inputRequestId : ""
    const wrapper = turno.answer as
      | { inputRequestId?: string }
      | null
    if (turno.answeredAt && wrapper?.inputRequestId === inputRequestId) {
      return Response.json(
        { ok: true, data: { turno: turnoParaUi(turno, []) } },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      )
    }

    const validada = validarRespuestaPendiente(
      turno.pendingInputs as PendienteResumen[],
      raw
    )
    if (!validada.ok) {
      throw new AppError(422, "respuesta_invalida", validada.error)
    }

    const guardado = await guardarRespuesta(
      user.id,
      turno.id,
      validada.inputRequestId,
      { inputRequestId: validada.inputRequestId, answer: validada.answer }
    )
    if (!guardado) {
      throw new AppError(
        409,
        "turno_no_espera",
        "La respuesta ya fue registrada o el turno ya no la espera."
      )
    }

    // La observación queda re-encolada: el tick del runner la retoma y es
    // quien llama a fal. La respuesta viaja en la fila (answer).
    return Response.json(
      { ok: true, data: { turno: turnoParaUi(guardado, []) } },
      { status: 202, headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
