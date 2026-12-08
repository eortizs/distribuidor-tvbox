/**
 * Serializadores UI del módulo Videos: la forma EXACTA que consumen las
 * rutas /api/videos/* y la vista. La URL de un artefacto es SIEMPRE la
 * copia local (/api/files/<file_id>) cuando existe — los URLs de fal
 * expiran; sin copia se expone el enlace temporal con su vencimiento.
 */

import type {
  AttachmentMeta,
  VideoArtifactRow,
  VideoConversationRow,
  VideoTurnRow,
} from "@/server/videos/repository"

export interface ArtefactoUi {
  id: string
  turnId: string
  falArtifactId: string
  fileIndex: number
  kind: string
  mediaType: string | null
  mimeType: string | null
  fileName: string | null
  sizeBytes: number | null
  url: string | null
  /** True cuando la copia local alimenta la URL (estable). */
  local: boolean
  urlExpiresAt: string | null
  copyPurgedAt: string | null
  createdAt: string
}

/** Resumen del storyboard que originó el turno (null en el chat libre). */
export interface StoryboardTurnoUi {
  titulo: string
  escenas: number
  duracion: number
  formato: string
}

function storyboardDelTurno(
  settings: VideoTurnRow["inputSettings"]
): StoryboardTurnoUi | null {
  const crudo = settings?.storyboard as Record<string, unknown> | undefined
  if (!crudo || typeof crudo !== "object") return null
  const { titulo, escenas, duracion, formato } = crudo
  if (
    typeof titulo !== "string" ||
    !Number.isInteger(escenas) ||
    !Number.isInteger(duracion) ||
    typeof formato !== "string"
  ) {
    return null
  }
  return {
    titulo,
    escenas: escenas as number,
    duracion: duracion as number,
    formato,
  }
}

export interface TurnoUi {
  id: string
  conversationId: string
  status: string
  needsRefresh: boolean
  inputText: string
  attachments: AttachmentMeta[]
  /** Presente cuando el turno nació del formulario Storyboard. */
  storyboard: StoryboardTurnoUi | null
  confirmBeforeGenerating: boolean
  outputText: string
  activities: unknown[]
  pendingInputs: unknown[]
  answer: unknown
  answeredAt: string | null
  error: unknown
  inputTokens: number | null
  outputTokens: number | null
  costUsd: number | null
  costMxn: number | null
  costSource: string | null
  createdAt: string
  finishedAt: string | null
  artifacts: ArtefactoUi[]
}

export interface ConversacionUi {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  turnoActivo: boolean
  costoUsd: number | null
}

export function artefactoParaUi(a: VideoArtifactRow): ArtefactoUi {
  const local = Boolean(a.fileId) && !a.copyPurgedAt
  return {
    id: a.id,
    turnId: a.turnId,
    falArtifactId: a.falArtifactId,
    fileIndex: a.fileIndex,
    kind: a.kind,
    mediaType: a.mediaType,
    mimeType: a.mimeType,
    fileName: a.fileName,
    sizeBytes: a.sizeBytes,
    url: local && a.fileId ? `/api/files/${a.fileId}` : a.sourceUrl,
    local,
    urlExpiresAt: a.sourceUrlExpiresAt,
    copyPurgedAt: a.copyPurgedAt,
    createdAt: a.createdAt,
  }
}

export function turnoParaUi(
  turno: VideoTurnRow,
  artefactos: VideoArtifactRow[]
): TurnoUi {
  return {
    id: turno.id,
    conversationId: turno.conversationId,
    status: turno.status,
    needsRefresh: turno.needsRefresh,
    inputText: turno.inputText,
    attachments: turno.inputAttachments,
    storyboard: storyboardDelTurno(turno.inputSettings),
    confirmBeforeGenerating: turno.confirmBeforeGenerating,
    outputText: turno.outputText,
    activities: turno.activities,
    pendingInputs: turno.pendingInputs,
    answer: turno.answer,
    answeredAt: turno.answeredAt,
    error: turno.error,
    inputTokens: turno.inputTokens,
    outputTokens: turno.outputTokens,
    costUsd: turno.costUsd,
    costMxn: turno.costMxn,
    costSource: turno.costSource,
    createdAt: turno.createdAt,
    finishedAt: turno.finishedAt,
    artifacts: artefactos.map(artefactoParaUi),
  }
}

export function conversacionParaUi(c: VideoConversationRow & {
  turnoActivo?: boolean
  costoUsd?: number | null
}): ConversacionUi {
  return {
    id: c.id,
    title: c.title,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    turnoActivo: c.turnoActivo ?? false,
    costoUsd: c.costoUsd ?? null,
  }
}
