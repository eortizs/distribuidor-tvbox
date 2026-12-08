import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { turnoParaUi } from "@/server/videos/ui"
import { crearTurno, REQUEST_ID_RE } from "@/server/videos/turnos"
import { tituloDePrompt, validarTurnoInput, videosConfigurado } from "@/lib/videos"

interface CuerpoTurno {
  requestId?: unknown
  conversationId?: unknown
  text?: unknown
  attachmentFileIds?: unknown
  confirmBeforeGenerating?: unknown
}

/** Crea (o re-playea) un turno del chat: 202 con el turno en cola. */
export async function POST(request: Request) {
  try {
    const user = await requireApiUser("general")
    if (!user) return unauthorizedResponse()

    if (!videosConfigurado()) {
      throw new AppError(
        503,
        "agente_no_configurado",
        "El agente de videos no está configurado en el servidor."
      )
    }

    const body = await readJsonBody(request)
    if (!body.ok) return body.response
    const raw = (body.body ?? {}) as CuerpoTurno

    const requestId = typeof raw.requestId === "string" ? raw.requestId : ""
    if (!REQUEST_ID_RE.test(requestId)) {
      throw new AppError(422, "entrada_invalida", "Falta el identificador del envío.")
    }

    const entrada = validarTurnoInput({
      texto: raw.text,
      adjuntos: raw.attachmentFileIds,
    })
    if (!entrada.ok) {
      throw new AppError(422, "entrada_invalida", entrada.error)
    }

    // Idempotencia, adjuntos, turno único y topes: `crearTurno`.
    const creado = await crearTurno({
      userId: user.id,
      role: user.role,
      requestId,
      titulo: tituloDePrompt(entrada.input.texto),
      texto: entrada.input.texto,
      attachmentFileIds: entrada.input.adjuntos,
      ajustes: null,
      confirmarAntesDeGenerar: raw.confirmBeforeGenerating !== false,
      conversationId:
        typeof raw.conversationId === "string" && raw.conversationId
          ? raw.conversationId
          : null,
    })

    return Response.json(
      {
        ok: true,
        data: {
          turno: turnoParaUi(creado.turno, []),
          conversationId: creado.conversationId,
          replayed: creado.replayed,
        },
      },
      {
        status: creado.replayed ? 200 : 202,
        headers: { "Cache-Control": "no-store" },
      }
    )
  } catch (error) {
    return errorResponse(error)
  }
}
