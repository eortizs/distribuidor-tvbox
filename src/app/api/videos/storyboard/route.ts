import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { AppError } from "@/server/umejson/types"
import { turnoParaUi } from "@/server/videos/ui"
import { modeloEnCatalogo, obtenerVocesDeModelo } from "@/server/videos/modelos"
import { buscarTurnoPorRequestId } from "@/server/videos/repository"
import { crearTurno, REQUEST_ID_RE } from "@/server/videos/turnos"
import {
  ajustesDeStoryboard,
  compilarBrief,
  normalizarStoryboard,
  resumenDeStoryboard,
} from "@/lib/video-storyboard"
import { tituloDePrompt, VIDEO_PROMPT_MAX, videosConfigurado } from "@/lib/videos"

interface CuerpoStoryboard {
  requestId?: unknown
  storyboard?: unknown
  confirmBeforeGenerating?: unknown
}

/**
 * Crea un turno a partir del formulario Storyboard: valida el formulario,
 * lo compila en el brief que lee fal Agent, fija formato y modelos como
 * overrides de generación y abre una conversación NUEVA (el storyboard es
 * un guion completo). 202 con el turno en cola; 200 si es un re-envío.
 */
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
    const raw = (body.body ?? {}) as CuerpoStoryboard

    const requestId = typeof raw.requestId === "string" ? raw.requestId : ""
    if (!REQUEST_ID_RE.test(requestId)) {
      throw new AppError(422, "entrada_invalido", "Falta el identificador del envío.")
    }

    // Un doble envío devuelve el turno ORIGINAL antes de cualquier otra
    // validación (el catálogo pudo cambiar entre ambos intentos).
    const existente = await buscarTurnoPorRequestId(user.id, requestId)
    if (existente) {
      return Response.json(
        {
          ok: true,
          data: {
            turno: turnoParaUi(existente, []),
            conversationId: existente.conversationId,
            replayed: true,
          },
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      )
    }

    const { storyboard, errores } = normalizarStoryboard(raw.storyboard)
    if (!storyboard) {
      throw new AppError(
        422,
        "storyboard_invalido",
        errores[0]?.mensaje ?? "El storyboard está incompleto.",
        { errores }
      )
    }

    // Los modelos deben seguir en el catálogo del agente (el formulario
    // solo ofrece esos; una pestaña vieja puede traer uno ya retirado).
    const [vozValida, musicaValida] = await Promise.all([
      modeloEnCatalogo(storyboard.vozModelo, "voz"),
      modeloEnCatalogo(storyboard.musicaModelo, "musica"),
    ])
    if (!vozValida) {
      throw new AppError(
        422,
        "modelo_no_disponible",
        "Ese modelo de voz ya no está disponible; vuelve a cargar el formulario."
      )
    }
    if (!musicaValida) {
      throw new AppError(
        422,
        "modelo_no_disponible",
        "Ese modelo de música ya no está disponible; vuelve a cargar el formulario."
      )
    }

    const revisar = raw.confirmBeforeGenerating !== false
    const brief = compilarBrief(storyboard, revisar)
    if (brief.length > VIDEO_PROMPT_MAX) {
      throw new AppError(
        422,
        "storyboard_invalido",
        "El storyboard es demasiado extenso; recorta las descripciones o quita escenas."
      )
    }

    // El campo de voz del esquema fija la Voice ID como override; si el
    // esquema no se puede leer, el turno sale con el modelo fijado y la voz
    // en el brief (jamás bloquea el envío).
    const voces = await obtenerVocesDeModelo(storyboard.vozModelo).catch(
      () => null
    )

    const creado = await crearTurno({
      userId: user.id,
      role: user.role,
      requestId,
      titulo: tituloDePrompt(brief),
      texto: brief,
      attachmentFileIds: [],
      ajustes: {
        ajustes: ajustesDeStoryboard(storyboard, voces?.campoVoz ?? null),
        storyboard: resumenDeStoryboard(storyboard),
      },
      confirmarAntesDeGenerar: revisar,
      conversationId: null,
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
