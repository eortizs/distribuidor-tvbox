import { isOwnerRole } from "@/server/auth/types"
import { requireApiUser, unauthorizedResponse } from "@/server/auth/api"
import { errorResponse, readJsonBody } from "@/server/http"
import { getUserFile } from "@/server/storage/user-files"
import { AppError } from "@/server/umejson/types"
import {
  buscarTurnoPorRequestId,
  contarTurnosUltimaHora,
  crearConversacionConTurno,
  gastoUltimos30Dias,
  turnoActivoDe,
  type AttachmentMeta,
} from "@/server/videos/repository"
import { turnoParaUi } from "@/server/videos/ui"
import { tituloDePrompt, validarTurnoInput } from "@/lib/videos"
import {
  MAX_VIDEO_AGENT_ATTACHMENT_BYTES,
  MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES,
  VIDEO_AGENT_ATTACHMENT_TYPES,
} from "@/lib/attachments"
import {
  presupuestoUsd,
  turnosPorHora,
  videosConfigurado,
} from "@/lib/videos"

interface CuerpoTurno {
  requestId?: unknown
  conversationId?: unknown
  text?: unknown
  attachmentFileIds?: unknown
  confirmBeforeGenerating?: unknown
}

const REQUEST_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Valida los adjuntos contra user_files: UUID, dueño, kind attachment,
 * mime aceptado y topes por archivo/total. Devuelve los metadatos que
 * guarda la fila (el runner lee los bytes por id).
 */
async function validarAdjuntos(
  userId: string,
  ids: string[]
): Promise<AttachmentMeta[]> {
  const metas: AttachmentMeta[] = []
  let total = 0
  for (const id of ids) {
    const file = await getUserFile(userId, id)
    if (!file || file.kind !== "attachment") {
      throw new AppError(422, "adjunto_invalido", "Algún archivo adjunto no existe.")
    }
    if (
      !VIDEO_AGENT_ATTACHMENT_TYPES.includes(
        file.mimeType as (typeof VIDEO_AGENT_ATTACHMENT_TYPES)[number]
      )
    ) {
      throw new AppError(
        422,
        "adjunto_invalido",
        "Solo se admiten imágenes (JPEG, PNG, WebP), video (MP4, MPEG) y audio WAV."
      )
    }
    if (file.sizeBytes > MAX_VIDEO_AGENT_ATTACHMENT_BYTES) {
      throw new AppError(
        422,
        "adjunto_invalido",
        "Algún archivo supera el tope de 10 MB."
      )
    }
    total += file.sizeBytes
    if (total > MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES) {
      throw new AppError(
        422,
        "adjunto_invalido",
        `Los adjuntos suman más de ${Math.round(MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES / (1024 * 1024))} MB.`
      )
    }
    metas.push({
      id: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    })
  }
  return metas
}

/** Crea (o re-playea) un turno: 202 con el turno en cola. */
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

    // Idempotencia por requestId ANTES de los topes: un doble envío devuelve
    // el turno ORIGINAL (200) sin segundo gasto ni 409 de turno en curso.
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

    const entrada = validarTurnoInput({
      texto: raw.text,
      adjuntos: raw.attachmentFileIds,
    })
    if (!entrada.ok) {
      throw new AppError(422, "entrada_invalida", entrada.error)
    }

    const adjuntos = await validarAdjuntos(user.id, entrada.input.adjuntos)

    const confirmar = raw.confirmBeforeGenerating !== false
    const conversationId =
      typeof raw.conversationId === "string" && raw.conversationId
        ? raw.conversationId
        : null

    // Un turno a la vez por usuario.
    const activo = await turnoActivoDe(user.id)
    if (activo) {
      throw new AppError(
        409,
        "turno_en_curso",
        "Ya tienes un turno en curso; espera a que termine o cancélalo."
      )
    }

    // Topes por usuario (el propietario está exento: su cuenta paga).
    if (!isOwnerRole(user.role)) {
      const turnos = await contarTurnosUltimaHora(user.id)
      if (turnos >= turnosPorHora()) {
        throw new AppError(
          429,
          "limite_turnos",
          "Alcanzaste el límite de turnos por hora; intenta más tarde."
        )
      }
      const gasto = await gastoUltimos30Dias(user.id)
      if (gasto >= presupuestoUsd()) {
        throw new AppError(
          422,
          "presupuesto_agotado",
          "Alcanzaste tu presupuesto de los últimos 30 días."
        )
      }
    }

    // Idempotencia por requestId: un doble envío devuelve el turno ORIGINAL
    // (200) sin segundo gasto; la creación nueva responde 202.
    const creado = await crearConversacionConTurno({
      userId: user.id,
      titulo: tituloDePrompt(entrada.input.texto),
      texto: entrada.input.texto,
      adjuntos,
      confirmarAntesDeGenerar: confirmar,
      requestId,
      conversationId,
    })
    if (!creado) {
      throw new AppError(404, "not_found", "La conversación no existe.")
    }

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
