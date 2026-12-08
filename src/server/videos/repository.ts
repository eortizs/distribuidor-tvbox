/**
 * Repositorio del módulo Videos (/modulos/videos). Toda consulta va por el
 * pool con contexto (RLS) y se acota por user_id de la sesión: id ajeno →
 * no existe (sin oráculo). REGLA del repo: todo valor del SQL pasa por
 * placeholder; en un UPDATE cuyo resultado se consume, RETURNING es
 * obligatorio.
 */

import { randomUUID } from "node:crypto"

import type { SnapshotPatch, TurnoStatus } from "@/lib/videos"

import { pool, setTenantContextInTx } from "@/server/db"

export interface AttachmentMeta {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
}

export interface VideoConversationRow {
  id: string
  userId: string
  falConversationId: string | null
  title: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface VideoTurnRow {
  id: string
  userId: string
  conversationId: string
  requestId: string | null
  inputText: string
  inputAttachments: AttachmentMeta[]
  /** Ajustes de generación del turno (storyboard) o null en el chat libre. */
  inputSettings: { ajustes?: unknown; storyboard?: unknown } | null
  confirmBeforeGenerating: boolean
  status: TurnoStatus
  needsRefresh: boolean
  falResponseId: string | null
  falConversationId: string | null
  falPhase: string | null
  falSequenceNumber: number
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
  autoApprovals: number
  createdAt: string
  finishedAt: string | null
}

export interface VideoArtifactRow {
  id: string
  turnId: string
  falArtifactId: string
  fileIndex: number
  kind: string
  mediaType: string | null
  fileRole: string | null
  mimeType: string | null
  fileId: string | null
  fileName: string | null
  sizeBytes: number | null
  sourceUrl: string | null
  sourceUrlExpiresAt: string | null
  deletedAt: string | null
  copyPurgedAt: string | null
  createdAt: string
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date().toISOString()
}

function isoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : iso(value)
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function mapConversation(row: Record<string, unknown>): VideoConversationRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    falConversationId: (row.fal_conversation_id as string | null) ?? null,
    title: String(row.title ?? ""),
    deletedAt: isoOrNull(row.deleted_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

function mapTurn(row: Record<string, unknown>): VideoTurnRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    conversationId: String(row.conversation_id),
    requestId: (row.request_id as string | null) ?? null,
    inputText: String(row.input_text ?? ""),
    inputAttachments: Array.isArray(row.input_attachments)
      ? (row.input_attachments as AttachmentMeta[])
      : [],
    inputSettings:
      row.input_settings && typeof row.input_settings === "object"
        ? (row.input_settings as VideoTurnRow["inputSettings"])
        : null,
    confirmBeforeGenerating: row.confirm_before_generating === true,
    status: row.status as TurnoStatus,
    needsRefresh: row.needs_refresh === true,
    falResponseId: (row.fal_response_id as string | null) ?? null,
    falConversationId: (row.fal_conversation_id as string | null) ?? null,
    falPhase: (row.fal_phase as string | null) ?? null,
    falSequenceNumber: Number(row.fal_sequence_number ?? 0),
    outputText: String(row.output_text ?? ""),
    activities: Array.isArray(row.activities) ? row.activities : [],
    pendingInputs: Array.isArray(row.pending_inputs) ? row.pending_inputs : [],
    answer: row.answer ?? null,
    answeredAt: isoOrNull(row.answered_at),
    error: row.error ?? null,
    inputTokens: numOrNull(row.input_tokens),
    outputTokens: numOrNull(row.output_tokens),
    costUsd: numOrNull(row.cost_usd),
    costMxn: numOrNull(row.cost_mxn),
    costSource: (row.cost_source as string | null) ?? null,
    autoApprovals: Number(row.auto_approvals ?? 0),
    createdAt: iso(row.created_at),
    finishedAt: isoOrNull(row.finished_at),
  }
}

function mapArtifact(row: Record<string, unknown>): VideoArtifactRow {
  return {
    id: String(row.id),
    turnId: String(row.turn_id),
    falArtifactId: String(row.fal_artifact_id),
    fileIndex: Number(row.file_index ?? 0),
    kind: String(row.kind ?? "file"),
    mediaType: (row.media_type as string | null) ?? null,
    fileRole: (row.file_role as string | null) ?? null,
    mimeType: (row.mime_type as string | null) ?? null,
    fileId: (row.file_id as string | null) ?? null,
    fileName: (row.file_name as string | null) ?? null,
    sizeBytes: numOrNull(row.size_bytes),
    sourceUrl: (row.source_url as string | null) ?? null,
    sourceUrlExpiresAt: isoOrNull(row.source_url_expires_at),
    deletedAt: isoOrNull(row.deleted_at),
    copyPurgedAt: isoOrNull(row.copy_purged_at),
    createdAt: iso(row.created_at),
  }
}

const TURN_COLUMNS = `id, user_id, conversation_id, request_id, input_text,
  input_attachments, input_settings, confirm_before_generating, status,
  needs_refresh, fal_response_id, fal_conversation_id, fal_phase,
  fal_sequence_number, output_text, activities, pending_inputs, answer,
  answered_at, error, input_tokens, output_tokens, cost_usd, cost_mxn,
  cost_source, auto_approvals, created_at, finished_at`

const ARTIFACT_COLUMNS = `id, turn_id, fal_artifact_id, file_index, kind,
  media_type, file_role, mime_type, file_id, file_name, size_bytes,
  source_url, source_url_expires_at, deleted_at, copy_purged_at, created_at`

/* ── Conversaciones ──────────────────────────────────────────────────── */

export interface ConversacionResumen extends VideoConversationRow {
  turnoActivo: boolean
  costoUsd: number | null
}

export async function listarConversaciones(
  userId: string
): Promise<ConversacionResumen[]> {
  const result = await pool.query(
    `SELECT c.id, c.user_id, c.fal_conversation_id, c.title, c.deleted_at,
       c.created_at, c.updated_at,
       EXISTS (
         SELECT 1 FROM video_agent_turns t
          WHERE t.conversation_id = c.id
            AND t.status IN ('queued','running','waiting_for_input')
       ) AS turno_activo,
       (SELECT t.cost_usd FROM video_agent_turns t
         WHERE t.conversation_id = c.id AND t.cost_usd IS NOT NULL
         ORDER BY t.created_at DESC LIMIT 1) AS costo_usd
      FROM video_agent_conversations c
     WHERE c.user_id = $1 AND c.deleted_at IS NULL
     ORDER BY c.updated_at DESC
     LIMIT 100`,
    [userId]
  )
  return result.rows.map((row) => ({
    ...mapConversation(row),
    turnoActivo: row.turno_activo === true,
    costoUsd: numOrNull(row.costo_usd),
  }))
}

export async function obtenerConversacion(
  userId: string,
  conversationId: string
): Promise<{
  conversacion: VideoConversationRow
  turnos: VideoTurnRow[]
  artefactos: VideoArtifactRow[]
} | null> {
  if (!UUID_RE.test(conversationId)) return null
  const header = await pool.query(
    `SELECT id, user_id, fal_conversation_id, title, deleted_at, created_at, updated_at
       FROM video_agent_conversations
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [conversationId, userId]
  )
  if (header.rowCount === 0) return null
  const turnos = await pool.query(
    `SELECT ${TURN_COLUMNS}
       FROM video_agent_turns
      WHERE conversation_id = $1
      ORDER BY created_at`,
    [conversationId]
  )
  const artefactos = await pool.query(
    `SELECT ${ARTIFACT_COLUMNS}
       FROM video_agent_artifacts
      WHERE turn_id IN (SELECT id FROM video_agent_turns WHERE conversation_id = $1)
        AND deleted_at IS NULL
      ORDER BY created_at, file_index`,
    [conversationId]
  )
  return {
    conversacion: mapConversation(header.rows[0]),
    turnos: turnos.rows.map(mapTurn),
    artefactos: artefactos.rows.map(mapArtifact),
  }
}

/** Baja suave; 409 turno_en_curso lo decide el API con `turnoActivoDe`. */
export async function borrarConversacion(
  userId: string,
  conversationId: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE video_agent_conversations
        SET deleted_at = now(), updated_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [conversationId, userId]
  )
  return (result.rowCount ?? 0) > 0
}

/* ── Creación idempotente (conversación + turno en UNA transacción) ──── */

export interface CrearTurnoInput {
  userId: string
  titulo: string
  texto: string
  adjuntos: AttachmentMeta[]
  /** Ajustes de generación del turno (storyboard); null en el chat libre. */
  ajustes?: unknown | null
  confirmarAntesDeGenerar: boolean
  requestId: string
  conversationId: string | null
}

export interface TurnoCreado {
  turno: VideoTurnRow
  conversationId: string
  /** True si el request_id ya existía (doble envío): turno original. */
  replayed: boolean
}

export async function crearConversacionConTurno(
  input: CrearTurnoInput
): Promise<TurnoCreado | null> {
  const client = await pool.underlying.connect()
  try {
    await client.query("BEGIN")
    await setTenantContextInTx(client)

    // Idempotencia por request_id: un doble envío devuelve el turno
    // ORIGINAL (y su conversación) sin segundo gasto. El ROLLBACK descarta
    // la conversación vacía del perdedor de la carrera.
    if (input.conversationId) {
      const existing = await client.query(
        `SELECT ${TURN_COLUMNS}
           FROM video_agent_turns
          WHERE user_id = $1 AND request_id = $2`,
        [input.userId, input.requestId]
      )
      if (existing.rowCount) {
        await client.query("ROLLBACK")
        const turno = mapTurn(existing.rows[0])
        return { turno, conversationId: turno.conversationId, replayed: true }
      }
    }

    let conversationId = input.conversationId
    if (conversationId) {
      const owner = await client.query(
        `SELECT id FROM video_agent_conversations
          WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
        [conversationId, input.userId]
      )
      if (!owner.rowCount) {
        await client.query("ROLLBACK")
        return null
      }
    } else {
      const inserted = await client.query(
        `INSERT INTO video_agent_conversations (id, user_id, title)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [randomUUID(), input.userId, input.titulo]
      )
      conversationId = String(inserted.rows[0].id)
    }

    const turnInsert = await client.query(
      `INSERT INTO video_agent_turns
          (id, user_id, conversation_id, request_id, input_text,
           input_attachments, input_settings, confirm_before_generating, status)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, 'queued')
        ON CONFLICT (user_id, request_id) WHERE request_id IS NOT NULL DO NOTHING
        RETURNING ${TURN_COLUMNS}`,
      [
        randomUUID(),
        input.userId,
        conversationId,
        input.requestId,
        input.texto,
        JSON.stringify(input.adjuntos),
        input.ajustes ? JSON.stringify(input.ajustes) : null,
        input.confirmarAntesDeGenerar,
      ]
    )
    if ((turnInsert.rowCount ?? 0) === 0) {
      // Carrera: otro INSERT ganó el request_id entre el pre-chequeo y aquí.
      const existing = await client.query(
        `SELECT ${TURN_COLUMNS}
           FROM video_agent_turns
          WHERE user_id = $1 AND request_id = $2`,
        [input.userId, input.requestId]
      )
      await client.query("ROLLBACK")
      if (!existing.rowCount) return null
      const turno = mapTurn(existing.rows[0])
      return { turno, conversationId: turno.conversationId, replayed: true }
    }
    await client.query("COMMIT")
    const turno = mapTurn(turnInsert.rows[0])
    return { turno, conversationId: String(conversationId), replayed: false }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/* ── Lecturas para el runner y los topes ─────────────────────────────── */

export async function buscarTurno(
  userId: string,
  turnId: string
): Promise<VideoTurnRow | null> {
  if (!UUID_RE.test(turnId)) return null
  const result = await pool.query(
    `SELECT ${TURN_COLUMNS} FROM video_agent_turns WHERE id = $1 AND user_id = $2`,
    [turnId, userId]
  )
  return result.rowCount ? mapTurn(result.rows[0]) : null
}

export async function buscarTurnoPorRequestId(
  userId: string,
  requestId: string
): Promise<VideoTurnRow | null> {
  const result = await pool.query(
    `SELECT ${TURN_COLUMNS} FROM video_agent_turns WHERE user_id = $1 AND request_id = $2`,
    [userId, requestId]
  )
  return result.rowCount ? mapTurn(result.rows[0]) : null
}

/**
 * fal conversation id CANÓNICO de la conversación: es con el que el runner
 * CONTINÚA el hilo (la memoria del agente vive en fal, no en la app). La
 * fila del turno guarda el id REAL que devolvió fal en ese turno — nace NULL
 * y por eso NO sirve para continuar; la conversación se queda con el del
 * turno aceptado más reciente (ver `persistirSnapshot`).
 */
export async function obtenerFalConversationId(
  userId: string,
  conversationId: string
): Promise<string | null> {
  if (!UUID_RE.test(conversationId)) return null
  const result = await pool.query(
    `SELECT fal_conversation_id
       FROM video_agent_conversations
      WHERE id = $1 AND user_id = $2`,
    [conversationId, userId]
  )
  return (result.rows[0]?.fal_conversation_id as string | null) ?? null
}

/** El único turno activo permitido por usuario (1 a la vez). */
export async function turnoActivoDe(
  userId: string
): Promise<VideoTurnRow | null> {
  const result = await pool.query(
    `SELECT ${TURN_COLUMNS}
       FROM video_agent_turns
      WHERE user_id = $1
        AND status IN ('queued','running','waiting_for_input')
      ORDER BY created_at DESC
      LIMIT 1`,
    [userId]
  )
  return result.rowCount ? mapTurn(result.rows[0]) : null
}

/** Turnos de los últimos 60 min (tope por hora). */
export async function contarTurnosUltimaHora(userId: string): Promise<number> {
  const result = await pool.query(
    `SELECT count(*)::int AS count
       FROM video_agent_turns
      WHERE user_id = $1 AND created_at > now() - interval '60 minutes'`,
    [userId]
  )
  return Number(result.rows[0]?.count ?? 0)
}

/** SUM(cost_usd) de los últimos 30 días (presupuesto móvil). */
export async function gastoUltimos30Dias(userId: string): Promise<number> {
  const result = await pool.query(
    `SELECT COALESCE(SUM(cost_usd), 0)::float8 AS total
       FROM video_agent_turns
      WHERE user_id = $1
        AND created_at > now() - interval '30 days'
        AND cost_usd IS NOT NULL`,
    [userId]
  )
  return Number(result.rows[0]?.total ?? 0)
}

/**
 * SUM(cost_mxn) de los últimos 30 días: cada turno congela su conversión al
 * TC FIX de su día (mismo mecanismo de Imagenes). null cuando NINGÚN turno
 * tiene conversión (sin tasa disponible al cerrar) — la UI degrada a USD.
 */
export async function gastoUltimos30DiasMxn(
  userId: string
): Promise<number | null> {
  const result = await pool.query(
    `SELECT SUM(cost_mxn)::float8 AS total
       FROM video_agent_turns
      WHERE user_id = $1
        AND created_at > now() - interval '30 days'
        AND cost_mxn IS NOT NULL`,
    [userId]
  )
  return numOrNull(result.rows[0]?.total)
}

/** Bytes de las copias locales vivas del usuario (cuota de almacenamiento). */
export async function bytesAlmacenados(userId: string): Promise<number> {
  const result = await pool.query(
    `SELECT COALESCE(SUM(size_bytes), 0)::float8 AS total
       FROM video_agent_artifacts
      WHERE user_id = $1 AND deleted_at IS NULL
        AND copy_purged_at IS NULL AND file_id IS NOT NULL`,
    [userId]
  )
  return Number(result.rows[0]?.total ?? 0)
}

/**
 * Lista de trabajo del runner (tick de conciliación, por tenant): turnos
 * `queued`, `running` y `waiting_for_input` con respuesta ya enviada cuya
 * observación pudo quedar huérfana. Excluye needs_refresh (solo `POST
 * refresh` los re-adjunta). Corre bajo el contexto del tenant del tick.
 */
export async function listarTurnosParaConciliacion(
  tenantId: string
): Promise<VideoTurnRow[]> {
  const result = await pool.query(
    `SELECT ${TURN_COLUMNS}
       FROM video_agent_turns
      WHERE tenant_id = $1
        AND needs_refresh = false
        AND (
          status IN ('queued','running')
          OR (status = 'waiting_for_input' AND answered_at IS NOT NULL)
        )
      ORDER BY created_at
      LIMIT 50`,
    [tenantId]
  )
  return result.rows.map(mapTurn)
}

export async function listarArtefactosDeTurno(
  turnId: string
): Promise<VideoArtifactRow[]> {
  const result = await pool.query(
    `SELECT ${ARTIFACT_COLUMNS} FROM video_agent_artifacts
      WHERE turn_id = $1 AND deleted_at IS NULL
      ORDER BY created_at, file_index`,
    [turnId]
  )
  return result.rows.map(mapArtifact)
}

/* ── Escrituras del runner (snapshots monotónicos) ───────────────────── */

/**
 * UPDATE monotónico del snapshot: `fal_sequence_number <= $n` hace
 * inofensivos a dos runners tras un reload, y `status <> 'cancelled'`
 * garantiza que las escrituras JAMÁS pisan un turno cancelado por el
 * usuario. Upsert de artefactos por (turn_id, fal_artifact_id, file_index);
 * `file_id`/`file_name`/`size_bytes` solo los toca la descarga.
 *
 * La conversación adopta el fal conversation id del turno aceptado MÁS
 * RECIENTE (subquery, no el del patch): así el valor es independiente de
 * qué runner escriba al final y el siguiente turno siempre continúa desde
 * el contexto más nuevo. Si fal no honrara la conversación solicitada y
 * abriera una nueva, la conversación se auto-repara con el id real.
 *
 * El costo NUNCA se borra con un snapshot que no lo traiga (`COALESCE`):
 * fal deja `usage.cost` en null en el snapshot final y antes eso borraba
 * el costo que un snapshot intermedio sí había reportado.
 */
export async function persistirSnapshot(
  turno: Pick<VideoTurnRow, "id" | "conversationId">,
  patch: SnapshotPatch,
  costMxn: number | null
): Promise<boolean> {
  const terminal = ["completed", "incomplete", "failed", "cancelled"].includes(
    patch.status
  )
  const result = await pool.query(
    `UPDATE video_agent_turns SET
       status = $2, needs_refresh = $3, fal_phase = $4,
       fal_sequence_number = $5, output_text = $6,
       activities = $7::jsonb, pending_inputs = $8::jsonb,
       error = $9::jsonb, input_tokens = $10, output_tokens = $11,
       cost_usd = COALESCE($12, cost_usd),
       cost_mxn = COALESCE($13, cost_mxn),
       cost_source = COALESCE($14, cost_source),
       finished_at = ${terminal ? "now()" : "finished_at"},
       fal_response_id = COALESCE(fal_response_id, $15),
       fal_conversation_id = COALESCE(fal_conversation_id, $16)
     WHERE id = $1
       AND fal_sequence_number <= $5
       AND status <> 'cancelled'
     RETURNING id`,
    [
      turno.id,
      patch.status,
      patch.needs_refresh,
      patch.fal_phase,
      patch.fal_sequence_number,
      patch.output_text,
      JSON.stringify(patch.activities),
      JSON.stringify(patch.pending_inputs),
      patch.error ? JSON.stringify(patch.error) : null,
      patch.input_tokens,
      patch.output_tokens,
      patch.cost_usd !== null ? patch.cost_usd.toFixed(6) : null,
      costMxn !== null ? costMxn.toFixed(2) : null,
      patch.cost_source,
      patch.fal_response_id,
      patch.fal_conversation_id,
    ]
  )
  if ((result.rowCount ?? 0) === 0) return false

  for (const artifact of patch.artifacts) {
    await pool.query(
      `INSERT INTO video_agent_artifacts
         (id, user_id, turn_id, fal_artifact_id, file_index, kind,
          media_type, file_role, mime_type, source_url, source_url_expires_at)
       SELECT $1, t.user_id, t.id, $3, $4, $5, $6, $7, $8, $9,
              $10::timestamptz
         FROM video_agent_turns t WHERE t.id = $2
       ON CONFLICT (turn_id, fal_artifact_id, file_index) DO UPDATE SET
         kind = EXCLUDED.kind,
         media_type = EXCLUDED.media_type,
         file_role = EXCLUDED.file_role,
         mime_type = EXCLUDED.mime_type,
         source_url = EXCLUDED.source_url,
         source_url_expires_at = EXCLUDED.source_url_expires_at`,
      [
        randomUUID(),
        turno.id,
        artifact.falArtifactId,
        artifact.fileIndex,
        artifact.kind,
        artifact.mediaType,
        artifact.fileRole,
        artifact.mimeType,
        artifact.url,
        artifact.urlExpiresAt,
      ]
    )
  }
  await pool.query(
    `UPDATE video_agent_conversations c
        SET fal_conversation_id = COALESCE(
              (SELECT t.fal_conversation_id
                 FROM video_agent_turns t
                WHERE t.conversation_id = c.id
                  AND t.fal_conversation_id IS NOT NULL
                ORDER BY t.created_at DESC, t.id DESC
                LIMIT 1),
              c.fal_conversation_id),
            updated_at = now()
      WHERE c.id = $1`,
    [turno.conversationId]
  )
  return true
}

/**
 * Costo ya registrado en los OTROS turnos de la conversación. El costo
 * facturado que devuelve fal es ACUMULADO por conversación, así que el
 * turno se lleva la diferencia contra lo que sus hermanos ya registran.
 */
export async function costoDeConversacionExceptoTurno(
  conversationId: string,
  turnId: string
): Promise<number> {
  const result = await pool.query(
    `SELECT COALESCE(SUM(cost_usd), 0)::float8 AS total
       FROM video_agent_turns
      WHERE conversation_id = $1 AND id <> $2
        AND cost_usd IS NOT NULL`,
    [conversationId, turnId]
  )
  return Number(result.rows[0]?.total ?? 0)
}

/**
 * Registra el costo facturado del turno cuando el snapshot de fal no lo
 * trae (`usage.cost` en null): el costo NUNCA se pisa con null ni con un
 * valor menor — un turno que ya tenía costo no se reescribe a la baja.
 */
export async function actualizarCostoDeTurno(
  turnId: string,
  costUsd: number,
  costMxn: number | null,
  source: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE video_agent_turns SET
       cost_usd = $2, cost_mxn = COALESCE($3, cost_mxn), cost_source = $4
     WHERE id = $1
       AND status <> 'cancelled'
       AND (cost_usd IS NULL OR cost_usd < $2)
     RETURNING id`,
    [turnId, costUsd.toFixed(6), costMxn !== null ? costMxn.toFixed(2) : null, source]
  )
  return (result.rowCount ?? 0) > 0
}

/** Observación perdida tras el plazo máximo: el trabajo sigue en fal. */
export async function marcarNeedsRefresh(
  turnId: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE video_agent_turns SET needs_refresh = true
      WHERE id = $1 AND status IN ('queued','running')
      RETURNING id`,
    [turnId]
  )
  return (result.rowCount ?? 0) > 0
}

/** `POST refresh` re-lee en fal: al limpiar la marca el tick re-encola. */
export async function limpiarNeedsRefresh(
  userId: string,
  turnId: string
): Promise<VideoTurnRow | null> {
  const result = await pool.query(
    `UPDATE video_agent_turns SET needs_refresh = false
      WHERE id = $1 AND user_id = $2 AND needs_refresh = true
      RETURNING ${TURN_COLUMNS}`,
    [turnId, userId]
  )
  return result.rowCount ? mapTurn(result.rows[0]) : null
}

/**
 * Persiste la respuesta del usuario a una pregunta/aprobación. Idempotente
 * por pending id: `guardarRespuesta` lo RETIRA de `pending_inputs`, así que
 * un reenvío del mismo id no vuelve a escribir (0 filas). NO exige
 * `status = 'waiting_for_input'`: fal puede PRE-REGISTRAR las aprobaciones
 * de un plan completo mientras su fase sigue en `running`, y la tarjeta debe
 * poder responderse igual (si no, la UI muestra la tarjeta y el POST
 * responde 409). El primer `answered_at` se conserva (COALESCE) y `answer`
 * guarda la ÚLTIMA respuesta (el tick la entrega a fal).
 */
export async function guardarRespuesta(
  userId: string,
  turnId: string,
  inputRequestId: string,
  answer: unknown
): Promise<VideoTurnRow | null> {
  const result = await pool.query(
    `UPDATE video_agent_turns SET
       answer = $3::jsonb,
       answered_at = COALESCE(answered_at, now()),
       pending_inputs = (
         SELECT COALESCE(jsonb_agg(p), '[]'::jsonb)
           FROM jsonb_array_elements(pending_inputs) p
          WHERE p->>'id' <> $4
       )
     WHERE id = $1 AND user_id = $2
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(pending_inputs) p
          WHERE p->>'id' = $4
       )
     RETURNING ${TURN_COLUMNS}`,
    [turnId, userId, JSON.stringify(answer), inputRequestId]
  )
  return result.rowCount ? mapTurn(result.rows[0]) : null
}

/**
 * Marca la respuesta almacenada como ENTREGADA a fal (idempotente). El tick
 * solo reintenta las que siguen sin `delivered_at`.
 */
export async function marcarRespuestaEntregada(
  turnId: string,
  inputRequestId: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE video_agent_turns
        SET answer = answer || jsonb_build_object('delivered_at', now())
      WHERE id = $1
        AND answer->>'inputRequestId' = $2
        AND answer->>'delivered_at' IS NULL
      RETURNING id`,
    [turnId, inputRequestId]
  )
  return (result.rowCount ?? 0) > 0
}

/**
 * Respuestas almacenadas que AÚN no llegaron a fal (fal estaba caído o el
 * proceso murió entre el POST y la entrega). El tick las entrega; se ignoran
 * los turnos terminales, las de más de `minutos` (no reintentar por siempre)
 * y las que fal ya rechazó para siempre (`delivery_error`).
 */
export interface RespuestaSinEntregar {
  id: string
  userId: string
  falResponseId: string
  inputRequestId: string
  answer: unknown
}

export async function listarRespuestasSinEntregar(
  tenantId: string,
  minutos: number
): Promise<RespuestaSinEntregar[]> {
  const result = await pool.query(
    `SELECT id, user_id, fal_response_id, answer
       FROM video_agent_turns
      WHERE tenant_id = $1
        AND answered_at IS NOT NULL
        AND fal_response_id IS NOT NULL
        AND answer->>'delivered_at' IS NULL
        AND answer->>'delivery_error' IS NULL
        AND status IN ('queued','running','waiting_for_input')
        AND answered_at > now() - ($2::text || ' minutes')::interval
      ORDER BY answered_at
      LIMIT 20`,
    [tenantId, String(minutos)]
  )
  return result.rows.map((row) => {
    const wrapper = (row.answer ?? {}) as {
      inputRequestId?: unknown
      answer?: unknown
    }
    return {
      id: String(row.id),
      userId: String(row.user_id),
      falResponseId: String(row.fal_response_id),
      inputRequestId:
        typeof wrapper.inputRequestId === "string" ? wrapper.inputRequestId : "",
      answer: wrapper.answer ?? null,
    }
  })
}

/**
 * fal rechazó la respuesta para siempre (4xx que no es límite de cuenta):
 * se registra el motivo y la respuesta SALE de la cola de entrega. Si la
 * solicitud sigue pendiente en fal, el siguiente snapshot vuelve a mostrar
 * la tarjeta y el usuario puede responder de nuevo.
 */
export async function marcarRespuestaFallida(
  turnId: string,
  inputRequestId: string,
  motivo: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE video_agent_turns
        SET answer = answer || jsonb_build_object(
              'delivery_error', left($3, 300))
      WHERE id = $1
        AND answer->>'inputRequestId' = $2
        AND answer->>'delivered_at' IS NULL
      RETURNING id`,
    [turnId, inputRequestId, motivo]
  )
  return (result.rowCount ?? 0) > 0
}

export async function incrementarAutoAprobaciones(
  turnId: string
): Promise<void> {
  await pool.query(
    `UPDATE video_agent_turns SET auto_approvals = auto_approvals + 1
      WHERE id = $1`,
    [turnId]
  )
}

/**
 * Cancela un turno que aún no llegó a fal (sin fal_response_id): sin
 * ejecución remota que abortar, la fila queda `cancelled` al instante.
 */
export async function cancelarTurnoLocal(
  userId: string,
  turnId: string
): Promise<VideoTurnRow | null> {
  const result = await pool.query(
    `UPDATE video_agent_turns
        SET status = 'cancelled', finished_at = now()
      WHERE id = $1 AND user_id = $2
        AND status IN ('queued','running','waiting_for_input')
        AND fal_response_id IS NULL
      RETURNING ${TURN_COLUMNS}`,
    [turnId, userId]
  )
  return result.rowCount ? mapTurn(result.rows[0]) : null
}

/**
 * Error de envío (la llamada create falló ANTES de aceptar): la fila queda
 * `failed` con el motivo en español. Jamás pisa un turno ya enviado a fal
 * (esos degradan a needs_refresh en el runner) ni uno cancelado.
 */
export async function marcarFalloDeEnvio(
  turnId: string,
  code: string,
  message: string
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE video_agent_turns
        SET status = 'failed', finished_at = now(),
            error = $2::jsonb
      WHERE id = $1 AND fal_response_id IS NULL
        AND status IN ('queued','running')
      RETURNING id`,
    [turnId, JSON.stringify({ code, message })]
  )
  return (result.rowCount ?? 0) > 0
}

/* ── Galería ─────────────────────────────────────────────────────────── */

export interface GaleriaItem extends VideoArtifactRow {
  conversationId: string
  conversationTitle: string
  costUsd: number | null
  costMxn: number | null
}

export interface Galeria {
  items: GaleriaItem[]
  total: number
  costoTotalUsd: number
  costoTotalMxn: number | null
  almacenamientoBytes: number
}

export async function listarGaleria(userId: string): Promise<Galeria> {
  const items = await pool.query(
    `SELECT a.*, t.conversation_id, t.cost_usd, t.cost_mxn, c.title AS conversation_title
       FROM video_agent_artifacts a
       JOIN video_agent_turns t ON t.id = a.turn_id
       LEFT JOIN video_agent_conversations c ON c.id = t.conversation_id
      WHERE a.user_id = $1 AND a.deleted_at IS NULL
      ORDER BY a.created_at DESC
      LIMIT 200`,
    [userId]
  )
  const totales = await pool.query(
    `SELECT count(*)::int AS total,
            COALESCE(SUM(a.size_bytes) FILTER (
              WHERE a.file_id IS NOT NULL AND a.copy_purged_at IS NULL), 0)::float8 AS almacenamiento
       FROM video_agent_artifacts a
      WHERE a.user_id = $1 AND a.deleted_at IS NULL`,
    [userId]
  )
  const costos = await pool.query(
    `SELECT COALESCE(SUM(cost_usd), 0)::float8 AS usd,
            SUM(cost_mxn) AS mxn
       FROM video_agent_turns
      WHERE user_id = $1 AND cost_usd IS NOT NULL`,
    [userId]
  )
  return {
    items: items.rows.map((row) => ({
      ...mapArtifact(row),
      conversationId: String(row.conversation_id),
      conversationTitle: String(row.conversation_title ?? ""),
      costUsd: numOrNull(row.cost_usd),
      costMxn: numOrNull(row.cost_mxn),
    })),
    total: Number(totales.rows[0]?.total ?? 0),
    almacenamientoBytes: Number(totales.rows[0]?.almacenamiento ?? 0),
    costoTotalUsd: Number(costos.rows[0]?.usd ?? 0),
    costoTotalMxn: numOrNull(costos.rows[0]?.mxn),
  }
}

/** Baja suave de un artefacto; devuelve el file_id para borrar la copia. */
export async function borrarArtefacto(
  userId: string,
  artifactId: string
): Promise<{ fileId: string | null } | null> {
  if (!UUID_RE.test(artifactId)) return null
  const result = await pool.query(
    `UPDATE video_agent_artifacts
        SET deleted_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
      RETURNING file_id`,
    [artifactId, userId]
  )
  if (!result.rowCount) return null
  return { fileId: (result.rows[0].file_id as string | null) ?? null }
}

/* ── Mantenimiento diario (purga de copias locales) ──────────────────── */

export interface CopiaExpirada {
  artifactId: string
  fileId: string
  userId: string
  kind: string
  storedName: string
}

export async function listarCopiasExpiradas(
  dias: number
): Promise<CopiaExpirada[]> {
  const result = await pool.query(
    `SELECT a.id AS artifact_id, f.id AS file_id, f.user_id, f.kind, f.stored_name
       FROM video_agent_artifacts a
       JOIN user_files f ON f.id = a.file_id
      WHERE a.deleted_at IS NULL AND a.copy_purged_at IS NULL
        AND a.file_id IS NOT NULL
        AND a.created_at < now() - ($1::text || ' days')::interval
      LIMIT 500`,
    [String(dias)]
  )
  return result.rows.map((row) => ({
    artifactId: String(row.artifact_id),
    fileId: String(row.file_id),
    userId: String(row.user_id),
    kind: String(row.kind),
    storedName: String(row.stored_name),
  }))
}

/** Registra la copia local de un artefacto (descarga completada). */
export async function guardarCopiaLocal(
  artifactId: string,
  fileId: string,
  fileName: string,
  sizeBytes: number
): Promise<void> {
  await pool.query(
    `UPDATE video_agent_artifacts
        SET file_id = $2, file_name = $3, size_bytes = $4
      WHERE id = $1 AND file_id IS NULL`,
    [artifactId, fileId, fileName, Math.trunc(sizeBytes)]
  )
}

/** La fila, el texto y el costo se conservan; solo cae el binario local. */export async function marcarCopiaPurgada(
  artifactId: string,
  fileId: string
): Promise<void> {
  await pool.query(
    `UPDATE video_agent_artifacts
        SET file_id = NULL, copy_purged_at = now()
      WHERE id = $1`,
    [artifactId]
  )
  await pool.query(`DELETE FROM user_files WHERE id = $1`, [fileId])
}
