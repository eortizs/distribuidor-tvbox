/**
 * Creación de un turno del módulo Videos, compartida por el chat
 * (`POST /api/videos/turns`) y por el Storyboard (`POST
 * /api/videos/storyboard`): idempotencia por requestId, un turno a la vez por
 * usuario y topes por usuario. Las rutas validan su entrada y llaman aquí.
 */

import { isOwnerRole } from "@/server/auth/types"
import { AppError } from "@/server/umejson/types"
import { getUserFile } from "@/server/storage/user-files"
import {
  buscarTurnoPorRequestId,
  contarTurnosUltimaHora,
  crearConversacionConTurno,
  gastoUltimos30Dias,
  turnoActivoDe,
  type AttachmentMeta,
  type TurnoCreado,
} from "@/server/videos/repository"
import { presupuestoUsd, turnosPorHora } from "@/lib/videos"
import {
  MAX_VIDEO_AGENT_ATTACHMENT_BYTES,
  MAX_VIDEO_AGENT_ATTACHMENT_TOTAL_BYTES,
  VIDEO_AGENT_ATTACHMENT_TYPES,
} from "@/lib/attachments"

export const REQUEST_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Valida los adjuntos contra user_files: UUID, dueño, kind attachment,
 * mime aceptado y topes por archivo/total. Devuelve los metadatos que
 * guarda la fila (el runner lee los bytes por id).
 */
export async function validarAdjuntos(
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

export interface SolicitudTurno {
  userId: string
  role: string
  requestId: string
  /** Título de la conversación cuando se crea una nueva. */
  titulo: string
  texto: string
  /** Ids de user_files ya validados en forma (UUID) por la ruta. */
  attachmentFileIds: string[]
  /** Ajustes de generación del turno (null en el chat libre). */
  ajustes: unknown | null
  confirmarAntesDeGenerar: boolean
  conversationId: string | null
}

/**
 * Crea la conversación (si hace falta) y el turno en una transacción.
 * Devuelve `replayed: true` cuando el requestId ya existía (doble envío: el
 * turno ORIGINAL, sin segundo gasto).
 */
export async function crearTurno(
  solicitud: SolicitudTurno
): Promise<TurnoCreado> {
  const { userId, role, requestId } = solicitud

  // Idempotencia por requestId ANTES de los topes: un doble envío devuelve
  // el turno ORIGINAL sin segundo gasto ni 409 de turno en curso.
  const existente = await buscarTurnoPorRequestId(userId, requestId)
  if (existente) {
    return {
      turno: existente,
      conversationId: existente.conversationId,
      replayed: true,
    }
  }

  const adjuntos = await validarAdjuntos(userId, solicitud.attachmentFileIds)

  // Un turno a la vez por usuario.
  const activo = await turnoActivoDe(userId)
  if (activo) {
    throw new AppError(
      409,
      "turno_en_curso",
      "Ya tienes un turno en curso; espera a que termine o cancélalo."
    )
  }

  // Topes por usuario (el propietario está exento: su cuenta paga).
  if (!isOwnerRole(role)) {
    const turnos = await contarTurnosUltimaHora(userId)
    if (turnos >= turnosPorHora()) {
      throw new AppError(
        429,
        "limite_turnos",
        "Alcanzaste el límite de turnos por hora; intenta más tarde."
      )
    }
    const gasto = await gastoUltimos30Dias(userId)
    if (gasto >= presupuestoUsd()) {
      throw new AppError(
        422,
        "presupuesto_agotado",
        "Alcanzaste tu presupuesto de los últimos 30 días."
      )
    }
  }

  const creado = await crearConversacionConTurno({
    userId,
    titulo: solicitud.titulo,
    texto: solicitud.texto,
    adjuntos,
    ajustes: solicitud.ajustes,
    confirmarAntesDeGenerar: solicitud.confirmarAntesDeGenerar,
    requestId,
    conversationId: solicitud.conversationId,
  })
  if (!creado) {
    throw new AppError(404, "not_found", "La conversación no existe.")
  }
  return creado
}
