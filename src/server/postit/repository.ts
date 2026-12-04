import { pool } from "@/server/db"

import { ACCOUNT_ENTITY_NAME } from "@/server/auth/accounts"

/**
 * Lecturas del módulo Post-it sobre las tablas existentes — SIN migraciones:
 * los destinatarios son las cuentas del tenant con WhatsApp registrado
 * (`users.whatsapp_phone`) y los envíos son filas de `wa_outbox` con
 * kind='postit' (la misma cola del espejo de notificaciones: el dispatcher
 * entrega la imagen con reintentos y bitácora).
 */

export interface PostItDestinatario {
  id: string
  username: string
  /** Nombre completo de la entidad Cuenta; null si no fue capturado. */
  nombre: string | null
  role: string
  whatsappPhone: string
}

/**
 * Cuentas del tenant con WhatsApp registrado (RLS acota por tenant).
 * El nombre sale del `dynamicProperties.fullName` de la entidad Cuenta
 * (mismo join que usa el listado de usuarios).
 */
export async function listDestinatariosPostIt(): Promise<PostItDestinatario[]> {
  const result = await pool.query<{
    id: string
    username: string
    nombre: string | null
    role: string
    whatsapp_phone: string
  }>(
    `SELECT u.id, u.username, u.role, u.whatsapp_phone,
            max(acc.doc->'dynamicProperties'->>'fullName') AS nombre
       FROM users u
       LEFT JOIN entities acc
         ON acc.deleted_at IS NULL
        AND acc.entity_name = $1
        AND acc.doc->'dynamicProperties'->>'userId' = u.id::text
        AND acc.doc->'dynamicProperties'->>'distribuidorId' = u.id::text
      WHERE u.whatsapp_phone IS NOT NULL
      GROUP BY u.id
      ORDER BY nombre NULLS LAST, u.username`,
    [ACCOUNT_ENTITY_NAME]
  )
  return result.rows.map((row) => ({
    id: String(row.id),
    username: String(row.username),
    nombre: typeof row.nombre === "string" && row.nombre.length > 0 ? row.nombre : null,
    role: String(row.role),
    whatsappPhone: String(row.whatsapp_phone),
  }))
}

export interface PostItEnvio {
  id: string
  userId: string
  destinatario: string | null
  phone: string
  title: string
  status: "pending" | "sending" | "sent" | "failed"
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
}

/**
 * Últimos envíos Post-it de la cola (cualquier estado): el panel muestra
 * el resultado del broadcast con el estado real de entrega.
 */
export async function listEnviosPostIt(limit = 30): Promise<PostItEnvio[]> {
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 100)
  const result = await pool.query<Record<string, unknown>>(
    `SELECT o.id, o.user_id, u.username, o.phone, o.title, o.status,
            o.attempts, o.last_error, o.created_at, o.sent_at
       FROM wa_outbox o
       LEFT JOIN users u ON u.id = o.user_id
      WHERE o.kind = 'postit'
      ORDER BY o.created_at DESC, o.id
      LIMIT $1`,
    [capped]
  )
  return result.rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    destinatario: typeof row.username === "string" ? row.username : null,
    phone: String(row.phone),
    title: String(row.title ?? ""),
    status: row.status as PostItEnvio["status"],
    attempts: Number(row.attempts ?? 0),
    lastError: typeof row.last_error === "string" ? row.last_error : null,
    createdAt: new Date(row.created_at as string).toISOString(),
    sentAt: row.sent_at ? new Date(row.sent_at as string).toISOString() : null,
  }))
}
