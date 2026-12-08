import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { entregarRespuestasAhora } from "@/server/videos/answers"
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
 * Persiste la respuesta (idempotente por pending id), responde 202 y dispara
 * su envío a fal en cuanto queda guardada (`videos/answers.ts`); el tick del
 * runner es la red de seguridad.
 *
 * NO se exige `status = 'waiting_for_input'`: fal puede PRE-REGISTRAR las
 * aprobaciones de un plan completo mientras su fase sigue en `running` (la
 * UI muestra las tarjetas igual). La validez la decide el pending id.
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

    // Idempotencia: si ESA solicitud ya fue respondida, devolver el turno.
    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const raw = (body.body ?? {}) as CuerpoAnswer
    const inputRequestId =
      typeof raw.inputRequestId === "string" ? raw.inputRequestId : ""
    const wrapper = turno.answer as
      | {
          inputRequestId?: string
          delivered_at?: string | null
          delivery_error?: string | null
        }
      | null
    if (turno.answeredAt && wrapper?.inputRequestId === inputRequestId) {
      return Response.json(
        { ok: true, data: { turno: turnoParaUi(turno, []) } },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      )
    }
    // La fila guarda UNA respuesta: si otra sigue en camino, no se pisa.
    if (
      turno.answeredAt &&
      wrapper?.inputRequestId &&
      wrapper.inputRequestId !== inputRequestId &&
      !wrapper.delivered_at &&
      !wrapper.delivery_error
    ) {
      throw new AppError(
        409,
        "respuesta_en_camino",
        "Tu respuesta anterior aún se está entregando al agente; espera unos segundos e intenta de nuevo."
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
        "respuesta_no_registrada",
        "La respuesta ya fue registrada o la solicitud ya no está pendiente."
      )
    }

    // Entrega INMEDIATA y desacoplada: con varios pendientes el usuario
    // aprueba una tarjeta tras otra sin esperar el siguiente tick (5 s).
    // Si falla, el tick del runner la retoma.
    if (user.tenantId) {
      entregarRespuestasAhora(user.tenantId)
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
